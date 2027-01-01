# coding=utf-8

from dataclasses import dataclass
import json
import logging
import os
import re
import subprocess
import time
from typing import Callable, Iterable, Optional

from app.config import settings
from app.database import TableEpisodes, TableMovies, TableShows, database, select
from languages.custom_lang import CustomLanguage
from languages.get_languages import alpha2_from_alpha3, alpha3_from_alpha2
from subtitles.embedded import EmbeddedSubtitlesExtractionError
from subliminal_patch.core import get_subtitle_path
from utilities.binaries import BinaryNotFound, get_binary
from utilities.helper import get_target_folder
from utilities.path_mappings import path_mappings

from .core.translator_utils import convert_language_codes

logger = logging.getLogger(__name__)

EXTERNAL_SOURCE_EXTENSIONS = ('.srt', '.ass', '.ssa')

# Embedded ffprobe subtitle codec -> (extracted file extension, ffmpeg output muxer format)
COMPATIBLE_EMBEDDED_CODECS = {
    'subrip': ('srt', 'srt'),
    'srt': ('srt', 'srt'),
    'ass': ('ass', 'ass'),
    'ssa': ('ssa', 'ass'),
}
# The flow cannot work with these, but they are text that can be saved
EXTRACTABLE_EMBEDDED_CODECS = {
    **COMPATIBLE_EMBEDDED_CODECS,
    'webvtt': ('vtt', 'webvtt'),
    'mov_text': ('srt', 'srt'),
}

_CUSTOM_CODE2_ALIASES = {
    'pt-br': 'pb',
    'zh-tw': 'zt',
    'zh-cn': 'zh',
    'es-mx': 'ea',
    'es-la': 'ea',
    'es-419': 'ea',
}

_HI_MARKERS = {'hi', 'cc', 'sdh'}
_TRANSLATED_MARKER = 'translated'
_WHISPER_MARKER = 'whisper'
_PRE_LANG_MARKERS = (_TRANSLATED_MARKER, _WHISPER_MARKER)
# Files written by import_extraction.py: <video>.Track03.en.srt, <video>.Track04.Commentary.en.srt
TRACK_MARKER = 'Track'
COMMENTARY_MARKER = 'Commentary'
_TRACK_TOKEN = re.compile(rf'{TRACK_MARKER}\d+', re.IGNORECASE)
AUTO_SOURCE_LANG = 'auto'


@dataclass(frozen=True)
class ExternalSubtitleSource:
    path: str
    hi: bool = False
    forced: bool = False
    language_code2: Optional[str] = None
    is_translated: bool = False
    is_whisper: bool = False


@dataclass(frozen=True)
class EmbeddedSubtitleTrack:
    stream_index: int
    codec_name: str
    extension: str
    ffmpeg_format: str
    language_code2: Optional[str]
    forced: bool = False
    hi: bool = False
    title: str = ''
    commentary: bool = False


def _normalize_code2(raw_code: Optional[str]) -> Optional[str]:
    if not raw_code or not isinstance(raw_code, str):
        return None
    normalized = raw_code.strip().lower()
    normalized = _CUSTOM_CODE2_ALIASES.get(normalized, normalized)
    if len(normalized) == 2 and alpha3_from_alpha2(normalized) is not None:
        return normalized
    return None


def parse_auto_translate_pairs(raw_pairs: Optional[Iterable[str]] = None) -> list[tuple[str, str]]:
    """Parse and deduplicate configured 'source:target' language pairs."""
    if raw_pairs is None:
        raw_pairs = getattr(settings.translator, 'auto_translate_pairs', []) or []

    parsed: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()

    for entry in raw_pairs:
        if not isinstance(entry, str):
            continue
        parts = entry.split(':')
        if len(parts) != 2:
            continue
        raw_src = parts[0].strip().lower()
        src = AUTO_SOURCE_LANG if raw_src == AUTO_SOURCE_LANG else _normalize_code2(parts[0])
        dst = _normalize_code2(parts[1])
        if not src or not dst or src == dst:
            continue
        pair = (src, dst)
        if pair not in seen:
            seen.add(pair)
            parsed.append(pair)

    return parsed


