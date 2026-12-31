# coding=utf-8

import ast
import functools
import logging
import os
import shutil
import tempfile
import threading
import time
from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Iterable, Optional

import requests
from subliminal_patch.core import SUBTITLE_EXTENSIONS, get_subtitle_path
from subzero.language import Language

from app.config import get_array_from, settings
from app.events import publish, publish_result, services
from app.jobs_queue import JobCanceled, jobs_queue
from subtitles.embedded import EmbeddedSubtitlesExtractionError
from subtitles.processing import run_download_followup
from subtitles.sync import sync_needed, sync_subtitles
from subtitles.tools import antigravity_cli, antigravity_transcriber, flow_config, groq_transcriber
from languages.get_languages import alpha2_from_alpha3, alpha3_from_alpha2
from subtitles.tools.translate.auto_translate import (
    AUTO_SOURCE_LANG,
    EmbeddedSubtitleTrack,
    _load_media_context as _load_base_media_context,
    _normalize_code2,
    extract_embedded_track,
    find_embedded_source_track,
    find_external_source_subtitle,
    has_target_subtitle,
    parse_auto_translate_pairs,
)
from subtitles.tools.mods import subtitles_apply_mods
from subtitles.tools.translate.core.post_translation import run_post_translation_hook
from subtitles.tools.translate.core.translator_utils import convert_language_codes
from subtitles.tools.translate.main import (
    resolve_whisper_subtitle_path,
    translate_subtitles_file,
)
from utilities.helper import get_target_folder
from utilities.path_mappings import path_mappings

logger = logging.getLogger(__name__)


def effective_audio_language(sonarr_audio_language, episode_override=None, series_override=None):
    """Audio language as Bazarr's stored list-of-names text: episode override > series override > Sonarr value."""
    from languages.get_languages import language_from_alpha2

    for override in (episode_override, series_override):
        code2 = _normalize_code2(override)
        name = language_from_alpha2(code2) if code2 else None
        if name:
            return str([name])
    return sonarr_audio_language


def _load_audio_overrides(episode_id: int):
    from app.database import TableEpisodes, TableShows, database, select

    row = database.execute(
        select(TableEpisodes.audio_language_override, TableShows.audio_language_override.label('series_override'))
        .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
        .where(TableEpisodes.sonarrEpisodeId == int(episode_id))
    ).first()
    return (row.audio_language_override, row.series_override) if row else (None, None)


def _load_media_context(media_type: str, media_id: int):
    """Load the media context with the episode's audio language replaced by the effective (overridden) one."""
    metadata, video_path, title = _load_base_media_context(media_type, media_id)
    if metadata is None or media_type != 'episode':
        return metadata, video_path, title
    episode_override, series_override = _load_audio_overrides(media_id)
    if not episode_override and not series_override:
        return metadata, video_path, title
    values = metadata._asdict() if hasattr(metadata, '_asdict') else dict(vars(metadata))
    values['audio_language'] = effective_audio_language(
        values.get('audio_language'), episode_override, series_override)
    return SimpleNamespace(**values), video_path, title


# A target is the language token Bazarr reports as missing: 'es', 'es:hi', 'es:forced' or 'es:forced:hi'. Only a plain
# target can be translated or generated from audio; a flagged one comes from an embedded track or the online search.
_TARGET_FLAGS = ('forced', 'hi')  # in the order of the wanted-state tokens


def _split_target(target: str) -> tuple[str, bool, bool]:
    """Return (code2, forced, hi)."""
    code, *flags = target.split(':')
    return code, 'forced' in flags, 'hi' in flags


def _plain_targets(targets: Iterable[str]) -> list[str]:
    """Targets that translation and audio generation can produce."""
    return [target for target in targets if ':' not in target]


def _normalize_target_list(targets: Optional[Iterable[str]]) -> list[str]:
    resolved: list[str] = []
    for item in targets or []:
        language, *flags = item.lower().split(':') if isinstance(item, str) else ['']
        code = _normalize_code2(language)
        if not code or code == AUTO_SOURCE_LANG:
            continue
        target = ':'.join([code] + [flag for flag in _TARGET_FLAGS if flag in flags])
        if target not in resolved:
            resolved.append(target)
    return resolved


def _extract_missing_target_languages(metadata) -> list[str]:
    raw_missing = getattr(metadata, 'missing_subtitles', None)
    if not raw_missing:
        return []
    if isinstance(raw_missing, str):
        try:
            raw_missing = ast.literal_eval(raw_missing)
        except (ValueError, SyntaxError):
            return []
    tokens: list[str] = []
    for entry in raw_missing or []:
        if isinstance(entry, dict):
            code = entry.get('code2') or entry.get('code3')
            if code:
                code = ':'.join([code] + [flag for flag in _TARGET_FLAGS if str(entry.get(flag)).lower() == 'true'])
        else:
            code = entry
        if code:
            tokens.append(code)
    return _normalize_target_list(tokens)


def _missing_target_languages(media_type: str, media_id: int) -> list[str]:
    """Return the targets Bazarr reports as missing for this media (profile order)."""
    from subtitles.wanted_state import get_missing_languages

    table_type = 'series' if media_type == 'episode' else 'movie'
    raw = get_missing_languages(table_type, int(media_id))
    return _extract_missing_target_languages(SimpleNamespace(missing_subtitles=list(raw or [])))


def _is_excluded(media_type: str, media_id: int) -> bool:
    """Whether the Sonarr/Radarr exclusion settings (monitored, tags, series type, season zero) skip this media."""
    from app.database import TableEpisodes, TableMovies, TableShows, database, get_exclusion_clause, select

    conditions = get_exclusion_clause('series' if media_type == 'episode' else 'movie')
    if not conditions:
        return False
    if media_type == 'episode':
        statement = (select(TableEpisodes.sonarrEpisodeId)
                     .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
                     .where(TableEpisodes.sonarrEpisodeId == int(media_id), *conditions))
    else:
        statement = select(TableMovies.radarrId).where(TableMovies.radarrId == int(media_id), *conditions)
    return database.execute(statement).first() is None


def _enqueue_targets(media_type: str, media_id: int, targets: list[str], trigger: str, **options) -> bool:
    """The one way missing targets enter the flow: every automatic trigger honors the exclusion settings."""
    if not targets or (trigger != 'manual' and _is_excluded(media_type, media_id)):
        return False
    return bool(enqueue_subtitle_pipeline(
        media_type=media_type, media_id=int(media_id), target_languages=targets, trigger=trigger, **options
    ))


def enqueue_for_languages(media_type: str, media_id: int, language_tokens: Iterable[str], trigger: str = 'search',
                          **options) -> bool:
    """Enqueue the pipeline for the given language tokens ('es', 'es:hi', 'es:forced').

    ``options`` are the ``source_language`` and ``original_format`` of an on-demand translation.
    """
    targets = _extract_missing_target_languages(SimpleNamespace(missing_subtitles=list(language_tokens or [])))
    return _enqueue_targets(media_type, media_id, targets, trigger, **options)


def enqueue_pipeline_for_missing(media_type: str, media_ids: Iterable[int], trigger: str = 'search',
                                 **options) -> int:
    """Enqueue the pipeline for each media that has missing languages; return how many were enqueued."""
    return sum(
        _enqueue_targets(media_type, int(media_id), _missing_target_languages(media_type, int(media_id)), trigger,
                         **options)
        for media_id in media_ids
    )


def has_active_job(media_type: str, media_id: int) -> bool:
    """Whether a flow job of this media is queued or running, so a new request for it would be skipped."""
    with jobs_queue._queue_lock:
        return jobs_queue._has_active_media_key((media_type, int(media_id)))


def require_media_file(media_type: str, media_id: int) -> None:
    """Raise OSError when a search of this media has work to do but its video file cannot be read.

    Buttons call it before enqueueing, to answer with an error instead of queueing a job that finds nothing.
    """
    from app.database import TableEpisodes, TableMovies, database, select

    if media_type == 'episode':
        statement = select(TableEpisodes.path).where(TableEpisodes.sonarrEpisodeId == int(media_id))
        local_path = path_mappings.path_replace
    else:
        statement = select(TableMovies.path).where(TableMovies.radarrId == int(media_id))
        local_path = path_mappings.path_replace_movie
    row = database.execute(statement).first()
    if not row or _is_excluded(media_type, media_id):
        return
    path = local_path(row.path)
    if not os.path.isfile(path) or not os.access(path, os.R_OK):
        raise OSError(f'Video file not found or unreadable: {path}')


def _configured_sources_for_target(target_code2: str) -> list[str]:
    """Return user-configured source languages (and optional 'auto') for target_code2 in configured order."""
    pairs = parse_auto_translate_pairs(getattr(settings.translator, 'auto_translate_pairs', []) or [])
    sources: list[str] = []
    for src, dst in pairs:
        if dst == target_code2 and src not in sources:
            sources.append(src)
    return sources


def _media_display_label(media_type: str, media_id: int, metadata=None, video_path: str = '') -> str:
    if metadata is not None:
        title = getattr(metadata, 'title', None) or getattr(metadata, 'seriesTitle', None)
        if media_type == 'episode':
            season = getattr(metadata, 'season', None)
            episode = getattr(metadata, 'episode', None)
            if title and season is not None and episode is not None:
                return f'{title} S{int(season):02d}E{int(episode):02d}'
        if title:
            return str(title)
    if video_path:
        return os.path.splitext(os.path.basename(video_path))[0]
    return f'{media_type}:{media_id}'


def _resolve_standard_subtitle_path(video_path: str, code2: str, extension: str, hi: bool = False) -> str:
    lang_obj, _ = convert_language_codes(code2, forced=False, hi=hi)
    alongside = get_subtitle_path(
        video_path,
        language=lang_obj if isinstance(lang_obj, Language) else lang_obj.subzero_language(),
        extension=extension,
        forced_tag=False,
        hi_tag=hi,
        m49_language_tag=settings.general.use_m49_language_tag,
    )
    target_dir = get_target_folder(video_path)
    if target_dir:
        return os.path.join(target_dir, os.path.basename(alongside))
    return alongside


# What the step running in this thread could not do without raising, and the engine that answered last
_step_context = threading.local()


def _report_step_error(error, service: Optional[str] = None) -> None:
    """Note a failure a step survives (it just produces nothing), so it is still reported as a failed step."""
    _step_context.failure = (error, service)


def _local_video_and_media(media_type: str, media_id: int, video_path: str) -> dict:
    return {'media_type': media_type, 'media_id': int(media_id), 'video_path': video_path}


