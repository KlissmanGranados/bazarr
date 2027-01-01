# coding=utf-8

import os
import logging

from subliminal.subtitle import SUBTITLE_EXTENSIONS

from app.event_handler import event_stream
from app.events import publish
from languages.get_languages import language_from_alpha2
from utilities.path_mappings import path_mappings
from subtitles.indexer.series import store_subtitles
from subtitles.indexer.movies import store_subtitles_movie
from subtitles.processing import ProcessSubtitlesResult
from sonarr.history import history_log
from radarr.history import history_log_movie
from sonarr.notify import notify_sonarr
from radarr.notify import notify_radarr


def delete_subtitles(media_type, language, forced, hi, media_path, subtitles_path, sonarr_series_id=None,
                     sonarr_episode_id=None, radarr_id=None):
    if not subtitles_path:
        logging.error('No subtitles to delete.')
        return False

    if not os.path.splitext(subtitles_path)[1] in SUBTITLE_EXTENSIONS:
        logging.error('BAZARR can only delete subtitles files.')
        return False

    language_log = language if isinstance(language, str) and language else "unknown"
    language_string = language_from_alpha2(language) if isinstance(language, str) else None
    if not language_string:
        language_string = language if isinstance(language, str) and language else "Unknown"
    if hi in [True, 'true', 'True']:
        language_log += ':hi'
        language_string += ' HI'
    elif forced in [True, 'true', 'True']:
        language_log += ':forced'
        language_string += ' forced'

    if media_type == 'series':
        pr = path_mappings.path_replace
        prr = path_mappings.path_replace_reverse
    else:
        pr = path_mappings.path_replace_movie
        prr = path_mappings.path_replace_reverse_movie

    result = ProcessSubtitlesResult(message=f"{language_string} subtitles deleted from disk.",
                                    reversed_path=prr(media_path),
                                    downloaded_language_code2=language_log,
                                    downloaded_provider=None,
                                    score=None,
                                    forced=None,
                                    subtitle_id=None,
                                    reversed_subtitles_path=prr(subtitles_path),
                                    hearing_impaired=None)

    # callers pass the local video path already, and mapping it again would repeat the local folder
    event_fields = {'video_path': media_path, 'subtitle_path': pr(subtitles_path), 'message': result.message,
                    'language': language_log.split(':')[0], 'hi': language_log.endswith(':hi'),
                    'forced': language_log.endswith(':forced')}

    if media_type == 'series':
        try:
            os.remove(pr(subtitles_path))
        except OSError:
            logging.exception(f'BAZARR cannot delete subtitles file: {subtitles_path}')
            store_subtitles(sonarr_episode_id)
            return False
        else:
            store_subtitles(sonarr_episode_id)
            history_log(0, sonarr_series_id, sonarr_episode_id, result)
            publish('subtitle.deleted', 'episode', sonarr_episode_id, **event_fields)
            notify_sonarr(sonarr_series_id)
            event_stream(type='series', action='update', payload=sonarr_series_id)
            event_stream(type='episode-wanted', action='update', payload=sonarr_episode_id)

            return True
    else:
        try:
            os.remove(pr(subtitles_path))
        except OSError:
            logging.exception(f'BAZARR cannot delete subtitles file: {subtitles_path}')
            store_subtitles_movie(radarr_id)
            return False
        else:
            store_subtitles_movie(radarr_id)
            history_log_movie(0, radarr_id, result)
            publish('subtitle.deleted', 'movie', radarr_id, **event_fields)
            notify_radarr(radarr_id)
            event_stream(type='movie-wanted', action='update', payload=radarr_id)

            return True


def delete_and_blacklist_subtitles(media_type, media_id, subtitles_path, **kwargs):
    """Delete a subtitles file and blacklist it when a provider delivered it. Return (deleted, blacklisted).

    ``subtitles_path`` is the indexed path, ``media_id`` the episode or movie; the rest goes to delete_subtitles.
    """
    from radarr.blacklist import blacklist_log_movie
    from sonarr.blacklist import blacklist_log
    from subtitles.origin import get_provider_subtitles

    # once deleted, its history does not say who delivered it anymore
    entry = get_provider_subtitles(media_type, [media_id]).get((media_id, subtitles_path))
    if not delete_subtitles(media_type=media_type, subtitles_path=subtitles_path, **kwargs):
        return False, False
    if not entry:
        return True, False
    if media_type == 'series':
        blacklist_log(sonarr_series_id=kwargs['sonarr_series_id'], sonarr_episode_id=media_id,
                      provider=entry.provider, subs_id=entry.subs_id, language=entry.language)
    else:
        blacklist_log_movie(radarr_id=media_id, provider=entry.provider, subs_id=entry.subs_id,
                            language=entry.language)
    return True, True


def search_replacement(media_type, media_id):
    """Search what is missing after blacklisting a subtitle. Its file is already gone, so a failure is only logged."""
    from subtitles.mass_download import episode_download_subtitles, movies_download_subtitles

    try:
        if media_type == 'series':
            episode_download_subtitles(no=media_id)
        else:
            movies_download_subtitles(media_id)
    except Exception:
        # the scheduled search looks for it later
        logging.exception(f'BAZARR could not search a replacement for the blacklisted subtitles of '
                          f'{"episode" if media_type == "series" else "movie"} {media_id}')