def _normalize_embedded_language(raw_lang: Optional[str], title: str = '') -> Optional[str]:
    lang_val = (raw_lang or '').strip().lower()
    lower_title = (title or '').strip().lower()

    if lang_val in _CUSTOM_CODE2_ALIASES:
        return _CUSTOM_CODE2_ALIASES[lang_val]

    # Check custom language hints (e.g. Brazilian Portuguese / LatAm Spanish / Chinese Traditional)
    for sub_cls in CustomLanguage.__subclasses__():
        matches = getattr(sub_cls, '_possible_matches', ())
        if lang_val == sub_cls.alpha3 or lang_val == sub_cls.alpha2:
            return sub_cls.alpha2
        if lang_val in (sub_cls.official_alpha2, sub_cls.official_alpha3) and lower_title:
            if any(marker in lower_title for marker in matches):
                return sub_cls.alpha2

    if lang_val in ('', 'und', 'unknown'):
        default_und = getattr(settings.general, 'default_und_embedded_subtitles_lang', '') or ''
        return _normalize_code2(default_und)

    if len(lang_val) == 3:
        mapped = alpha2_from_alpha3(lang_val)
        return _normalize_code2(mapped)

    if len(lang_val) == 2:
        return _normalize_code2(lang_val)

    if '-' in lang_val or '_' in lang_val:
        prefix = lang_val.replace('_', '-').split('-', 1)[0]
        return _normalize_code2(prefix)

    return None