def _reset_obtained(source: bool) -> None:
    """Forget what the previous file left in this thread. ``source`` says the next one is one to translate from."""
    _step_context.source = source
    _step_context.syncable = True
    _step_context.held = None
    _step_context.score = None
    _step_context.hi = None
    _step_context.reused = False


def _hold_needed(origin: str, media_type: str, score=None, forced: bool = False, syncable: bool = True) -> bool:
    """Whether a Process step still has to act on a file the flow is about to write, so it is not yet announced."""
    entry = {'origin': origin, 'score': score, 'forced': forced, 'syncable': syncable, 'new': True, 'done': [],
             'source': getattr(_step_context, 'source', False), 'media_type': media_type}
    order = flow_config.effective_group_order('process')
    return any(_acts_on(step, entry, order) for step in order)


def _acts_on(step: str, entry: dict, order: list) -> bool:
    """Whether ``step`` of Process still has to act on an obtained file.

    A file to translate from is only the file at hand until Translate. Only a file the flow wrote is modified, and
    only a download below the threshold or a transcription (or a translation of one) is synchronized.
    """
    if step == 'translate' or step in entry['done']:
        return False
    if entry['source'] and 'translate' in order and order.index(step) > order.index('translate'):
        return False
    if step == 'fixes':
        # The modifications depend on the language, so an untagged track is left as it is
        return (entry['new'] and entry.get('language', '') not in (None, AUTO_SOURCE_LANG)
                and any(get_array_from(settings.general.subzero_mods)))
    if entry['forced'] or not entry['syncable']:
        return False
    if entry['origin'] == 'audio':
        return True
    return entry['origin'] == 'downloaded' and sync_needed(entry['score'] or 0, entry['media_type'] == 'episode')


def extract_and_persist_embedded_subtitle(
    video_path: str,
    track: EmbeddedSubtitleTrack,
    lang_code2: Optional[str] = None,
    job_id: Optional[int] = None,
    media: Optional[tuple[str, int]] = None,
) -> Optional[str]:
    """Extract an embedded subtitle track and persist it alongside the video without overwriting existing files.

    Return None when it cannot be extracted, so the caller goes on with the next source.
    """
    effective_lang = _normalize_code2(lang_code2 or track.language_code2)
    extension = f".{track.extension.lstrip('.')}"
    if effective_lang:
        dest_path = _resolve_standard_subtitle_path(video_path, effective_lang, extension, hi=track.hi)
    else:
        base_root = os.path.splitext(video_path)[0]
        target_dir = get_target_folder(video_path)
        filename = f'{os.path.basename(base_root)}{extension}'
        dest_path = os.path.join(target_dir, filename) if target_dir else f'{base_root}{extension}'

    if os.path.isfile(dest_path) and os.path.getsize(dest_path) > 0:
        _step_context.reused = True
        return dest_path

    with tempfile.TemporaryDirectory(prefix='bazarr_pipeline_extract_') as tmpdir:
        _report_whisper_progress(job_id, 0, 'Reading the video to extract its embedded subtitle')
        try:
            extracted = extract_embedded_track(video_path, track, tmpdir, effective_lang or 'und',
                                               check_cancel=lambda: jobs_queue.raise_if_cancel_requested(job_id))
        except EmbeddedSubtitlesExtractionError as exc:
            logger.warning('Pipeline could not extract an embedded subtitle (%s); trying the next source', exc)
            _report_step_error(exc)
            return None
        if not extracted or not os.path.isfile(extracted):
            return None
        os.makedirs(os.path.dirname(dest_path) or '.', exist_ok=True)
        shutil.copy2(extracted, dest_path)
    if media:
        fields = {'video_path': video_path, 'subtitle_path': dest_path, 'language': effective_lang,
                  'hi': bool(track.hi)}
        if _hold_needed('extracted', media[0]):
            _step_context.held = {'event': 'subtitle.extracted', 'fields': fields}
        else:
            publish('subtitle.extracted', *media, **fields)
    return dest_path


def _notify_postprocess(subtitle_path: str, media_type: str, metadata, media_id: int) -> None:
    if metadata is None or not subtitle_path:
        return
    try:
        from api.subtitles.subtitles import postprocess_subtitles
        postprocess_subtitles(subtitle_path, media_type, metadata, media_id)
    except Exception as exc:
        logger.debug('Pipeline postprocess skipped for %s: %s', subtitle_path, exc)


def _load_existing_subtitles(media_type: str, media_id: int) -> list[dict]:
    """Return the subtitles Bazarr has indexed for this media (list of dicts with code2/path/forced)."""
    from app.database import get_subtitles

    if media_type == 'episode':
        return get_subtitles(sonarr_episode_id=int(media_id), radarr_id=None) or []
    return get_subtitles(sonarr_episode_id=None, radarr_id=int(media_id)) or []


def _load_search_fields(media_type: str, media_id: int) -> Optional[dict]:
    """Return the fields generate_subtitles needs (profile, scene name, audio language, title)."""
    from app.database import (
        TableEpisodes, TableMovies, TableShows, database, get_audio_profile_languages, select,
    )
    from subtitles.language_utils import resolve_audio_language

    if media_type == 'episode':
        row = database.execute(
            select(TableShows.profileId, TableEpisodes.sceneName, TableEpisodes.audio_language, TableEpisodes.title,
                   TableEpisodes.audio_language_override,
                   TableShows.audio_language_override.label('series_audio_override'))
            .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
            .where(TableEpisodes.sonarrEpisodeId == int(media_id))
        ).first()
    else:
        row = database.execute(
            select(TableMovies.profileId, TableMovies.sceneName, TableMovies.audio_language, TableMovies.title)
            .where(TableMovies.radarrId == int(media_id))
        ).first()
    if not row:
        return None
    audio_language = row.audio_language
    if media_type == 'episode':
        audio_language = effective_audio_language(audio_language, row.audio_language_override,
                                                  row.series_audio_override)
    return {
        'profile_id': row.profileId,
        'scene_name': row.sceneName or None,
        'audio_language': resolve_audio_language(get_audio_profile_languages(audio_language)),
        'title': row.title,
    }


def _index_media_subtitles(media_type: str, media_id: int, result, upgrade: Optional[dict] = None,
                           announce: bool = True) -> None:
    """Index a subtitle downloaded by the pipeline and record it in history, like wanted searches do.

    An upgrade is recorded as such (action 3, linked to the original download) and notified.
    """
    action = 3 if upgrade else 1
    history = {'upgraded_from_id': upgrade['upgraded_from_id']} if upgrade else {}
    if media_type == 'episode':
        from app.database import TableEpisodes, database, select
        from sonarr.history import history_log
        from subtitles.indexer.series import store_subtitles

        store_subtitles(int(media_id))
        row = database.execute(
            select(TableEpisodes.sonarrSeriesId).where(TableEpisodes.sonarrEpisodeId == int(media_id))
        ).first()
        if not row:
            return
        ids = (row.sonarrSeriesId, int(media_id))
        history_log(action, *ids, result, **history)
    else:
        from radarr.history import history_log_movie
        from subtitles.indexer.movies import store_subtitles_movie

        store_subtitles_movie(int(media_id))
        ids = (int(media_id),)
        history_log_movie(action, *ids, result, **history)

    if announce:
        publish_result(_download_event(upgrade), media_type, int(media_id), result)

    if upgrade:
        from app.event_handler import event_stream

        event_stream(type='episode-history' if media_type == 'episode' else 'movie-history')


def _download_event(upgrade: Optional[dict]) -> str:
    return 'subtitle.upgraded' if upgrade else 'subtitle.downloaded'


def _downloaded_subtitle_path(result, media_type: str, video_path: str) -> Optional[str]:
    """Local path of the subtitle file a provider download wrote, or None when there is no usable file.

    Bazarr's ProcessSubtitlesResult keeps the video in ``path`` and the subtitle in ``subs_path``, both with
    Sonarr/Radarr paths, so the subtitle path is mapped back to where Bazarr reads it.
    """
    reversed_path = getattr(result, 'subs_path', None) if result else None
    if not reversed_path:
        return None
    if media_type == 'episode':
        local_path = path_mappings.path_replace(reversed_path)
    else:
        local_path = path_mappings.path_replace_movie(reversed_path)
    if (not local_path or not os.path.isfile(local_path)
            or os.path.normpath(local_path) == os.path.normpath(video_path)):
        logger.warning('Pipeline online download for %s gave no usable subtitle file (%s)', video_path, local_path)
        return None
    return local_path


def _search_online_without_whisper(
    media_type: str,
    media_id: int,
    video_path: str,
    lang_code2: str,
    metadata,
    job_id: Optional[int] = None,
    forced: bool = False,
    hi: bool = False,
    asked: Optional[set] = None,
    upgrade: Optional[dict] = None,
) -> Optional[str]:
    """Search online subtitle providers (excluding whisperai) for lang_code2 and return downloaded path if any.

    ``upgrade`` is an entry of an upgrade job: it brings the media fields the upgrade task read, the score to beat and
    the subtitle to replace.
    """
    from app.get_providers import get_providers

    # Enabled and not throttled, without the audio engine
    if not [p for p in get_providers() or [] if str(p).lower() != 'whisperai']:
        return None

    try:
        from subtitles.download import generate_subtitles, save_provider_cache
    except Exception as exc:
        logger.debug('Online search unavailable in pipeline: %s', exc)
        return None

    fields = upgrade or _load_search_fields(media_type, int(media_id))
    if not fields or fields.get('profile_id') is None:
        logger.debug('Pipeline online search skipped for %s %s: no languages profile', media_type, media_id)
        return None

    sub_media_type = 'series' if media_type == 'episode' else 'movie'
    title = fields.get('title') or getattr(metadata, 'title', None) or os.path.basename(video_path)

    upgrade_options = {}
    if upgrade:
        upgrade_options = {'forced_minimum_score': upgrade['minimum_score'], 'is_upgrade': True,
                           'previous_subtitles_to_delete': upgrade['previous_subtitles_path']}

    def hold(percent_score, forced, syncable):
        _step_context.syncable = syncable
        return _hold_needed('downloaded', media_type, percent_score, forced, syncable)

    try:
        for result in generate_subtitles(
            video_path,
            [(lang_code2, 'True' if hi else 'False', 'True' if forced else 'False')],
            fields.get('audio_language'),
            fields.get('scene_name'),
            title,
            sub_media_type,
            fields['profile_id'],
            job_id=job_id,
            attempted_languages=asked,
            hold=hold,
            **upgrade_options,
        ):
            saved_path = _downloaded_subtitle_path(result, media_type, video_path)
            # An upgrade already replaced the file, so it is recorded even without a usable path
            held = dict(result.deferred) if getattr(result, 'deferred', None) else None
            recorded = False
            if saved_path or upgrade:
                options = {'upgrade': upgrade} if upgrade else {}
                if held:
                    options['announce'] = False
                try:
                    _index_media_subtitles(media_type, int(media_id), result, **options)
                    recorded = True
                except Exception:
                    logger.warning('Unable to index pipeline subtitle %s', saved_path, exc_info=True)
            if held:
                if recorded:
                    held['event'] = _download_event(upgrade)
                    held['fields'] = {'message': result.message, **result.event_fields}
                if saved_path:
                    _step_context.held = held
                else:
                    _announce(media_type, int(media_id), metadata, held)
            if saved_path or upgrade:
                fields = getattr(result, 'event_fields', None) or {}
                _step_context.score, _step_context.hi = fields.get('score'), fields.get('hi')
                return saved_path
    except JobCanceled:
        raise
    except Exception as exc:
        logger.warning('Online search (%s) failed for %s: %s', lang_code2, video_path, exc)
        _report_step_error(exc)
        return None
    finally:
        # The flow stops at the first subtitle, or finds none, before generate_subtitles saves the provider cache
        try:
            save_provider_cache()
        except Exception:
            logger.debug('Unable to save the provider cache', exc_info=True)

    return None


