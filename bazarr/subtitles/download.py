# coding=utf-8
# fmt: off

import os
import sys
import logging
import subliminal

from subzero.language import Language
from subliminal_patch.core import save_subtitles
from subliminal_patch.extensions import provider_registry
from subliminal_patch.core_persistent import download_best_subtitles

from app.config import settings, get_array_from
from app.database import TableEpisodes, TableMovies, TableMissingSubtitles, database, select, get_profiles_list
from constants import HI_EXCLUDED
from utilities.path_mappings import path_mappings
from utilities.helper import get_target_folder, force_unicode
from languages.get_languages import alpha3_from_alpha2, alpha2_from_alpha3
from subtitles.serialization import parse_missing_subtitles, missing_subtitle_to_language_tuple

from app.get_providers import blacklist_subtitle
from app.events import services

from .pool import update_pools, _get_embedded_pool, _get_pool_excluding
from .utils import get_video, _get_lang_obj, _get_scores, _set_forced_providers
from .processing import process_subtitle


# The audio engine generates subtitles from audio: the flow runs it as its own step, and a person can pick its result
# in a manual search. An automatic search never has it in its provider pool.
_AUDIO_ENGINE_PROVIDER = 'whisperai'


@update_pools
def generate_subtitles(path, languages, audio_language, sceneName, title, media_type, profile_id,
                       forced_minimum_score=None, is_upgrade=False, check_if_still_required=False,
                       previous_subtitles_to_delete=None, job_id=None, attempted_languages=None, hold=None):
    """``hold`` is given by the subtitle flow (see ``process_subtitle``): its Fixes step applies the modifications,
    so the subtitle is saved without them.
    """
    if not languages:
        return None

    logging.debug(f'BAZARR Searching subtitles for this file: {path}')

    if settings.general.utf8_encode:
        os.environ["SZ_KEEP_ENCODING"] = ""
    else:
        os.environ["SZ_KEEP_ENCODING"] = "True"

    pool = _get_pool_excluding(media_type, profile_id, [_AUDIO_ENGINE_PROVIDER])
    providers = pool.providers
    if providers and _AUDIO_ENGINE_PROVIDER in providers:
        # A pool left empty by the exclusion is built with every provider again
        providers = [x for x in providers if x != _AUDIO_ENGINE_PROVIDER]

    language_items_by_object = {} if attempted_languages is not None else None
    language_set = _get_language_obj(
        languages=languages,
        language_items_by_object=language_items_by_object,
    )
    profile = get_profiles_list(profile_id=profile_id)
    if not profile or not isinstance(profile, dict):
        logging.warning(f"BAZARR unable to get subtitle profile (profile_id={profile_id})")
        return None
    original_format = profile.get('originalFormat', '')
    hi_required = "force HI" if all([x.hi for x in language_set]) else "don't prefer"
    also_forced = any([x.forced for x in language_set])
    forced_required = all([x.forced for x in language_set])
    _set_forced_providers(pool=pool, also_forced=also_forced, forced_required=forced_required)

    try:
        video = get_video(force_unicode(path), title, sceneName, providers=providers, media_type=media_type)
    except ValueError as e:
        logging.exception(f'BAZARR Unable to get video object for {path}: {e}')
        return None

    if video:
        minimum_score = settings.general.minimum_score
        minimum_score_movie = settings.general.minimum_score_movie
        min_score, max_score, scores = _get_scores(media_type, minimum_score_movie, minimum_score)

        subz_mods = (get_array_from(settings.general.subzero_mods)
                     if hold is None and settings.flow.fixes_enabled else [])
        # The modifications the Fixes step of the flow will apply to what is saved here
        held_mods = (get_array_from(settings.general.subzero_mods)
                     if hold is not None and settings.flow.fixes_enabled else [])
        saved_any = False

        if providers:
            if forced_minimum_score:
                min_score = int(forced_minimum_score) + 1
            for language in language_set:
                # confirm if language is still missing or if cutoff has been reached
                if check_if_still_required and language not in reload_missing_languages_from_db(path, media_type):
                    # cutoff has been reached
                    logging.debug(f"BAZARR this language ({parse_language_object(language)}) is ignored because cutoff "
                                  f"has been reached during this search.")
                    continue
                else:
                    if attempted_languages is not None:
                        attempted_languages.add(language_items_by_object[language])

                    # resolve per-language hearing_impaired mode from profile
                    lang_alpha2 = alpha2_from_alpha3(language.alpha3)
                    hi_mode = "don't prefer"
                    for item in profile['items']:
                        if item['language'] == lang_alpha2 \
                                and item['forced'] == ("True" if language.forced else "False") \
                                and (item['hi'] == "True") == bool(language.hi):
                            if item['hi'] == "True":
                                hi_mode = "force HI"
                            elif item['hi'] == HI_EXCLUDED:
                                hi_mode = "force non-HI"
                            break

                    try:
                        downloaded_subtitles = None

                        # When "prefer embedded" is enabled, search the embedded
                        # provider first: an embedded track comes from the media
                        # file itself, so it always matches the release. If it
                        # satisfies this language, skip the external providers.
                        if settings.embeddedsubtitles.prefer_embedded:
                            embedded_pool = _get_embedded_pool(media_type, profile_id)
                            if embedded_pool is not None:
                                downloaded_subtitles = download_best_subtitles(
                                    videos={video},
                                    languages={language},
                                    pool_instance=embedded_pool,
                                    min_score=int(min_score),
                                    hearing_impaired=hi_mode,
                                    use_original_format=original_format in (1, "1", "True", True))
                                if downloaded_subtitles and any(downloaded_subtitles.values()):
                                    logging.debug(f"BAZARR found an embedded subtitle for "
                                                  f"{parse_language_object(language)}; skipping external providers.")

                        if not (downloaded_subtitles and any(downloaded_subtitles.values())):
                            downloaded_subtitles = download_best_subtitles(videos={video},
                                                                           languages={language},
                                                                           pool_instance=pool,
                                                                           min_score=int(min_score),
                                                                           hearing_impaired=hi_mode,
                                                                           use_original_format=original_format in (1, "1", "True", True))
                            _mark_working_providers(pool, providers, language)

                    except Exception as e:
                        logging.exception(f'BAZARR Error downloading Subtitles for this file {path}: {str(e)}')
                        return None

                if downloaded_subtitles:
                    for video, subtitles in downloaded_subtitles.items():
                        if not subtitles:
                            continue

                        subtitle_formats = set()
                        for s in subtitles:
                            s.mods = subz_mods
                            if held_mods and 'remove_HI' in held_mods:
                                _name_as_modified(s, held_mods)
                            subtitle_formats.add(s.format)

                        try:
                            fld = get_target_folder(path)
                            chmod = int(settings.general.chmod, 8) if not sys.platform.startswith(
                                'win') and settings.general.chmod_enabled else None
                            saved_subtitles = save_subtitles(video.original_path, subtitles,
                                                             single=settings.general.single_language,
                                                             tags=None,  # fixme
                                                             m49_language_tag=settings.general.use_m49_language_tag,
                                                             directory=fld,
                                                             chmod=chmod,
                                                             formats=subtitle_formats,
                                                             path_decoder=force_unicode
                                                             )
                        # for decode/reencode errors ONLY, add the subtitles file to the blacklist so they're not re-tried endlessly.
                        # Purposely only catches UnicodeError as an IO error etc should not blacklist a file. UnicodeError handles
                        # UnicodeEncodeError, UnicodeDecodeError and UnicodeTranslateError cases.
                        except UnicodeError as e:
                            logging.exception(
                                f'BAZARR Cannot decode Subtitles file for this file {path}: {str(e)}')
                            _blacklist_unusable_subtitles(video, subtitles, media_type, language,
                                                          getattr(e, 'bazarr_failed_subtitle', None))
                        except Exception as e:
                            logging.exception(
                                f'BAZARR Error saving Subtitles file to disk for this file {path}: {str(e)}')
                        else:
                            saved_any = True
                            # Remove the replaced subtitle only once its replacement is on disk, and never when
                            # the upgrade wrote to the same path.
                            if is_upgrade and previous_subtitles_to_delete and saved_subtitles:
                                _remove_superseded_subtitle(previous_subtitles_to_delete, saved_subtitles,
                                                            subtitle_formats)
                            for subtitle in saved_subtitles:
                                if "hash" in subtitle.matches:
                                    # make matches set cleaner for history purpose when hash matches
                                    subtitle.matches = {match for match in subtitle.matches
                                                        if match in ("hash", "hearing_impaired")}
                                processed_subtitle = process_subtitle(subtitle=subtitle, media_type=media_type,
                                                                      audio_language=audio_language,
                                                                      is_upgrade=is_upgrade, is_manual=False,
                                                                      path=path, max_score=max_score, job_id=job_id,
                                                                      **({'hold': hold} if hold else {}))
                                if not processed_subtitle:
                                    logging.debug(f"BAZARR unable to process this subtitles: {subtitle}")
                                    continue
                                yield processed_subtitle
        else:
            logging.info("BAZARR All providers are throttled")
            return None

        if not saved_any:
            logging.debug(f'BAZARR No Subtitles were found for this file: {path}')
            return None

    save_provider_cache()

    logging.debug(f'BAZARR Ended searching Subtitles for file: {path}')