def probe_embedded_subtitles(
    video_path: str,
    include_unknown_language: bool = False,
    every_text_track: bool = False,
) -> list[EmbeddedSubtitleTrack]:
    """Inspect embedded subtitle streams in a media file using ffprobe.

    With ``every_text_track`` it also returns those the flow does not use (commentary, unknown language, other text
    codecs), and raises when the video cannot be inspected.
    """
    if not video_path or not os.path.isfile(video_path):
        return []

    try:
        ffprobe_path = get_binary('ffprobe')
    except BinaryNotFound:
        if every_text_track:
            raise
        logger.warning('BAZARR ffprobe binary not found; skipping embedded subtitle inspection.')
        return []

    command = [
        ffprobe_path,
        '-v', 'error',
        '-print_format', 'json',
        '-select_streams', 's',
        '-show_streams',
        video_path,
    ]
    try:
        result = subprocess.run(command, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
        payload = json.loads((result.stdout or b'{}').decode('utf-8', errors='replace'))
    except Exception as error:
        if every_text_track:
            raise EmbeddedSubtitlesExtractionError(f'could not inspect {video_path}: {error}') from error
        logger.warning(f'BAZARR failed to probe embedded subtitles for {video_path}: {error}')
        return []

    codecs = EXTRACTABLE_EMBEDDED_CODECS if every_text_track else COMPATIBLE_EMBEDDED_CODECS
    tracks: list[EmbeddedSubtitleTrack] = []
    for stream in payload.get('streams', []):
        if stream.get('codec_type') != 'subtitle':
            continue

        codec_name = (stream.get('codec_name') or '').strip().lower()
        codec_info = codecs.get(codec_name)
        if not codec_info:
            continue

        tags = stream.get('tags') or {}
        disposition = stream.get('disposition') or {}
        title = str(tags.get('title') or tags.get('handler_name') or '')
        lower_title = title.lower()

        commentary = 'commentary' in lower_title
        if commentary and not every_text_track:
            continue

        lang_tag = tags.get('language') or tags.get('LANGUAGE')
        code2 = _normalize_embedded_language(lang_tag, title=title)
        if not code2 and not include_unknown_language and not every_text_track:
            continue

        forced = bool(disposition.get('forced')) or 'forced' in lower_title
        hi = bool(disposition.get('hearing_impaired')) or any(
            token in lower_title for token in ('sdh', 'hearing impaired', 'cc')
        )

        tracks.append(
            EmbeddedSubtitleTrack(
                stream_index=int(stream['index']),
                codec_name=codec_name,
                extension=codec_info[0],
                ffmpeg_format=codec_info[1],
                language_code2=code2,
                forced=forced,
                hi=hi,
                title=title,
                commentary=commentary,
            )
        )

    return tracks


def find_embedded_source_track(
    video_path: str,
    source_code2: str,
    exclude_code2: Optional[str] = None,
    hi: Optional[bool] = None,
) -> Optional[EmbeddedSubtitleTrack]:
    """Return the best compatible non-forced embedded subtitle track matching source_code2."""
    is_auto = source_code2 == AUTO_SOURCE_LANG
    tracks = [
        track
        for track in probe_embedded_subtitles(video_path, include_unknown_language=is_auto)
        if not track.forced
        and (hi is None or track.hi == hi)
        and (
            (is_auto and (not exclude_code2 or track.language_code2 != exclude_code2))
            or (not is_auto and track.language_code2 == source_code2)
        )
    ]
    if not tracks:
        return None
    tracks.sort(key=lambda t: (t.hi, t.language_code2 is None, t.stream_index))
    return tracks[0]


# ffmpeg may end well after one of these
READ_ERROR = re.compile(rb'read error|error reading|input/output error|error during demuxing|ended prematurely',
                        re.IGNORECASE)

# ffmpeg reads the whole video to extract one track. A cloud mount (rclone) was measured at 7-8 MB/s.
EXTRACTION_MIN_BYTES_PER_SECOND = 4_000_000
EXTRACTION_MIN_TIMEOUT = 300
EXTRACTION_MAX_TIMEOUT = 7200


def extraction_timeout(video_path: str) -> int:
    """Seconds ffmpeg gets to read the whole video, according to its size."""
    try:
        size = os.path.getsize(video_path)
    except OSError:
        size = 0
    return min(max(size // EXTRACTION_MIN_BYTES_PER_SECOND, EXTRACTION_MIN_TIMEOUT), EXTRACTION_MAX_TIMEOUT)


def extract_embedded_track(video_path: str, track: EmbeddedSubtitleTrack, dest_dir: str, source_code2: str,
                           check_cancel: Optional[Callable[[], None]] = None) -> str:
    """Extract a compatible embedded subtitle stream to dest_dir using ffmpeg.

    ``check_cancel`` is called about once a second and may raise to stop the extraction.
    """
    video_stem = os.path.splitext(os.path.basename(video_path))[0]
    output_path = os.path.join(dest_dir, f'{video_stem}.{source_code2}.{track.extension}')

    _run_extraction(video_path, [(track, output_path)], check_cancel)

    if not os.path.isfile(output_path) or os.path.getsize(output_path) == 0:
        raise EmbeddedSubtitlesExtractionError(f'Extracted subtitle file missing or empty: {output_path}')

    return output_path


def extract_embedded_tracks(video_path: str, tracks: list[EmbeddedSubtitleTrack], dest_dir: str,
                            check_cancel: Optional[Callable[[], None]] = None) -> list[tuple]:
    """Extract these tracks to dest_dir reading the video once. Return (track, path) of those that are not empty.

    It raises when the read was cut short, even if ffmpeg says it went well: the files would be incomplete.
    """
    outputs = [(track, os.path.join(dest_dir, f'{track.stream_index}.{track.extension}')) for track in tracks]
    errors = _run_extraction(video_path, outputs, check_cancel)
    if READ_ERROR.search(errors):
        raise EmbeddedSubtitlesExtractionError(
            f'the video {video_path} could not be read to the end: {errors.decode(errors="ignore").strip()[-500:]}')
    return [(track, path) for track, path in outputs if os.path.isfile(path) and os.path.getsize(path)]


def _run_extraction(video_path, outputs, check_cancel) -> bytes:
    """Write each (track, path) with a single ffmpeg and return what it reported."""
    command = [get_binary('ffmpeg'), '-y', '-v', 'error', '-i', video_path]
    for track, output_path in outputs:
        command += ['-map', f'0:{track.stream_index}', '-c:s', 'srt' if track.codec_name == 'mov_text' else 'copy',
                    '-f', track.ffmpeg_format, output_path]
    streams = ', '.join(str(track.stream_index) for track, _ in outputs)
    try:
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                   stderr=subprocess.PIPE)
    except OSError as error:
        raise EmbeddedSubtitlesExtractionError(f'could not run ffmpeg: {error}') from error
    timeout = extraction_timeout(video_path)
    deadline = time.monotonic() + timeout
    try:
        while True:
            try:
                _, stderr = process.communicate(timeout=1)
                break
            except subprocess.TimeoutExpired:
                if check_cancel:
                    check_cancel()
                if time.monotonic() > deadline:
                    raise EmbeddedSubtitlesExtractionError(
                        f'ffmpeg did not finish extracting stream {streams} from {video_path} in {timeout}s'
                    ) from None
    except BaseException:
        process.kill()
        process.communicate()
        raise
    if process.returncode != 0:
        detail = stderr.decode(errors='ignore').strip() or f'exit code {process.returncode}'
        raise EmbeddedSubtitlesExtractionError(
            f'ffmpeg failed extracting stream {streams} from {video_path}: {detail}'
        )
    return stderr


def _candidate_subtitle_dirs(video_path: str) -> list[str]:
    dirs = [os.path.dirname(video_path)]
    target_dir = get_target_folder(video_path)
    if target_dir and target_dir not in dirs:
        dirs.append(target_dir)
    return [d for d in dirs if d]


def _language_tokens_for(code2: str) -> set[str]:
    tokens = {code2.lower()}
    for alias, mapped_code2 in _CUSTOM_CODE2_ALIASES.items():
        if mapped_code2 == code2.lower():
            tokens.add(alias)
    alpha3 = alpha3_from_alpha2(code2)
    if alpha3:
        tokens.add(alpha3.lower())
    custom = CustomLanguage.from_value(code2, 'alpha2')
    if custom:
        tokens.add(custom.language.lower())
        tokens.add(custom.alpha3.lower())
    return tokens


def _normalize_external_language_token(raw_token: str) -> Optional[str]:
    token = (raw_token or '').strip().lower()
    if token in ('', 'und', 'unknown'):
        return None
    return _normalize_embedded_language(token)


def _parse_external_suffix_tokens(suffix_tokens: list[str]) -> tuple[list[str], bool, bool]:
    if suffix_tokens and _TRACK_TOKEN.fullmatch(suffix_tokens[0]):
        return suffix_tokens[1:], False, False
    if len(suffix_tokens) >= 2 and suffix_tokens[0] == _TRANSLATED_MARKER:
        return suffix_tokens[1:], True, False
    if len(suffix_tokens) >= 2 and suffix_tokens[0] == _WHISPER_MARKER:
        return suffix_tokens[1:], False, True
    return suffix_tokens, False, False


def _extract_external_suffix_tokens(video_path: str, subtitle_path: str) -> Optional[list[str]]:
    video_stem = os.path.splitext(os.path.basename(video_path))[0]
    sub_stem = os.path.splitext(os.path.basename(subtitle_path))[0]
    prefix = f'{video_stem}.'
    if not sub_stem.startswith(prefix):
        return None
    return [tok.lower() for tok in sub_stem[len(prefix):].split('.') if tok]


def _scan_external_subtitles_on_disk(video_path: str, code2: str,
                                     forced: bool = False) -> list[ExternalSubtitleSource]:
    video_stem = os.path.splitext(os.path.basename(video_path))[0]
    prefix = f'{video_stem}.'
    lang_tokens = _language_tokens_for(code2)
    matches: list[ExternalSubtitleSource] = []
    seen_paths: set[str] = set()

    # Check canonical Bazarr naming first (non-HI, then HI across supported extensions)
    try:
        # Forced subtitles are only recognized by their name tag, found by the directory scan below
        for hi_flag in (() if forced else (False, True)):
            lang_obj, _ = convert_language_codes(code2, forced=False, hi=hi_flag)
            for ext in EXTERNAL_SOURCE_EXTENSIONS:
                candidate = get_subtitle_path(
                    video_path,
                    language=lang_obj,
                    extension=ext,
                    forced_tag=False,
                    hi_tag=hi_flag,
                    m49_language_tag=bool(getattr(settings.general, 'use_m49_language_tag', False)),
                )
                target_dir = get_target_folder(video_path)
                if target_dir:
                    candidate = os.path.join(target_dir, os.path.basename(candidate))
                if os.path.isfile(candidate) and candidate not in seen_paths:
                    seen_paths.add(candidate)
                    matches.append(ExternalSubtitleSource(path=candidate, hi=hi_flag, forced=False, language_code2=code2))
    except Exception:
        pass

    # Also scan directory for external files matching <video_stem>[.Translated].<lang>[.<modifier>].<ext>
    for folder in _candidate_subtitle_dirs(video_path):
        if not os.path.isdir(folder):
            continue
        try:
            entries = sorted(os.listdir(folder))
        except OSError:
            continue
        for entry in entries:
            full_path = os.path.join(folder, entry)
            if full_path in seen_paths or not os.path.isfile(full_path):
                continue
            stem, ext = os.path.splitext(entry)
            if ext.lower() not in EXTERNAL_SOURCE_EXTENSIONS:
                continue
            if not stem.startswith(prefix):
                continue
            raw_tokens = [tok.lower() for tok in stem[len(prefix):].split('.') if tok]
            suffix_tokens, is_translated, is_whisper = _parse_external_suffix_tokens(raw_tokens)
            if not suffix_tokens or ('forced' in suffix_tokens) != forced:
                continue
            first_tok = suffix_tokens[0]
            if first_tok in lang_tokens or _normalize_external_language_token(first_tok) == code2:
                seen_paths.add(full_path)
                is_hi = any(tok in _HI_MARKERS for tok in suffix_tokens[1:])
                matches.append(
                    ExternalSubtitleSource(
                        path=full_path,
                        hi=is_hi,
                        forced=forced,
                        language_code2=code2,
                        is_translated=is_translated,
                        is_whisper=is_whisper,
                    )
                )

    return matches


def _scan_any_external_subtitles_on_disk(
    video_path: str,
    exclude_code2: Optional[str] = None,
) -> list[ExternalSubtitleSource]:
    video_stem = os.path.splitext(os.path.basename(video_path))[0]
    prefix = f'{video_stem}.'
    exclude_tokens = _language_tokens_for(exclude_code2) if exclude_code2 else set()
    matches: list[ExternalSubtitleSource] = []
    seen_paths: set[str] = set()

    for folder in _candidate_subtitle_dirs(video_path):
        if not os.path.isdir(folder):
            continue
        try:
            entries = sorted(os.listdir(folder))
        except OSError:
            continue
        for entry in entries:
            full_path = os.path.join(folder, entry)
            if full_path in seen_paths or not os.path.isfile(full_path):
                continue
            stem, ext = os.path.splitext(entry)
            if ext.lower() not in EXTERNAL_SOURCE_EXTENSIONS:
                continue
            if stem == video_stem:
                seen_paths.add(full_path)
                matches.append(ExternalSubtitleSource(path=full_path, hi=False, forced=False, language_code2=None))
                continue
            if not stem.startswith(prefix):
                continue
            raw_tokens = [tok.lower() for tok in stem[len(prefix):].split('.') if tok]
            if not raw_tokens or (len(raw_tokens) == 1 and raw_tokens[0] in _PRE_LANG_MARKERS):
                continue
            suffix_tokens, is_translated, is_whisper = _parse_external_suffix_tokens(raw_tokens)
            if not suffix_tokens:  # an extracted track without a language
                seen_paths.add(full_path)
                matches.append(ExternalSubtitleSource(path=full_path))
                continue
            if 'forced' in suffix_tokens or suffix_tokens[0] == COMMENTARY_MARKER.lower():
                continue
            first_tok = suffix_tokens[0]
            if exclude_tokens and first_tok in exclude_tokens:
                continue
            detected_code2 = _normalize_external_language_token(first_tok)
            if exclude_code2 and detected_code2 == exclude_code2:
                continue
            hi_tokens = suffix_tokens if detected_code2 is None else suffix_tokens[1:]
            is_hi = any(tok in _HI_MARKERS for tok in hi_tokens)
            seen_paths.add(full_path)
            matches.append(
                ExternalSubtitleSource(
                    path=full_path,
                    hi=is_hi,
                    forced=False,
                    language_code2=detected_code2,
                    is_translated=is_translated,
                    is_whisper=is_whisper,
                )
            )

    return matches


def find_external_source_subtitle(
    video_path: str,
    source_code2: str,
    existing_subtitles: Optional[list[dict]] = None,
    exclude_code2: Optional[str] = None,
) -> Optional[ExternalSubtitleSource]:
    """Locate an existing external subtitle (.srt/.ass/.ssa) in source_code2 (or any non-target when 'auto')."""
    is_auto = source_code2 == AUTO_SOURCE_LANG
    candidates: list[ExternalSubtitleSource] = []
    exclude_tokens = _language_tokens_for(exclude_code2) if exclude_code2 else set()

    for sub in existing_subtitles or []:
        path = sub.get('path')
        if not path or not os.path.isfile(path) or sub.get('forced'):
            continue
        if os.path.splitext(path)[1].lower() not in EXTERNAL_SOURCE_EXTENSIONS:
            continue
        raw_tokens = _extract_external_suffix_tokens(video_path, path)
        suffix_tokens, is_translated, is_whisper = _parse_external_suffix_tokens(raw_tokens or [])
        if is_auto:
            sub_code2 = _normalize_code2(sub.get('code2'))
            if sub_code2 is None and raw_tokens and len(raw_tokens) == 1 and raw_tokens[0] in _PRE_LANG_MARKERS:
                continue
            if exclude_code2 and sub_code2 == exclude_code2:
                continue
            if sub_code2 is None and suffix_tokens:
                first_tok = suffix_tokens[0]
                if exclude_tokens and first_tok in exclude_tokens:
                    continue
                parsed_code2 = _normalize_external_language_token(first_tok)
                if exclude_code2 and parsed_code2 == exclude_code2:
                    continue
                sub_code2 = parsed_code2
            candidates.append(
                ExternalSubtitleSource(
                    path=path,
                    hi=bool(sub.get('hi')),
                    forced=False,
                    language_code2=sub_code2,
                    is_translated=is_translated,
                    is_whisper=is_whisper,
                )
            )
        elif sub.get('code2') == source_code2:
            candidates.append(
                ExternalSubtitleSource(
                    path=path,
                    hi=bool(sub.get('hi')),
                    forced=False,
                    language_code2=source_code2,
                    is_translated=is_translated,
                    is_whisper=is_whisper,
                )
            )

    if not candidates:
        if is_auto:
            candidates = _scan_any_external_subtitles_on_disk(video_path, exclude_code2=exclude_code2)
        else:
            candidates = _scan_external_subtitles_on_disk(video_path, source_code2)

    if not candidates:
        return None

    candidates.sort(
        key=lambda item: (
            2 if item.is_translated else (1 if item.is_whisper else 0),
            item.hi,
            item.language_code2 is None,
            EXTERNAL_SOURCE_EXTENSIONS.index(os.path.splitext(item.path)[1].lower()),
            item.path,
        )
    )
    return candidates[0]


def has_target_subtitle(
    video_path: str,
    target_code2: str,
    existing_subtitles: Optional[list[dict]] = None,
    forced: bool = False,
    hi: Optional[bool] = None,
) -> bool:
    """Return True if a subtitle of this language and kind is on disk or in indexed subtitles.

    ``hi`` True or False asks for exactly that kind; None accepts both.
    """
    for sub in existing_subtitles or []:
        if (sub.get('code2') != target_code2 or bool(sub.get('forced')) != forced
                or (hi is not None and bool(sub.get('hi')) != hi)):
            continue
        path = sub.get('path')
        if path and os.path.isfile(path):
            return True
        if path is None and sub.get('embedded_track_id') is not None:
            return True

    return any(hi is None or found.hi == hi
               for found in _scan_external_subtitles_on_disk(video_path, target_code2, forced=forced))


def _load_media_context(media_type: str, media_id: int):
    if media_type == 'episode':
        metadata = database.execute(
            select(
                TableEpisodes.path,
                TableEpisodes.sonarrSeriesId,
                TableEpisodes.season,
                TableEpisodes.episode,
                TableEpisodes.title,
                TableEpisodes.audio_language,
                TableShows.title.label('seriesTitle'),
                TableShows.imdbId,
                TableShows.tvdbId,
            )
            .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
            .where(TableEpisodes.sonarrEpisodeId == media_id)
        ).first()
        if not metadata:
            return None, None, None
        video_path = path_mappings.path_replace(metadata.path)
        media_title = f'{metadata.seriesTitle} - S{metadata.season:02d}E{metadata.episode:02d}'
        return metadata, video_path, media_title

    metadata = database.execute(
        select(
            TableMovies.path,
            TableMovies.title,
            TableMovies.year,
            TableMovies.audio_language,
            TableMovies.imdbId,
            TableMovies.tmdbId,
        )
        .where(TableMovies.radarrId == media_id)
    ).first()
    if not metadata:
        return None, None, None
    video_path = path_mappings.path_replace_movie(metadata.path)
    media_title = f'{metadata.title} ({metadata.year})' if metadata.year else metadata.title
    return metadata, video_path, media_title