def _audio_languages(metadata) -> list[str]:
    """Audio track languages of the media as ISO 639-1 codes, in track order."""
    raw_audio = getattr(metadata, 'audio_language', None)
    if not raw_audio:
        return []
    if isinstance(raw_audio, str):
        # Bazarr stores audio languages as a list of language names, e.g. "['Japanese']".
        from app.database import get_audio_profile_languages

        raw_audio = get_audio_profile_languages(raw_audio) or [raw_audio]
    codes = []
    if isinstance(raw_audio, (list, tuple)):
        for entry in raw_audio:
            if isinstance(entry, dict):
                code = _normalize_code2(entry.get('code2') or entry.get('code3') or entry.get('name'))
            else:
                code = _normalize_code2(str(entry))
            if code and code not in codes:
                codes.append(code)
    return codes


def _detect_primary_audio_language(metadata) -> Optional[str]:
    codes = _audio_languages(metadata)
    return codes[0] if codes else None


def _whisper_audio_language(metadata, target_languages: Iterable[str]) -> Optional[str]:
    """Pick the audio track Whisper should listen to.

    A track already in a missing language is transcribed straight into it; otherwise an English track (e.g. a dub)
    is transcribed, which is more accurate and lighter than translating another language; otherwise the first track.
    """
    codes = _audio_languages(metadata)
    for target in _normalize_target_list(target_languages):
        if target in codes:
            return target
    if 'en' in codes:
        return 'en'
    return codes[0] if codes else None


# Whisper's /asr endpoint gives no progress, so the percentage is an estimate from the audio length and the speed
# measured on previous runs (processing seconds per audio second).
_WHISPER_PROGRESS_INTERVAL = 5.0
_WHISPER_PCM_BYTES_PER_SECOND = 32000  # encode_audio_stream returns 16 kHz mono 16-bit PCM
_whisper_speed = 0.3


def _format_duration(seconds: float) -> str:
    seconds = int(seconds)
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return f'{hours}:{minutes:02d}:{secs:02d}' if hours else f'{minutes}:{secs:02d}'


def _whisper_progress_percent(elapsed: float, audio_seconds: Optional[float], speed: float) -> int:
    """Estimated progress (5-94) of a running transcription; 100 is only reported once Whisper answers."""
    if not audio_seconds or audio_seconds <= 0 or speed <= 0:
        return 5
    fraction = min(max(elapsed, 0) / (audio_seconds * speed), 1.0)
    return 5 + int(89 * fraction)


def _report_whisper_progress(job_id, value, message):
    try:
        jobs_queue.update_job_progress(job_id=job_id, progress_value=value, progress_max=100,
                                       progress_message=message)
    except Exception:
        logger.debug('Could not update Whisper progress for job %s', job_id, exc_info=True)


def _post_with_progress(job_id, audio_seconds, engine, post):
    """Run the blocking request to ``engine`` while a ticker reports the estimated percentage."""
    global _whisper_speed
    started = time.monotonic()
    stop = threading.Event()
    audio_label = f'{_format_duration(audio_seconds)} of audio' if audio_seconds else 'audio'

    def tick():
        while not stop.wait(_WHISPER_PROGRESS_INTERVAL):
            elapsed = time.monotonic() - started
            percent = _whisper_progress_percent(elapsed, audio_seconds, _whisper_speed)
            _report_whisper_progress(job_id, percent,
                                     f'Transcribing with {engine} · {audio_label} · {_format_duration(elapsed)} elapsed (estimate)')

    _report_whisper_progress(job_id, 5, f'Transcribing with {engine} · {audio_label}')
    ticker = threading.Thread(target=tick, name='whisper-progress', daemon=True) if job_id is not None else None
    if ticker:
        ticker.start()
    try:
        return post()
    finally:
        stop.set()
        if ticker:
            ticker.join(timeout=1)
        elapsed = time.monotonic() - started
        if audio_seconds and elapsed > 0:
            _whisper_speed = 0.5 * _whisper_speed + 0.5 * (elapsed / audio_seconds)


def _whisper_engine_settings() -> tuple[str, Optional[str]]:
    """Return (local endpoint, usable cloud engine: 'groq', 'antigravity' or None)."""
    endpoint = (getattr(settings.whisperai, 'endpoint', '') or '').strip().rstrip('/')
    engine = getattr(settings.whisperai, 'engine', 'local')
    if engine == 'groq' and (getattr(settings.whisperai, 'groq_api_key', '') or '').strip():
        return endpoint, 'groq'
    if engine == 'antigravity' and antigravity_cli.find_binary():
        return endpoint, 'antigravity'
    return endpoint, None


def _audio_engine_label() -> str:
    """Name of the engine that will generate subtitles from audio, as shown in the jobs queue."""
    return {'groq': 'Groq', 'antigravity': 'Antigravity'}.get(_whisper_engine_settings()[1], 'Whisper')


def _whisper_lane_available() -> bool:
    """The Whisper lane needs the audio step enabled plus a usable cloud engine or a local endpoint."""
    if 'audio' not in flow_config.effective_group_order('obtain'):
        return False
    endpoint, cloud_engine = _whisper_engine_settings()
    return bool(endpoint or cloud_engine)


def _audio_engine_failed(engine: str, error: Exception) -> None:
    if services.is_unreachable(error):
        services.mark_unavailable('audio', engine, error)


def _detected_language_code2(raw) -> Optional[str]:
    """ISO 639-1 code from an engine-reported language (a code like 'ja' or a name like 'japanese')."""
    if not raw or not isinstance(raw, str):
        return None
    code = _normalize_code2(raw)
    if code:
        return code
    try:
        return _normalize_code2(Language.fromname(raw.strip().title()).alpha2)
    except Exception:
        return None


def _transcribe_with_whisper_service(
    video_path: str,
    preferred_audio_lang: Optional[str] = None,
    job_id: Optional[int] = None,
    target_languages: Optional[Iterable[str]] = None,
) -> tuple[Optional[str], Optional[str]]:
    """Transcribe the primary audio track in its own language (never translating), with the selected engine.

    Returns (srt_text, output_code2). output_code2 is the track language, or the engine-detected one when the
    track has no language tag (None if it could not be determined).
    """
    endpoint, cloud_engine = _whisper_engine_settings()
    if not endpoint and not cloud_engine:
        return None, None

    jobs_queue.raise_if_cancel_requested(job_id)

    from app.get_providers import get_providers_auth
    from subliminal_patch.providers.whisperai import WhisperAIProvider

    # Build the provider from the same settings Bazarr uses for the whisperai provider (loglevel,
    # pass_video_name, ffmpeg/ffprobe paths...), so both stay in step.
    whisper_config = dict(get_providers_auth()['whisperai'])
    ffmpeg_path = whisper_config.get('ffmpeg_path') or shutil.which('ffmpeg')
    whisper_config['ffmpeg_path'] = ffmpeg_path
    whisper_config['ffprobe_path'] = whisper_config.get('ffprobe_path') or shutil.which('ffprobe')
    timeout = int(whisper_config.get('timeout') or 3600)

    provider = WhisperAIProvider(**whisper_config)
    provider.initialize()
    try:
        audio_code2 = _normalize_code2(preferred_audio_lang)

        jobs_queue.raise_if_cancel_requested(job_id)
        # Send the audio track in the language Whisper is told to expect (falls back to the first track).
        _report_whisper_progress(job_id, 2, 'Extracting audio')
        audio_bytes = provider.encode_audio_stream(
            video_path, ffmpeg_path, alpha3_from_alpha2(audio_code2) if audio_code2 else None
        )
        audio_seconds = len(audio_bytes) / _WHISPER_PCM_BYTES_PER_SECOND if audio_bytes else None

        segments, detected = None, None
        _step_context.engine = cloud_engine
        if cloud_engine == 'groq':
            logger.info('Pipeline Groq transcribe (%s audio) for %s', audio_code2 or 'unknown', video_path)
            try:
                segments, detected = _post_with_progress(job_id, audio_seconds, 'Groq', lambda: groq_transcriber.transcribe(
                    audio_bytes, ffmpeg_path, settings.whisperai.groq_api_key.strip(),
                    getattr(settings.whisperai, 'groq_model', None) or 'whisper-large-v3-turbo',
                    audio_code2, timeout))
            except JobCanceled:
                raise
            except Exception as exc:
                # Never log the key: only the exception text (status or error class), no headers.
                logger.warning('Groq transcription failed (%s)%s', exc,
                               '; falling back to local Whisper' if endpoint else '')
                _audio_engine_failed('groq', exc)
                if not endpoint:
                    _report_step_error(exc, 'groq')
                    return None, None
                segments = None
        elif cloud_engine == 'antigravity':
            logger.info('Pipeline Antigravity transcribe (%s audio) for %s', audio_code2 or 'unknown', video_path)
            try:
                segments, detected = antigravity_transcriber.transcribe(
                    audio_bytes, ffmpeg_path, settings.whisperai.antigravity_model, audio_code2, timeout,
                    on_progress=lambda done, total: _report_whisper_progress(
                        job_id, 5 + int(89 * done / total), f'Transcribing with Antigravity · part {done + 1}/{total}'),
                    check_cancel=lambda: jobs_queue.raise_if_cancel_requested(job_id))
            except JobCanceled:
                raise
            except Exception as exc:
                logger.warning('Antigravity transcription failed (%s)%s', exc,
                               '; falling back to local Whisper' if endpoint else '')
                _audio_engine_failed('antigravity', exc)
                if not endpoint:
                    _report_step_error(exc, 'antigravity')
                    return None, None
                segments = None
        if segments is None:
            logger.info('Pipeline Whisper transcribe (%s audio) for %s', audio_code2 or 'unknown', video_path)
            # task=transcribe always: the translator chain handles other languages. JSON gives the segments
            # and the detected language.
            params = {'task': 'transcribe', 'output': 'json', 'encode': 'false'}
            if audio_code2:
                params['language'] = audio_code2
            _step_context.engine = 'whisperai'
            try:
                resp = _post_with_progress(job_id, audio_seconds, 'Whisper', lambda: requests.post(
                    f'{endpoint}/asr',
                    params=params,
                    files={'audio_file': ('audio_file', audio_bytes, 'application/octet-stream')},
                    timeout=timeout,
                ))
                resp.raise_for_status()
                payload = resp.json()
            except Exception as exc:
                _audio_engine_failed('whisperai', exc)
                exc.service = 'whisperai'
                raise
            segments, detected = list(payload.get('segments') or []), payload.get('language')

        services.mark_available('audio', _step_context.engine)
        _report_whisper_progress(job_id, 95, 'Saving the subtitle')
        output_code2 = audio_code2 or _detected_language_code2(detected)
        srt_text = groq_transcriber.segments_to_srt(segments)
        return (srt_text or None), output_code2
    finally:
        provider.terminate()