def save_provider_cache() -> None:
    """Write the providers' cache to disk. A caller that stops at the first subtitle never reaches the save above."""
    subliminal.region.backend.sync()


def _name_as_modified(subtitle, mods) -> None:
    """Save a subtitle under the name and flags its modifications give it, without applying them to its text.

    ``save_subtitles`` drops the HI tag and flag of a subtitle that has ``remove_HI`` among its modifications.
    """
    content_of = subtitle.get_modified_content

    def unmodified(**kwargs):
        named_with, subtitle.mods = subtitle.mods, []
        try:
            return content_of(**kwargs)
        finally:
            subtitle.mods = named_with

    subtitle.mods = mods
    subtitle.get_modified_content = unmodified


def _mark_working_providers(pool, providers, language=None) -> None:
    """End the outage of the providers that just answered a search without being discarded for an error.

    A provider the pool skipped (wrong kind of video, nothing left to search) was not asked: the pool creates a
    provider only when it queries it, and drops it while it is throttled.
    """
    discarded = getattr(pool, 'discarded_providers', None) or set()
    asked = getattr(pool, 'initialized_providers', None) or {}
    for name in services.in_outage('provider'):
        # A provider that does not support the language was not asked
        supported = name in provider_registry.names() and provider_registry[name].languages
        if name in providers and name in asked and name not in discarded and (
                not supported or language is None or language in supported):
            services.mark_available('provider', name)