# The flow runs one step at a time over the languages still missing. Consecutive steps of the same lane share a job;
# a step of another lane is handed off to a new job, which gets the steps already done in ``flow_done``.


@dataclass
class _FlowRun:
    """State of the flow while one job runs it."""
    media_type: str
    media_id: int
    metadata: object
    video_path: str
    existing_subtitles: list
    trigger: str = 'import'
    job_id: Optional[int] = None
    # Options of an on-demand translation, carried from job to job
    source_language: Optional[str] = None
    original_format: Optional[bool] = None
    done: list = field(default_factory=list)
    resolved: list = field(default_factory=list)
    last_step: Optional[str] = None
    error: Optional[Exception] = None
    # Targets some step really tried to obtain (asked a provider, extracted, translated or ran the audio engine)
    tried: set = field(default_factory=set)
    # Subtitles to replace with better ones; when given, the run is an upgrade and only searches
    upgrades: list = field(default_factory=list)
    # Steps already reported as failed, carried from job to job
    failed: set = field(default_factory=set)
    # What Obtain got, carried from job to job: one entry per file with its ``path``, ``language``, ``forced``,
    # ``hi``, ``origin`` ('downloaded', 'extracted', 'disk' or 'audio') and ``score`` (percent, downloads only)
    obtained: list = field(default_factory=list)
    # Targets whose translation failed, carried from job to job: their flow is over
    lost: list = field(default_factory=list)
    # Failures of the source steps, held back while a source may still be found
    deferred: Optional[list] = None
    # A source waiting for the Translate step: its ``path``, ``language`` and the step of the translation job
    translation: Optional[dict] = None

    def __post_init__(self):
        # Kept for the job that stops half way, so the files it wrote are still announced
        _step_context.run = self

    @property
    def label(self) -> str:
        return _media_display_label(self.media_type, int(self.media_id), metadata=self.metadata,
                                    video_path=self.video_path)


def _add_obtained(run: _FlowRun, path: str, language: Optional[str], origin: str, score=None,
                  forced: bool = False, hi: bool = False) -> None:
    held = getattr(_step_context, 'held', None)
    _step_context.held = None
    # A download may be saved without the HI flag of its target (remove_HI)
    saved_hi = getattr(_step_context, 'hi', None)
    if origin == 'downloaded' and saved_hi is not None:
        hi = saved_hi
    # The first note of a file says how this run got it; finding it again on disk does not change that
    known = next((item for item in run.obtained if item['path'] == path), None)
    if known:
        if held and 'held' in known:
            # Written again before it was announced: one command and event, those of what the file holds now
            known['held'] = held
        else:
            _announce(run.media_type, run.media_id, run.metadata, held)
        return
    # ``new``: the flow wrote it. ``done``: the Process steps that are over for it. ``held``: its command and event
    run.obtained.append({'path': path, 'language': language, 'forced': forced, 'hi': hi, 'origin': origin,
                         'score': score, 'syncable': getattr(_step_context, 'syncable', True),
                         'source': getattr(_step_context, 'source', False), 'new': origin != 'disk', 'done': [],
                         'media_type': run.media_type, **({'held': held} if held else {})})


def _announce(media_type: str, media_id: int, metadata, held: Optional[dict]) -> None:
    """Run the command of a file and publish its event, once Process is done with it."""
    if not held:
        return
    try:
        if 'notify' in held:
            run_download_followup(held['command'], held['notify'])
        if 'hook' in held:
            run_post_translation_hook(metadata=metadata, **held['hook'])
    except Exception:
        logger.warning('Unable to run what follows the subtitle of %s %s', media_type, media_id, exc_info=True)
    if held.get('event'):
        publish(held['event'], media_type, int(media_id), **held['fields'])


def _announce_all(media_type: str, media_id: int, entries: list, metadata=None) -> None:
    """Announce the files still held because a chain stops: they are on disk, whatever was left to do with them.

    An entry gives up what it holds, so a file is announced once however many jobs of the chain stop.
    """
    for entry in entries:
        held = entry.pop('held', None)
        if held and metadata is None and 'hook' in held:
            try:
                metadata = _load_media_context(media_type, int(media_id))[0]
            except Exception:
                logger.warning('Unable to read %s %s', media_type, media_id, exc_info=True)
        _announce(media_type, media_id, metadata, held)


def _announces_when_stopped(stage):
    """A flow job that is cancelled or fails still announces the files its run wrote."""
    @functools.wraps(stage)
    def wrapper(media_type, media_id, *args, **kwargs):
        _step_context.run = None
        try:
            return stage(media_type, media_id, *args, **kwargs)
        except BaseException:
            run = _step_context.run
            _announce_all(media_type, media_id,
                          [*(kwargs.get('flow_obtained') or []), *(run.obtained if run else [])],
                          run.metadata if run else None)
            raise
        finally:
            _step_context.run = None
    return wrapper


def _settle(run: _FlowRun, order: list) -> None:
    """Announce the files no step of Process has anything left to do with."""
    for entry in run.obtained:
        if 'held' in entry and not any(_acts_on(step, entry, order) for step in order):
            _announce(run.media_type, run.media_id, run.metadata, entry.pop('held'))


def _sync_file(run: _FlowRun, entry: dict) -> bool:
    failures = []
    episode = run.media_type == 'episode'
    sync_subtitles(
        video_path=run.video_path, srt_path=entry['path'], srt_lang=entry['language'], forced=entry['forced'],
        hi=entry['hi'], percent_score=0 if entry['origin'] == 'audio' else entry['score'] or 0, job_id=run.job_id,
        sonarr_series_id=getattr(run.metadata, 'sonarrSeriesId', None) if episode else None,
        sonarr_episode_id=run.media_id if episode else None, radarr_id=None if episode else run.media_id,
        announce_modified=False, on_failure=failures.append)
    if failures:
        _report_step_error(failures[0], settings.subsync.engine)
    return not failures


def _fix_file(run: _FlowRun, entry: dict) -> bool:
    if not subtitles_apply_mods(language=entry['language'], subtitle_path=entry['path'],
                                mods=get_array_from(settings.general.subzero_mods), video_path=run.video_path,
                                keep_name=True):
        raise RuntimeError(f"{os.path.basename(entry['path'])} could not be modified")
    return True


_PROCESS_FILE_STEPS = {'sync': _sync_file, 'fixes': _fix_file}


def _process(run: _FlowRun, targets: list[str], lane: str, syncing: bool = False) -> Optional[dict]:
    """Run the Process steps left for the obtained files, in their order.

    Synchronizing and translating have jobs of their own: when one is needed it is queued, carrying ``targets``, and
    what it is waiting for is returned. None when Process is over. ``syncing`` says this is a sync job.
    """
    order = flow_config.effective_group_order('process')
    _settle(run, order)
    for step in order:
        if step == 'translate':
            if run.translation:
                break
            continue
        entries = [entry for entry in run.obtained if _acts_on(step, entry, order) and os.path.isfile(entry['path'])]
        if not entries:
            continue
        if step == 'sync' and not syncing:
            _enqueue_sync(run, targets, lane, [entry['path'] for entry in entries])
            return {'status': _status_while_syncing(run), 'resolved': run.resolved, 'next_stage': 'sync'}
        _enter_step(run, step)
        if step == 'fixes':
            _report_whisper_progress(run.job_id, 0, 'Applying the fixes')
        for entry in entries:
            jobs_queue.raise_if_cancel_requested(run.job_id)
            _attempt(run, lambda: _PROCESS_FILE_STEPS[step](run, entry), lambda done: not done)
            jobs_queue.raise_if_cancel_requested(run.job_id)
            entry['done'].append(step)
            _settle(run, order)

    if run.translation:
        source, run.translation = run.translation, None
        run.last_step = 'translate'
        _enqueue_translation(run, source['path'], source['language'], targets, source['step'])
        return {'status': 'queued_translate', 'resolved': run.resolved, 'next_stage': 'translate'}
    # What is left cannot be acted on any more (its file is gone)
    _announce_all(run.media_type, run.media_id, run.obtained, run.metadata)
    return None


def _obtained_status(run: _FlowRun) -> str:
    """How the files in a wanted language were obtained; a source to translate from is not one of them."""
    wanted = [entry for entry in run.obtained if not entry['source']]
    if any(entry.get('translated') for entry in wanted):
        return 'completed'
    if any(entry['origin'] == 'audio' for entry in wanted):
        return 'resolved_by_whisper'
    return 'resolved'


def _status_while_syncing(run: _FlowRun) -> str:
    """The status of a run whose sync job is queued: what is on disk, never that it was synchronized."""
    if any(not entry['source'] for entry in run.obtained):
        return _obtained_status(run)
    return 'queued_translate' if run.translation else 'no_result'


def _enqueue_sync(run: _FlowRun, targets: list[str], lane: str, paths: list[str]) -> None:
    _enqueue_flow_job(
        run,
        job_name=f'[Sync] {run.label}',
        func='run_pipeline_sync_stage',
        kwargs={'target_languages': list(targets), 'trigger': run.trigger, 'flow_lane': lane, 'srt_paths': paths,
                **({'flow_translation': run.translation} if run.translation else {}),
                **({'upgrades': run.upgrades} if run.upgrades else {})},
        lane=None,
        step='sync',
    )


def _translation_options(source_language: Optional[str], original_format: Optional[bool]) -> dict:
    """Job kwargs for the options that were given."""
    options = {'source_language': source_language, 'original_format': original_format}
    return {key: value for key, value in options.items() if value is not None}


# A step that runs again, to get a subtitle to translate from
_SOURCE_SUFFIX = ':source'


def _flow_steps(source_language: Optional[str], upgrading: bool = False) -> list[str]:
    """The Obtain plan of one run.

    The steps other than audio run twice, first for the wanted language and then (``<step>:source``, only with
    Translate on) for one to translate from; audio runs at its place, between what comes before and after it.
    Naming a source language makes it a translation request: only the translate step runs. An upgrade only searches.
    """
    translating = bool(settings.flow.translate_enabled)
    if source_language:
        return ['translate'] if translating else []
    order = flow_config.effective_group_order('obtain')
    if upgrading:
        return [step for step in order if step == 'search']
    cut = order.index('audio') if 'audio' in order else len(order)
    plan = []
    for steps, audio in ((order[:cut], order[cut:cut + 1]), (order[cut + 1:], [])):
        plan += steps
        if translating:
            plan += [step + _SOURCE_SUFFIX for step in steps]
        plan += audio
    return plan


def _remaining_steps(done: Iterable[str], source_language: Optional[str], upgrading: bool = False) -> list[str]:
    return [step for step in _flow_steps(source_language, upgrading) if step not in done]


def _enter_step(run: _FlowRun, step: str) -> None:
    jobs_queue.raise_if_cancel_requested(run.job_id)
    run.last_step = step
    job = jobs_queue.get_job(run.job_id)
    if job is not None:
        job.flow_step = step


def _attempt(run: _FlowRun, work, missed):
    """Run the work of one step and return its value, or None when it failed.

    A failing step did not produce the subtitle: the flow goes on and the job reports the first error at its end. A
    requested cancel wins over the error. ``missed`` receives the value and tells whether the step left something
    unproduced; only then is it reported as failed.
    """
    _step_context.failure = None
    try:
        value = work()
    except JobCanceled:
        raise
    except Exception as exc:
        jobs_queue.raise_if_cancel_requested(run.job_id)
        logger.warning('Subtitle flow step %s failed for %s: %s', run.last_step, run.video_path, exc)
        run.error = run.error or exc
        reported = _step_context.failure
        if missed(None):
            _publish_step_failed(run, exc, getattr(exc, 'service', None) or (reported[1] if reported else None))
        return None
    if _step_context.failure and missed(value):
        _publish_step_failed(run, *_step_context.failure)
    return value


def _publish_step_failed(run: _FlowRun, error: Exception, service: Optional[str],
                         step: Optional[str] = None) -> None:
    if run.deferred is not None:
        run.deferred.append((run.last_step, error, service))
        return
    step = step or run.last_step
    if step in run.failed:
        return
    run.failed.add(step)
    reason = services.scrub(error) or type(error).__name__
    publish('step.failed', **_local_video_and_media(run.media_type, run.media_id, run.video_path), service=service,
            message=f'The {flow_config.STEP_LABELS[step]} step failed: {reason}', extra={'step': step})


def _publish_deferred(run: _FlowRun) -> None:
    """Report what the source steps could not do, now that they ended without a source."""
    failures, run.deferred = run.deferred or [], None
    for step, error, service in failures:
        _publish_step_failed(run, error, service, step=step)


def _publish_no_result(run: _FlowRun, targets: list[str]) -> None:
    code, forced, hi = _split_target(targets[0]) if len(targets) == 1 else (None, False, False)
    publish('flow.no_result', **_local_video_and_media(run.media_type, run.media_id, run.video_path), language=code,
            hi=hi, forced=forced, message=f'No subtitle found for {", ".join(targets)}.',
            extra={'targets': list(targets)})


def _job_result(run: _FlowRun, result: dict) -> dict:
    """Attach the step error, which the job raises once its outcome is recorded."""
    if run.error is not None:
        result['error'] = run.error
    return result


def _resolve_targets(media_type: str, media_id: int, target_languages: Optional[Iterable[str]]) -> list[str]:
    """Requested languages, else the ones Bazarr reports as missing, else the auto-translate pair destinations."""
    targets = _normalize_target_list(target_languages)
    if not targets:
        targets = _missing_target_languages(media_type, int(media_id))
    if not targets:
        # Fall back to configured auto_translate_pairs destinations when DB missing_subtitles is empty
        pairs = parse_auto_translate_pairs(getattr(settings.translator, 'auto_translate_pairs', []) or [])
        targets = _normalize_target_list([dst for _, dst in pairs])
    return targets


def _drop_targets_on_disk(run: _FlowRun, targets: list[str]) -> list[str]:
    """Targets not yet on disk (.target, .Whisper.target, .Translated.target)."""
    remaining = []
    for target in targets:
        code, forced, hi = _split_target(target)
        if not has_target_subtitle(run.video_path, code, run.existing_subtitles, forced=forced, hi=hi):
            remaining.append(target)
    return remaining


def _run_existing_step(run: _FlowRun, targets: list[str]) -> list[str]:
    """Extract and persist an embedded track in the target language."""
    remaining = []
    for target in targets:
        jobs_queue.raise_if_cancel_requested(run.job_id)
        # Forced targets are left to the search step; a track has to be hearing-impaired exactly when the target is
        code, forced, hi = _split_target(target)
        # Full tracks without HI sort first, so only a hearing-impaired target has to ask for its kind
        embedded_target = None if forced else find_embedded_source_track(run.video_path, code,
                                                                          **({'hi': True} if hi else {}))
        if embedded_target is not None and embedded_target.hi == hi:
            run.tried.add(target)
            _reset_obtained(source=False)
            persisted = extract_and_persist_embedded_subtitle(run.video_path, embedded_target, lang_code2=code,
                                                              job_id=run.job_id,
                                                              media=(run.media_type, int(run.media_id)))
            if persisted:
                _add_obtained(run, persisted, code, 'disk' if _step_context.reused else 'extracted', hi=hi)
                run.resolved.append(persisted)
                _notify_postprocess(persisted, run.media_type, run.metadata, int(run.media_id))
                continue
        remaining.append(target)
    return remaining


def _run_search_step(run: _FlowRun, targets: list[str]) -> list[str]:
    """Search online providers, without Whisper, for the target language."""
    remaining = []
    # An upgrade may replace several subtitles of the same target
    searches = ([(upgrade['target'], upgrade) for upgrade in run.upgrades] if run.upgrades
                 else [(target, None) for target in targets])
    for target, upgrade in searches:
        jobs_queue.raise_if_cancel_requested(run.job_id)
        # There is nothing to upgrade when the subtitle was deleted while the job waited
        if upgrade and not os.path.isfile(upgrade['previous_subtitles_path']):
            continue
        code, forced, hi = _split_target(target)
        asked = set()
        _reset_obtained(source=False)
        downloaded_target = _search_online_without_whisper(
            media_type=run.media_type,
            media_id=int(run.media_id),
            video_path=run.video_path,
            lang_code2=code,
            metadata=run.metadata,
            job_id=run.job_id,
            forced=forced,
            hi=hi,
            asked=asked,
            **({'upgrade': upgrade} if upgrade else {}),
        )
        if asked:
            run.tried.add(target)
        if downloaded_target:
            _add_obtained(run, downloaded_target, code, 'downloaded', _step_context.score, forced=forced, hi=hi)
            run.resolved.append(downloaded_target)
            continue
        remaining.append(target)
    return remaining


# Steps that run to completion inside a search-lane job
_SEARCH_LANE_STEPS = {'existing': _run_existing_step, 'search': _run_search_step}


def _keeps_original_format(run: _FlowRun) -> bool:
    """Whether a download of this media may be saved in the provider's own format; assumed so when it cannot be told."""
    try:
        from app.database import get_profiles_list

        fields = _load_search_fields(run.media_type, int(run.media_id)) or {}
        profile = get_profiles_list(profile_id=fields.get('profile_id')) or {}
        return profile.get('originalFormat') in (1, '1', 'True', True)
    except Exception:
        return True


def _download_would_overwrite(run: _FlowRun, code2: str) -> bool:
    """Whether a download in ``code2`` would be saved over a subtitle file that is already there.

    A download is saved under the name of the video with that language, with or without the hearing-impaired tag, as
    .srt, or in the provider's format when the languages profile keeps the original one. In single-language mode every
    download gets the plain name, so that file counts whatever its language. A file with another name, or in a format
    the download cannot take, is not written over, so it does not stop the search.
    """
    extensions = SUBTITLE_EXTENSIONS if _keeps_original_format(run) else ('.srt',)
    names = []
    for hi in (False, True):
        language, _ = convert_language_codes(code2, forced=False, hi=hi)
        names += [(language, hi, extension) for extension in extensions]
    if settings.general.single_language:
        names += [(None, False, extension) for extension in extensions]
    folder = get_target_folder(run.video_path)
    for language, hi, extension in names:
        path = get_subtitle_path(run.video_path, language=language, extension=extension, hi_tag=hi,
                                 m49_language_tag=settings.general.use_m49_language_tag)
        if os.path.isfile(os.path.join(folder, os.path.basename(path)) if folder else path):
            return True
    return False


def _written_by_run(run: _FlowRun, code2: str) -> Optional[dict]:
    """The file in ``code2`` that this run already wrote, if any."""
    return next((item for item in run.obtained
                 if item['new'] and item['language'] == code2 and not item['forced']
                 and os.path.isfile(item['path'])), None)