def _blacklist_unusable_subtitles(video, subtitles, media_type, language, failed_subtitle=None):
    # A subtitle we cannot decode will be downloaded and fail to save again,
    # so record it as bad rather than retrying it forever.
    ids = {
        'radarrId': getattr(video, 'radarrId', None),
        'sonarrSeriesId': getattr(video, 'sonarrSeriesId', None),
        'sonarrEpisodeId': getattr(video, 'sonarrEpisodeId', None),
    }

    # save_subtitles tags the exception with the subtitle it choked on. Without
    # that tag we cannot tell which one failed, so fall back to the whole batch.
    for subtitle in [failed_subtitle] if failed_subtitle is not None else subtitles:
        logging.info(f'BAZARR blacklisting undecodable subtitle {subtitle.id} from {subtitle.provider_name}')
        blacklist_subtitle(subtitle.provider_name, subtitle.id, media_type, ids, language)


def _remove_superseded_subtitle(previous_path: str, saved_subtitles: list, formats: set[str]) -> None:
    """Delete the subtitle that an upgrade replaced, unless the upgrade wrote to the same file.

    Must run only after a successful save. ``save_subtitles`` writes one file per format but keeps
    only the last path in ``storage_path``, so every format's path is rebuilt from the stem. A
    candidate is the same file when both paths exist and are identical on disk (this also covers
    case differences on case-insensitive filesystems, symlinks and hardlinks). Otherwise the
    normalized absolute paths are compared.

    :param previous_path: path of the subtitle being replaced.
    :param saved_subtitles: subtitles returned by ``save_subtitles``.
    :param formats: formats requested from ``save_subtitles``.
    :return: None
    """
    for subtitle in saved_subtitles:
        stem = os.path.splitext(subtitle.storage_path)[0]
        for fmt in formats:
            written = stem + ('.srt' if fmt == 'srt' else f'.{fmt}')
            if os.path.exists(previous_path) and os.path.exists(written):
                try:
                    if os.path.samefile(previous_path, written):
                        return
                    continue
                except OSError:
                    pass
            if os.path.normcase(os.path.abspath(previous_path)) == os.path.normcase(os.path.abspath(written)):
                return
    try:
        os.remove(previous_path)
    except OSError:
        pass


def _get_language_obj(languages, language_items_by_object=None):
    # A list, not a set: searches follow the order of the input, which is the profile priority
    language_set = []

    if not isinstance(languages, (set, list)):
        languages = [languages]

    for language in languages:
        lang, hi_item, forced_item = language
        language_item = (lang, hi_item, forced_item)

        # Always use alpha2 in API Request
        lang = alpha3_from_alpha2(lang)

        lang_obj = _get_lang_obj(lang)

        if forced_item == "True":
            lang_obj = Language.rebuild(lang_obj, forced=True)
        if hi_item == "True":
            lang_obj = Language.rebuild(lang_obj, hi=True)

        if lang_obj not in language_set:
            language_set.append(lang_obj)
        if language_items_by_object is not None:
            language_items_by_object[lang_obj] = language_item

    return language_set


def parse_language_object(language):
    if isinstance(language, Language):
        hi = ":hi" if language.hi else ""
        forced = ":forced" if language.forced else ""
        return language.basename + hi + forced
    else:
        return language


def reload_missing_languages_from_db(path, media_type):
    """Reload the current normalized missing-language rows for a media path."""
    if media_type == 'series':
        confirmed_missing_subs = database.execute(
            select(TableEpisodes.sonarrEpisodeId)
            .where(TableEpisodes.path == path_mappings.path_replace_reverse(path)))\
            .first()
        media_id = confirmed_missing_subs.sonarrEpisodeId if confirmed_missing_subs else None
    else:
        confirmed_missing_subs = database.execute(
            select(TableMovies.radarrId)
            .where(TableMovies.path == path_mappings.path_replace_reverse_movie(path)))\
            .first()
        media_id = confirmed_missing_subs.radarrId if confirmed_missing_subs else None

    if not confirmed_missing_subs:
        reversed_path = path_mappings.path_replace_reverse(path) if media_type == 'series' else \
            path_mappings.path_replace_reverse_movie(path)
        logging.debug(f"BAZARR no media with this path have been found in database: {reversed_path}")
        return []

    languages = [
        missing_subtitle_to_language_tuple(language)
        for language in database.execute(
            select(TableMissingSubtitles.language)
            .where(TableMissingSubtitles.media_type == media_type)
            .where(TableMissingSubtitles.media_id == media_id)
        ).scalars()
    ]

    return _get_language_obj(languages=languages)