def _resolve_translation_source(run: _FlowRun, targets: list[str],
                                kinds: Iterable[str]) -> Optional[tuple[str, str]]:
    """Return (path, code2) of a subtitle the missing targets can be translated from, or None.

    ``kinds`` says where to look: 'existing' (on disk, then an embedded track) and 'search' (the providers).
    """
    unreadable = set()  # embedded tracks that could not be extracted, so the next target does not read the video again
    for target in targets:
        if run.source_language:
            sources = [run.source_language]
        else:
            sources = _configured_sources_for_target(target) or [AUTO_SOURCE_LANG]

        if 'existing' in kinds:
            # Existing external source on disk (human > .Whisper > .Translated)
            for src in sources:
                _reset_obtained(source=True)
                ext_src = find_external_source_subtitle(
                    run.video_path, src, existing_subtitles=run.existing_subtitles, exclude_code2=target
                )
                if ext_src is not None:
                    language = ext_src.language_code2 or src
                    _add_obtained(run, ext_src.path, language, 'disk', hi=ext_src.hi)
                    return ext_src.path, language

            # Compatible embedded track in configured source language -> extract & persist
            for src in sources:
                emb_src = find_embedded_source_track(run.video_path, src, exclude_code2=target)
                if emb_src is not None:
                    # An extraction that fails was still a try to obtain the target
                    run.tried.add(target)
                    if emb_src.stream_index in unreadable:
                        continue
                    _reset_obtained(source=True)
                    persisted_src = extract_and_persist_embedded_subtitle(
                        run.video_path, emb_src,
                        lang_code2=emb_src.language_code2 or (None if src == AUTO_SOURCE_LANG else src),
                        job_id=run.job_id,
                        media=(run.media_type, int(run.media_id)),
                    )
                    if persisted_src:
                        language = emb_src.language_code2 or src
                        _add_obtained(run, persisted_src, language,
                                      'disk' if _step_context.reused else 'extracted', hi=emb_src.hi)
                        _notify_postprocess(persisted_src, run.media_type, run.metadata, int(run.media_id))
                        return persisted_src, language
                    unreadable.add(emb_src.stream_index)

        # Online providers WITHOUT Whisper for explicit configured source languages
        if 'search' not in kinds:
            continue
        for src in sources:
            if src == AUTO_SOURCE_LANG:
                continue
            written = _written_by_run(run, src)
            if written:
                return written['path'], src
            # A subtitle that was there before the run is never downloaded over; only Existing subtitles uses it
            if _download_would_overwrite(run, src):
                continue
            asked = set()
            _reset_obtained(source=True)
            downloaded_src = _search_online_without_whisper(
                media_type=run.media_type,
                media_id=int(run.media_id),
                video_path=run.video_path,
                lang_code2=src,
                metadata=run.metadata,
                job_id=run.job_id,
                asked=asked,
            )
            if asked:
                run.tried.add(target)
            if downloaded_src:
                _add_obtained(run, downloaded_src, src, 'downloaded', _step_context.score)
                return downloaded_src, src

    return None


def _enqueue_flow_job(run: _FlowRun, job_name: str, func: str, kwargs: dict, lane: Optional[str],
                      step: str) -> None:
    jobs_queue.raise_if_cancel_requested(run.job_id)
    entries = list(run.obtained)
    discard = {}
    if any('held' in entry for entry in entries):
        discard['on_discard'] = functools.partial(_announce_all, run.media_type, run.media_id, entries)
    queued = jobs_queue.feed_jobs_pending_queue(
        job_name=job_name,
        module='subtitles.tools.pipeline',
        func=func,
        args=[],
        kwargs={'media_type': run.media_type, 'media_id': int(run.media_id), **kwargs,
                'flow_done': list(run.done), **_translation_options(run.source_language, run.original_format),
                **({'flow_tried': sorted(run.tried)} if run.tried else {}),
                **({'flow_failed': sorted(run.failed)} if run.failed else {}),
                **({'flow_obtained': list(run.obtained)} if run.obtained else {}),
                **({'flow_lost': list(run.lost)} if run.lost else {})},
        is_progress=True,
        is_cancellable=True,
        queue_lane=lane,
        # An upgrade keeps its own slot through its hand-off
        media_key=(run.media_type, int(run.media_id), *(('upgrade',) if run.upgrades else ())),
        allow_handoff_from_job_id=run.job_id,
        flow_step=step,
        # Inside the flow the order of Process says whether a translation comes after the sync of its source
        wait_for_sync=False,
        **discard,
    )
    if not queued:
        _announce_all(run.media_type, run.media_id, entries, run.metadata)


def _enqueue_translation(run: _FlowRun, source_path: str, source_lang: str, targets: list[str],
                         step: str) -> None:
    _enqueue_flow_job(
        run,
        job_name=f'[Translate] {run.label} ({source_lang}->{",".join(_plain_targets(targets))})',
        func='run_pipeline_translate_stage',
        kwargs={'source_path': source_path, 'source_lang': source_lang, 'target_languages': targets,
                **({'trigger': run.trigger} if run.trigger == 'wanted' else {})},
        lane='translate',
        step=step,
    )


def _record_failed_attempts(run: _FlowRun, targets: list[str]) -> None:
    from subtitles.wanted_state import record_failed_subtitle_attempts

    if targets:
        wanted_type = 'series' if run.media_type == 'episode' else 'movie'
        record_failed_subtitle_attempts(wanted_type, int(run.media_id), targets)


def _audio_can_serve(metadata, targets: list[str]) -> bool:
    """Without Translate, audio only helps a target in its own language (an untagged track may turn out to be)."""
    if settings.flow.translate_enabled:
        return True
    codes = _audio_languages(metadata)
    return not codes or bool(set(targets) & set(codes))


def _continue_flow(run: _FlowRun, targets: list[str], lane: str) -> dict:
    """Run the steps left for the missing targets from a job of ``lane``, handing off when a step needs another."""
    for key in _remaining_steps(run.done, run.source_language, bool(run.upgrades)):
        if not targets:
            break
        step = key.removesuffix(_SOURCE_SUFFIX)
        sourcing = key != step
        if not sourcing:
            _publish_deferred(run)
        plain = _plain_targets(targets)
        if step == 'audio':
            if not plain or not _whisper_lane_available() or not _audio_can_serve(run.metadata, plain):
                continue
            _enqueue_flow_job(
                run,
                job_name=f'[{_audio_engine_label()}] {run.label}',
                func='run_pipeline_whisper_stage',
                kwargs={'target_languages': targets, 'trigger': run.trigger},
                lane='whisper',
                step=step,
            )
            return {'status': 'queued_whisper', 'resolved': run.resolved, 'next_stage': 'whisper'}
        # Only plain targets are translated
        if (sourcing or step == 'translate') and not plain:
            continue
        if step != 'translate' and lane != 'search':
            _enqueue_flow_job(
                run,
                job_name=f'[Search] {run.label}',
                func='run_pipeline_search_stage',
                kwargs={'target_languages': targets, 'trigger': run.trigger},
                lane='search',
                step=step,
            )
            return {'status': 'queued_search', 'resolved': run.resolved, 'next_stage': 'search'}
        _enter_step(run, step)
        if sourcing or step == 'translate':
            # The source is resolved here so the translation job knows which file it consumes. A translation
            # request looks in every place the flow can get a source from.
            if sourcing:
                kinds = (step,)
                run.deferred = run.deferred or []
            else:
                obtain = flow_config.effective_group_order('obtain')
                kinds = ('existing', 'search') if 'search' in obtain else ('existing',)
            source = _attempt(run, lambda: _resolve_translation_source(run, plain, kinds), lambda found: not found)
            run.done.append(key)
            if source:
                run.deferred = None
                run.translation = {'path': source[0], 'language': source[1], 'step': 'translate'}
                return _process(run, targets, lane)
            continue
        remaining = _attempt(
            run, lambda: _SEARCH_LANE_STEPS[step](run, targets),
            # An upgrade's targets are on disk already, so only what it returns says whether it found them
            lambda left: left if left is not None else run.upgrades or _drop_targets_on_disk(run, targets))
        # A step that failed halfway may still have produced some of the targets
        targets = _drop_targets_on_disk(run, targets) if remaining is None else remaining
        run.done.append(key)

    _publish_deferred(run)
    waiting = _process(run, targets, lane)
    if waiting:
        return waiting

    if run.upgrades:
        # Not finding a better subtitle is the normal case: no attempt and no no-result outcome
        return {'status': 'resolved' if run.resolved else 'no_upgrade', 'resolved': run.resolved, 'next_stage': None}

    failed = run.lost + targets
    # Adaptive searching spaces out a scheduled search that was really tried and ended without a subtitle
    if run.trigger == 'wanted':
        _record_failed_attempts(run, [target for target in failed if target in run.tried])
    if failed:
        _publish_no_result(run, failed)

    if not failed:
        status = 'resolved'
    elif run.error is None and lane == 'search' and _flow_steps(run.source_language) and _plain_targets(targets):
        status = 'no_source'
    else:
        status = 'no_result'
    return {'status': status, 'resolved': run.resolved, 'next_stage': None}


def enqueue_subtitle_pipeline(
    media_type: str,
    media_id: int,
    target_languages: Optional[Iterable[str]] = None,
    trigger: str = 'import',
    is_signalr: bool = False,
    source_language: Optional[str] = None,
    original_format: Optional[bool] = None,
):
    """Enqueue the subtitle flow in the lane of its first step."""
    media_key = (media_type, int(media_id))
    metadata = None
    video_path = ''
    try:
        metadata, video_path, _ = _load_media_context(media_type, int(media_id))
    except Exception:
        logger.debug('Unable to preload metadata for pipeline job name (%s:%s)', media_type, media_id)

    label = _media_display_label(media_type, int(media_id), metadata=metadata, video_path=video_path)
    targets = _normalize_target_list(target_languages) if target_languages else None
    audio_usable = _whisper_lane_available() and (targets is None or (
        bool(_plain_targets(targets)) and _audio_can_serve(metadata, _plain_targets(targets))))
    steps = [step for step in _flow_steps(source_language) if step != 'audio' or audio_usable]
    first_step = steps[0].removesuffix(_SOURCE_SUFFIX) if steps else None
    kwargs = {
        'media_type': media_type,
        'media_id': int(media_id),
        'target_languages': targets,
        'trigger': trigger,
        **_translation_options(source_language, original_format),
    }
    if first_step == 'audio':
        job_name, func, lane = f'[{_audio_engine_label()}] {label}', 'run_pipeline_whisper_stage', 'whisper'
        kwargs['flow_done'] = []
    else:
        # A translation request also starts here: its source is resolved before the translation job is queued.
        job_name, func, lane = f'[Search] {label}', 'run_pipeline_search_stage', 'search'
    return jobs_queue.feed_jobs_pending_queue(
        job_name=job_name,
        module='subtitles.tools.pipeline',
        func=func,
        args=[],
        kwargs=kwargs,
        is_progress=True,
        is_signalr=is_signalr,
        is_cancellable=True,
        queue_lane=lane,
        media_key=media_key,
        flow_step=first_step,
    )


def enqueue_subtitle_upgrade(media_type: str, media_id: int, upgrades: list[dict]) -> bool:
    """Enqueue a flow job that only searches, for better versions of subtitles this media already has.

    Each entry of ``upgrades`` has the ``target``, the ``minimum_score`` to beat, the ``previous_subtitles_path`` to
    replace, the ``upgraded_from_id`` of the history and the media fields of the search. False when the media already
    has a flow job or an upgrade job.

    The upgrade has its own slot, so it never keeps a request for the missing subtitles of that media out of the
    queue; the queue still runs the two one after the other.
    """
    metadata, video_path = None, ''
    try:
        metadata, video_path, _ = _load_media_context(media_type, int(media_id))
    except Exception:
        logger.debug('Unable to preload metadata for upgrade job name (%s:%s)', media_type, media_id)
    label = _media_display_label(media_type, int(media_id), metadata=metadata, video_path=video_path)
    targets = list(dict.fromkeys(upgrade['target'] for upgrade in upgrades))
    return bool(jobs_queue.feed_jobs_pending_queue(
        job_name=f'[Search] Upgrade {label} ({",".join(targets)})',
        module='subtitles.tools.pipeline',
        func='run_pipeline_search_stage',
        args=[],
        kwargs={'media_type': media_type, 'media_id': int(media_id), 'target_languages': targets,
                'trigger': 'upgrade', 'upgrades': upgrades},
        is_progress=True,
        is_cancellable=True,
        queue_lane='search',
        media_key=(media_type, int(media_id), 'upgrade'),
        blocked_by_media_key=(media_type, int(media_id)),
        flow_step='search',
    ))


def trigger_subtitle_pipeline_on_import(media_type: str, media_id: int, is_signalr: bool = False) -> bool:
    """Run the flow for newly imported media, unless "run on import" is off (the scheduled search picks it up)."""
    if not settings.flow.run_on_import:
        return False
    targets = _missing_target_languages(media_type, int(media_id))
    return _enqueue_targets(media_type, media_id, targets, 'import', is_signalr=is_signalr)


def _records_outcome(default_step: str):
    """Record each job result for the per-media flow status; a status-store failure never breaks the job.

    A step error carried by the result is raised afterwards, so the queue reports the job as failed. An upgrade is
    not recorded: it says nothing about what the media is missing, so what the flow last said about it stays.
    """
    def decorator(func):
        @functools.wraps(func)
        def wrapper(media_type, media_id, *args, **kwargs):
            result = func(media_type, media_id, *args, **kwargs)
            error = result.pop('error', None)
            try:
                from subtitles.tools import pipeline_status
                if not kwargs.get('upgrades'):
                    pipeline_status.record_stage_outcome(media_type, media_id, result.get('step') or default_step,
                                                         result)
            except Exception:
                logger.debug('Could not record %s step outcome for %s %s', default_step, media_type, media_id,
                             exc_info=True)
            if error is not None:
                raise error
            return result
        return wrapper
    return decorator


@_records_outcome('search')
@_announces_when_stopped
def run_pipeline_search_stage(
    media_type: str,
    media_id: int,
    target_languages: Optional[Iterable[str]] = None,
    trigger: str = 'import',
    job_id: Optional[int] = None,
    flow_done: Optional[Iterable[str]] = None,
    source_language: Optional[str] = None,
    original_format: Optional[bool] = None,
    flow_tried: Optional[Iterable[str]] = None,
    flow_failed: Optional[Iterable[str]] = None,
    upgrades: Optional[list] = None,
    flow_obtained: Optional[list] = None,
    flow_lost: Optional[list] = None,
) -> dict:
    """Search-lane job (lane='search'): run the flow from the first step not yet done.

    With ``upgrades`` it only searches, for targets that already are on disk.
    """
    jobs_queue.raise_if_cancel_requested(job_id)
    metadata, video_path, _ = _load_media_context(media_type, int(media_id))
    if not video_path or not os.path.isfile(video_path):
        return {'status': 'no_upgrade' if upgrades else 'missing_video', 'resolved': [], 'next_stage': None}
    run = _FlowRun(media_type, int(media_id), metadata, video_path,
                   _load_existing_subtitles(media_type, int(media_id)), trigger=trigger, job_id=job_id,
                   done=list(flow_done or []), source_language=source_language, original_format=original_format,
                   tried=set(flow_tried or ()), upgrades=list(upgrades or []), failed=set(flow_failed or ()),
                   obtained=list(flow_obtained or []), lost=list(flow_lost or []))

    if run.upgrades:
        # Kept as the upgrade task wrote them: their subtitles are on disk on purpose
        targets = list(target_languages)
    else:
        targets = _resolve_targets(media_type, media_id, target_languages)
        if not targets:
            return {'status': 'no_targets', 'resolved': [], 'next_stage': None}
        targets = _drop_targets_on_disk(run, targets)

    result = _continue_flow(run, targets, 'search')
    result['step'] = run.last_step
    return _job_result(run, result)


def _whisper_path_for(video_path: str, lang_code2: str) -> str:
    lang_obj, _ = convert_language_codes(lang_code2, forced=False, hi=False)
    return resolve_whisper_subtitle_path(video_path, lang_obj, dest_extension='.srt', forced=False, hi=False)


def _find_existing_whisper_subtitle(video_path: str) -> tuple[Optional[str], Optional[str]]:
    """Return (path, code2) of any Video.Whisper.<lang>.srt already saved for this video."""
    import glob

    reference = _whisper_path_for(video_path, 'en')
    prefix = reference[: -len('en.srt')]
    for candidate in sorted(glob.glob(glob.escape(prefix) + '*.srt')):
        code2 = _normalize_code2(candidate[len(prefix):-len('.srt')].split('.', 1)[0])
        if code2:
            return candidate, code2
    return None, None


def _record_transcription(run: _FlowRun, subtitle_path: str, code2: str, engine: str) -> None:
    """Record the transcription in history, with the engine as provider, and report the file.

    It has its own history action, 8 (generated from audio), which the upgrade task never reads: what it selects
    stays as if nothing had been recorded.
    """
    try:
        from languages.get_languages import language_from_alpha2
        from subtitles.processing import ProcessSubtitlesResult

        language = language_from_alpha2(code2) or code2
        reverse = (path_mappings.path_replace_reverse if run.media_type == 'episode'
                   else path_mappings.path_replace_reverse_movie)
        result = ProcessSubtitlesResult(
            message=f'{language} subtitles generated from audio by {engine}.',
            reversed_path=reverse(run.video_path), downloaded_language_code2=code2, downloaded_provider=engine,
            score=None, forced=False, subtitle_id=None, reversed_subtitles_path=reverse(subtitle_path),
            hearing_impaired=False)

        if run.media_type == 'episode':
            from sonarr.history import history_log
            history_log(8, run.metadata.sonarrSeriesId, int(run.media_id), result)
        else:
            from radarr.history import history_log_movie
            history_log_movie(8, int(run.media_id), result)
    except Exception:
        logger.warning('Unable to record the transcription %s in history', subtitle_path, exc_info=True)

    fields = {'video_path': run.video_path, 'subtitle_path': subtitle_path, 'language': code2, 'service': engine}
    if _hold_needed('audio', run.media_type):
        _step_context.held = {'event': 'subtitle.generated', 'fields': fields}
    else:
        publish('subtitle.generated', run.media_type, run.media_id, **fields)


def _transcribe_and_persist(run: _FlowRun, targets: list[str]) -> tuple[Optional[str], Optional[str], str]:
    """Return (whisper_path, code2, failure status) of Video.Whisper.<lang>.srt, transcribing only if needed.

    Whisper always transcribes in the audio language (the track's, else the engine-detected one).
    """
    preferred_audio_lang = _normalize_code2(_whisper_audio_language(run.metadata, targets))

    whisper_path, existing_lang = None, None
    for candidate in dict.fromkeys(c for c in (preferred_audio_lang,) if c):
        candidate_path = _whisper_path_for(run.video_path, candidate)
        if os.path.isfile(candidate_path):
            whisper_path, existing_lang = candidate_path, candidate
            break
    if not existing_lang:
        # Any earlier Whisper output for this video (e.g. a native transcription) avoids running Whisper again.
        whisper_path, existing_lang = _find_existing_whisper_subtitle(run.video_path)
    if whisper_path and existing_lang:
        # A previous run already transcribed this audio: reuse it instead of re-running Whisper.
        logger.info('Pipeline reusing existing audio transcription: %s', whisper_path)
        _reset_obtained(source=existing_lang not in targets)
        _add_obtained(run, whisper_path, existing_lang, 'disk')
        return whisper_path, existing_lang, ''

    run.tried.update(targets)
    _step_context.engine = None
    srt_text, output_code2 = _transcribe_with_whisper_service(
        video_path=run.video_path,
        preferred_audio_lang=preferred_audio_lang,
        job_id=run.job_id,
        target_languages=targets,
    )
    # A job canceled while Whisper was transcribing must not write a subtitle or queue a translation.
    jobs_queue.raise_if_cancel_requested(run.job_id)
    if not srt_text:
        return None, None, 'whisper_empty'

    lang_code2 = _normalize_code2(output_code2)
    if not lang_code2:
        logger.warning('Pipeline Whisper could not determine the audio language for %s; nothing written',
                       run.video_path)
        return None, None, 'whisper_unknown_language'
    whisper_path = _whisper_path_for(run.video_path, lang_code2)
    _reset_obtained(source=lang_code2 not in targets)
    if os.path.isfile(whisper_path):
        # Never overwrite an intermediate subtitle that is already on disk.
        logger.info('Pipeline keeping existing audio transcription: %s', whisper_path)
        _add_obtained(run, whisper_path, lang_code2, 'disk')
    else:
        os.makedirs(os.path.dirname(whisper_path) or '.', exist_ok=True)
        with open(whisper_path, 'x', encoding='utf-8') as fh:
            fh.write(srt_text)
        logger.info('Pipeline persisted audio transcription: %s (lang=%s)', whisper_path, lang_code2)
        _notify_postprocess(whisper_path, run.media_type, run.metadata, int(run.media_id))
        _record_transcription(run, whisper_path, lang_code2,
                              _step_context.engine or _whisper_engine_settings()[1] or 'whisperai')
        _add_obtained(run, whisper_path, lang_code2, 'audio')
    return whisper_path, lang_code2, ''


@_records_outcome('audio')
@_announces_when_stopped
def run_pipeline_whisper_stage(
    media_type: str,
    media_id: int,
    target_languages: Optional[Iterable[str]],
    trigger: str = 'import',
    job_id: Optional[int] = None,
    flow_done: Optional[Iterable[str]] = None,
    original_format: Optional[bool] = None,
    flow_tried: Optional[Iterable[str]] = None,
    flow_failed: Optional[Iterable[str]] = None,
    flow_obtained: Optional[list] = None,
    flow_lost: Optional[list] = None,
) -> dict:
    """Audio step (lane='whisper', concurrency=1): transcribe the main audio and translate it if needed."""
    jobs_queue.raise_if_cancel_requested(job_id)
    metadata, video_path, _ = _load_media_context(media_type, int(media_id))
    if not video_path or not os.path.isfile(video_path):
        return {'status': 'missing_video', 'whisper_path': None, 'next_stage': None}

    order = _flow_steps(None)
    queued_by_flow = flow_done is not None
    if not queued_by_flow:
        flow_done = order[:order.index('audio')] if 'audio' in order else order
    run = _FlowRun(media_type, int(media_id), metadata, video_path,
                   _load_existing_subtitles(media_type, int(media_id)), trigger=trigger, job_id=job_id,
                   done=list(flow_done), original_format=original_format,
                   tried=set(flow_tried or ()), failed=set(flow_failed or ()),
                   obtained=list(flow_obtained or []), lost=list(flow_lost or []))

    targets = _drop_targets_on_disk(run, _resolve_targets(media_type, media_id, target_languages))
    if not targets:
        # Every target appeared while this job waited in the Whisper lane: nothing left to transcribe.
        waiting = _process(run, [], 'whisper')
        if waiting:
            return {**waiting, 'step': run.last_step, 'whisper_path': None}
        return {'status': 'already_resolved', 'whisper_path': None, 'next_stage': None}

    failure = 'no_result'
    plain = _plain_targets(targets)
    if plain and (not queued_by_flow or 'audio' in order) and _audio_can_serve(metadata, plain):
        _enter_step(run, 'audio')
        transcription = _attempt(run, lambda: _transcribe_and_persist(run, plain),
                                 lambda made: not (made and made[0]))
        whisper_path, lang_code2, failure = transcription or (None, None, 'no_result')
    else:
        whisper_path, lang_code2 = None, None
    run.done.append('audio')

    if not whisper_path:
        if run.error is not None:
            targets = _drop_targets_on_disk(run, targets)
        result = _continue_flow(run, targets, 'whisper')
        if targets and not result['next_stage']:
            result.update(status=failure or 'no_result', step='audio')
        return _job_result(run, {**result, 'whisper_path': None})

    _report_whisper_progress(job_id, 100, 'Subtitle saved')
    pending_translate_targets = [t for t in targets if t != lang_code2]
    if not settings.flow.translate_enabled or not _plain_targets(pending_translate_targets):
        if pending_translate_targets:
            # Forced targets, or without Translate any other language: a later step may still find them
            result = _continue_flow(run, pending_translate_targets, 'whisper')
        else:
            result = _process(run, [], 'whisper')
            if not result:
                return {'status': 'resolved_by_whisper', 'whisper_path': whisper_path, 'next_stage': None}
    else:
        # This translation is part of the audio step
        run.translation = {'path': whisper_path, 'language': lang_code2, 'step': 'audio'}
        result = _process(run, pending_translate_targets, 'whisper')
    return _job_result(run, {**result, 'whisper_path': whisper_path})


@_records_outcome('translate')
@_announces_when_stopped
def run_pipeline_translate_stage(
    media_type: str,
    media_id: int,
    source_path: str,
    source_lang: str,
    target_languages: Iterable[str],
    original_format: Optional[bool] = None,
    job_id: Optional[int] = None,
    flow_done: Optional[Iterable[str]] = None,
    trigger: str = 'import',
    source_language: Optional[str] = None,
    flow_tried: Optional[Iterable[str]] = None,
    flow_failed: Optional[Iterable[str]] = None,
    flow_obtained: Optional[list] = None,
    flow_lost: Optional[list] = None,
) -> dict:
    """Translation job (lane='translate', concurrency=1): translate the source subtitle to each target language.

    In a job queued by the flow (``flow_done`` given), a failed translation ends the flow of that subtitle. When
    the source is gone, or for the targets that cannot be translated, Obtain goes on with its following steps.
    """
    jobs_queue.raise_if_cancel_requested(job_id)
    metadata, video_path, _ = _load_media_context(media_type, int(media_id))
    source_available = bool(source_path) and os.path.isfile(source_path)
    if not video_path or (not source_available and (flow_done is None or not os.path.isfile(video_path))):
        for entry in flow_obtained or []:
            _announce(media_type, media_id, metadata, entry.get('held'))
        return {'status': 'missing_source', 'produced': []}
    run = _FlowRun(media_type, int(media_id), metadata, video_path,
                   _load_existing_subtitles(media_type, int(media_id)), trigger=trigger, job_id=job_id,
                   done=list(flow_done or []), source_language=source_language, original_format=original_format,
                   tried=set(flow_tried or ()), failed=set(flow_failed or ()),
                   obtained=list(flow_obtained or []), lost=list(flow_lost or []))

    preserve_format = (
        bool(getattr(settings.translator, 'auto_translate_original_format', True))
        if original_format is None
        else bool(original_format)
    )

    sonarr_series_id = getattr(metadata, 'sonarrSeriesId', None) if media_type == 'episode' else None
    sonarr_episode_id = int(media_id) if media_type == 'episode' else None
    radarr_id = int(media_id) if media_type != 'episode' else None

    produced: list[str] = []
    missing = [target for target in _drop_targets_on_disk(run, _normalize_target_list(target_languages))
               if target != source_lang]

    order = flow_config.effective_group_order('process')
    source = next((item for item in run.obtained if item['path'] == source_path), None)

    def translated(path, target, held=None):
        """Note a translated file for the steps of Process that come after Translate."""
        if flow_done is None or any(item['path'] == path for item in run.obtained):
            return
        run.obtained.append({
            'path': path, 'language': target, 'forced': False, 'hi': False, 'new': True, 'translated': True,
            'source': False, 'media_type': media_type,
            'origin': source['origin'] if source else 'disk', 'score': source['score'] if source else None,
            'syncable': source['syncable'] if source else True,
            'done': order[:order.index('translate')] if 'translate' in order else [],
            **({'held': held} if held else {})})

    def translate(target):
        offered = []

        def hold(path, written, hook, event):
            offered.append(path)
            # A translator that wrote nothing leaves no file to process
            if not written or flow_done is None:
                return False
            entry_count = len(run.obtained)
            translated(path, target, {'hook': hook, **({'event': 'subtitle.translated', 'fields': event})})
            if len(run.obtained) == entry_count:
                return False
            if any(_acts_on(step, run.obtained[-1], order) for step in order):
                return True
            del run.obtained[-1]['held']
            return False

        result = translate_subtitles_file(
            video_path=video_path,
            source_srt_file=source_path,
            from_lang=source_lang,
            to_lang=target,
            forced=False,
            hi=False,
            media_type=media_type,
            sonarr_series_id=sonarr_series_id,
            sonarr_episode_id=sonarr_episode_id,
            radarr_id=radarr_id,
            metadata=metadata,
            original_format=preserve_format,
            job_id=job_id,
            **({'hold': hold} if flow_done is not None else {}),
        )
        if isinstance(result, str) and result:
            produced.append(result)
            if not offered:
                translated(result, target)
        return True

    status = 'missing_source'
    if source_available:
        run.last_step = 'translate'
        for target in _plain_targets(missing):
            jobs_queue.raise_if_cancel_requested(job_id)
            run.tried.add(target)
            done = _attempt(run, lambda: translate(target), lambda _: _drop_targets_on_disk(run, [target]))
            missing.remove(target)
            if not done and flow_done is not None and _drop_targets_on_disk(run, [target]):
                run.lost.append(target)
        status = 'completed' if run.error is None else 'no_result'
    if flow_done is not None:
        waiting = _process(run, missing, 'translate')
        if waiting:
            status = waiting['status']
        elif missing or run.lost:
            status = _continue_flow(run, missing, 'translate')['status']
    return _job_result(run, {'status': status, 'produced': produced})


@_records_outcome('sync')
@_announces_when_stopped
def run_pipeline_sync_stage(
    media_type: str,
    media_id: int,
    target_languages: Iterable[str],
    flow_lane: str,
    srt_paths: list,
    trigger: str = 'import',
    job_id: Optional[int] = None,
    flow_done: Optional[Iterable[str]] = None,
    source_language: Optional[str] = None,
    original_format: Optional[bool] = None,
    flow_tried: Optional[Iterable[str]] = None,
    flow_failed: Optional[Iterable[str]] = None,
    flow_obtained: Optional[list] = None,
    flow_lost: Optional[list] = None,
    flow_translation: Optional[dict] = None,
    upgrades: Optional[list] = None,
) -> dict:
    """Timing sync job: counted against subsync.concurrent_syncs, it has no lane.

    ``srt_paths`` are the files it rewrites, which the queue reads. ``flow_lane`` is the lane of the job that queued it.
    """
    jobs_queue.raise_if_cancel_requested(job_id)
    metadata, video_path, _ = _load_media_context(media_type, int(media_id))
    if not video_path or not os.path.isfile(video_path):
        for entry in flow_obtained or []:
            _announce(media_type, media_id, metadata, entry.get('held'))
        return {'status': 'missing_video', 'resolved': [], 'next_stage': None}
    run = _FlowRun(media_type, int(media_id), metadata, video_path,
                   _load_existing_subtitles(media_type, int(media_id)), trigger=trigger, job_id=job_id,
                   done=list(flow_done or []), source_language=source_language, original_format=original_format,
                   tried=set(flow_tried or ()), upgrades=list(upgrades or []), failed=set(flow_failed or ()),
                   obtained=list(flow_obtained or []), lost=list(flow_lost or []), translation=flow_translation)
    run.last_step = 'sync'
    targets = list(target_languages)

    result = _process(run, targets, flow_lane, syncing=True)
    if not result:
        result = _continue_flow(run, targets, flow_lane)
        if result['status'] == 'resolved' and not run.upgrades:
            result['status'] = _obtained_status(run)
    result['step'] = run.last_step
    return _job_result(run, result)
