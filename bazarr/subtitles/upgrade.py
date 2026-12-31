# coding=utf-8
# fmt: off

import logging
import operator

from datetime import datetime, timedelta
from functools import reduce
from sqlalchemy import and_, or_

from app.config import settings
from constants import HI_EXCLUDED
from app.database import (get_exclusion_clause, get_audio_profile_languages, TableShows, TableEpisodes, TableMovies,
     TableHistory, TableHistoryMovie, database, select, func, get_profiles_list, TableEpisodesSubtitles,
     TableMoviesSubtitles)
from app.jobs_queue import jobs_queue, JobCanceled
from app.get_providers import get_providers
from subliminal_patch.score import MAX_SCORES
from utilities.path_mappings import path_mappings
from .language_utils import format_episode_part, resolve_audio_language
from .tools import flow_config
from .tools.pipeline import enqueue_subtitle_upgrade


def upgrade_subtitles(wait_for_completion=False):
    if 'search' not in flow_config.effective_group_order('obtain'):
        logging.info('BAZARR Subtitles are not upgraded because the Search online step of the subtitle flow is '
                     'disabled.')
        return

    use_sonarr = settings.general.use_sonarr
    use_radarr = settings.general.use_radarr

    if use_sonarr:
        upgrade_episodes_subtitles(wait_for_completion=wait_for_completion)

    if use_radarr:
        upgrade_movies_subtitles(wait_for_completion=wait_for_completion)

    logging.info('BAZARR Finished searching for Subtitles to upgrade. Check History for more information.')


def upgrade_episodes_subtitles(job_id=None, wait_for_completion=False):
    if not job_id:
        jobs_queue.add_job_from_function("Trying to upgrade episodes subtitles", is_progress=True,
                                         wait_for_completion=wait_for_completion, is_cancellable=True)
        return
    else:
        job = jobs_queue.get_job(job_id=job_id)

    episodes_to_upgrade = get_upgradable_episode_subtitles()
    episodes_data = [{
        'id': x.id,
        'seriesTitle': x.seriesTitle,
        'season': x.season,
        'episode': x.episode,
        'title': x.title,
        'language': x.language,
        'audio_language': x.audio_language,
        'video_path': x.video_path,
        'sceneName': x.sceneName,
        'score': x.score,
        'score_out_of': x.score_out_of,
        'sonarrEpisodeId': x.sonarrEpisodeId,
        'sonarrSeriesId': x.sonarrSeriesId,
        'subtitles_path': x.subtitles_path,
        'path': x.path,
        'profileId': x.profileId,
        'external_subtitles': x.external_subtitles,
    } for x in database.execute(
        select(TableHistory.id,
               TableShows.title.label('seriesTitle'),
               TableEpisodes.season,
               TableEpisodes.episode,
               TableEpisodes.title,
               TableHistory.language,
               TableEpisodes.audio_language,
               TableHistory.video_path,
               TableEpisodes.sceneName,
               TableHistory.score,
               TableHistory.score_out_of,
               TableHistory.sonarrEpisodeId,
               TableHistory.sonarrSeriesId,
               TableHistory.subtitles_path,
               TableEpisodes.path,
               TableShows.profileId,
               TableEpisodesSubtitles.path.label('external_subtitles'))
        .select_from(TableHistory)
        .join(TableShows, onclause=TableHistory.sonarrSeriesId == TableShows.sonarrSeriesId)
        .join(TableEpisodes, onclause=TableHistory.sonarrEpisodeId == TableEpisodes.sonarrEpisodeId)
        .join(TableEpisodesSubtitles, onclause=TableHistory.sonarrEpisodeId == TableEpisodesSubtitles.sonarrEpisodeId, isouter=True)
        .where(TableEpisodesSubtitles.path.is_not(None)))
    .all() if _language_still_desired(x.language, x.profileId) and x.video_path == x.path]

    for item in episodes_data:
        # do not consider subtitles that do not exist on disk anymore
        if item['subtitles_path'] != item['external_subtitles']:
            continue

        # Mark upgradable and get original_id
        item.update({'original_id': episodes_to_upgrade.get(item['id'])})
        item.update({'upgradable': item['id'] in episodes_to_upgrade.keys()})

        # cleanup the unused attributes
        del item['path']
        del item['external_subtitles']

    # Make sure to keep only upgradable episode subtitles
    episodes_data = [x for x in episodes_data if 'upgradable' in x and x['upgradable']]

    _enqueue_upgrades(
        job_id, job, 'episode', episodes_data, id_key='sonarrEpisodeId', title_key='seriesTitle',
        minimum_score=settings.general.minimum_score, max_score=MAX_SCORES['episode'],
        local_path=path_mappings.path_replace,
        progress_message=lambda episode: f'{episode["seriesTitle"]} - S{format_episode_part(episode["season"])}E'
                                         f'{format_episode_part(episode["episode"])} - {episode["title"]}')
    jobs_queue.update_job_name(job_id=job_id, new_job_name='Tried to upgrade episodes subtitles')


def upgrade_movies_subtitles(job_id=None, wait_for_completion=False):
    if not job_id:
        jobs_queue.add_job_from_function("Trying to upgrade movies subtitles", is_progress=True,
                                         wait_for_completion=wait_for_completion, is_cancellable=True)
        return
    else:
        job = jobs_queue.get_job(job_id=job_id)

    movies_to_upgrade = get_upgradable_movies_subtitles()
    movies_data = [{
        'id': x.id,
        'title': x.title,
        'language': x.language,
        'audio_language': x.audio_language,
        'video_path': x.video_path,
        'sceneName': x.sceneName,
        'score': x.score,
        'score_out_of': x.score_out_of,
        'radarrId': x.radarrId,
        'path': x.path,
        'profileId': x.profileId,
        'subtitles_path': x.subtitles_path,
        'external_subtitles': x.external_subtitles,
    } for x in database.execute(
        select(TableHistoryMovie.id,
               TableMovies.title,
               TableHistoryMovie.language,
               TableMovies.audio_language,
               TableHistoryMovie.video_path,
               TableMovies.sceneName,
               TableHistoryMovie.score,
               TableHistoryMovie.score_out_of,
               TableHistoryMovie.radarrId,
               TableHistoryMovie.subtitles_path,
               TableMovies.path,
               TableMovies.profileId,
               TableMoviesSubtitles.path.label('external_subtitles'))
        .select_from(TableHistoryMovie)
        .join(TableMovies, onclause=TableHistoryMovie.radarrId == TableMovies.radarrId)
        .join(TableMoviesSubtitles, onclause=TableHistoryMovie.radarrId == TableMoviesSubtitles.radarrId, isouter=True)
        .where(TableMoviesSubtitles.path.is_not(None)))
    .all() if _language_still_desired(x.language, x.profileId) and x.video_path == x.path]

    for item in movies_data:
        # do not consider subtitles that do not exist on disk anymore
        if item['subtitles_path'] != item['external_subtitles']:
            continue

        # Mark upgradable and get original_id
        item.update({'original_id': movies_to_upgrade.get(item['id'])})
        item.update({'upgradable': item['id'] in movies_to_upgrade.keys()})

        # cleanup the unused attributes
        del item['path']
        del item['external_subtitles']

    # Make sure to keep only upgradable movie subtitles
    movies_data = [x for x in movies_data if 'upgradable' in x and x['upgradable']]

    _enqueue_upgrades(
        job_id, job, 'movie', movies_data, id_key='radarrId', title_key='title',
        minimum_score=settings.general.minimum_score_movie, max_score=MAX_SCORES['movie'],
        local_path=path_mappings.path_replace_movie, progress_message=lambda movie: movie['title'])
    jobs_queue.update_job_name(job_id=job_id, new_job_name='Tried to upgrade movies subtitles')


def _enqueue_upgrades(job_id, job, media_type, items, id_key, title_key, minimum_score, max_score, local_path,
                      progress_message):
    """Queue one flow job per media with its upgradable subtitles.

    A media that already has a flow job is skipped: the next run picks it up.
    """
    media = {}
    for item in items:
        media.setdefault(item[id_key], []).append(item)

    jobs_queue.update_job_progress(job_id=job_id, progress_max=len(media))
    if not media:
        jobs_queue.update_job_progress(job_id=job_id, progress_value='max')

    for i, (media_id, subtitles) in enumerate(media.items(), start=1):
        if job.cancel_event.is_set():
            raise JobCanceled

        providers_list = get_providers()

        jobs_queue.update_job_progress(job_id=job_id, progress_value=i,
                                       progress_message=progress_message(subtitles[0]))

        if not providers_list:
            logging.info("BAZARR All providers are throttled")
            return

        upgrades = []
        for subtitle in subtitles:
            language, is_forced, is_hi = parse_language_string(subtitle['language'])
            if not language:
                continue
            if is_hi == 'True' and not _is_hi_required(language, subtitle['profileId']):
                is_hi = 'False'

            upgrades.append({
                'target': language + (':forced' if is_forced == 'True' else '') + (':hi' if is_hi == 'True' else ''),
                'minimum_score': _upgrade_minimum_score(subtitle['score'], minimum_score,
                                                        subtitle['score_out_of'] or max_score),
                'previous_subtitles_path': local_path(subtitle['subtitles_path']),
                'upgraded_from_id': subtitle['original_id'] or subtitle['id'],  # None on the initial upgrade
                'profile_id': subtitle['profileId'],
                'scene_name': subtitle['sceneName'],
                'title': subtitle[title_key],
                'audio_language': resolve_audio_language(get_audio_profile_languages(subtitle['audio_language']),
                                                         fallback=None),
            })

        if upgrades and not enqueue_subtitle_upgrade(media_type, media_id, upgrades):
            logging.debug(f'BAZARR {media_type} {media_id} already has a subtitle flow job; '
                          f'it will be upgraded on a next run')


def get_queries_condition_parameters():
    days_to_upgrade_subs = settings.general.days_to_upgrade_subs
    minimum_timestamp = (datetime.now() - timedelta(days=int(days_to_upgrade_subs)))

    if settings.general.upgrade_manual:
        query_actions = [1, 2, 3, 4, 6]
    else:
        query_actions = [1, 3]

    return [minimum_timestamp, query_actions]


def parse_language_string(language_string):
    if not isinstance(language_string, str):
        return ['', "False", "False"]

    language_string = language_string.strip()
    if not language_string:
        return ['', "False", "False"]

    if language_string.endswith('forced'):
        language = language_string.split(':')[0]
        is_forced = "True"
        is_hi = "False"
    elif language_string.endswith('hi'):
        language = language_string.split(':')[0]
        is_forced = "False"
        is_hi = "True"
    else:
        language = language_string.split(':')[0]
        is_forced = "False"
        is_hi = "False"

    return [language, is_forced, is_hi]


def _upgrade_minimum_score(score, minimum_score, score_out_of):
    try:
        return max(int(score), int(round(minimum_score * score_out_of / 100, 0)))
    except (TypeError, ValueError):
        return None


def get_upgradable_episode_subtitles(history_id_list=None):
    if not settings.general.upgrade_subs:
        # return an empty set of rows
        logging.debug("Subtitles upgrade is disabled so we wont go further.")
        return {}

    minimum_timestamp, query_actions = get_queries_condition_parameters()
    logging.debug(f"Minimum timestamp used for subtitles upgrade: {minimum_timestamp}")
    logging.debug(f"These actions are considered for subtitles upgrade: {query_actions}")

    logging.debug("Determining upgradable episode subtitles")
    last_since_delete_subquery = (
        select(TableHistory.video_path,
               TableHistory.language,
               func.max(TableHistory.id).label('last_delete_id'))
        .group_by(TableHistory.video_path, TableHistory.language)
        .where(TableHistory.action == 0)
        .subquery()
    )

    max_id_timestamp = select(TableHistory.video_path,
                              TableHistory.language,
                              func.max(TableHistory.timestamp).label('timestamp')) \
        .outerjoin(last_since_delete_subquery, onclause=and_(
            TableHistory.video_path == last_since_delete_subquery.c.video_path,
            TableHistory.language == last_since_delete_subquery.c.language)) \
        .group_by(TableHistory.video_path, TableHistory.language) \
        .where(and_(TableHistory.action.in_(query_actions),
                    or_(last_since_delete_subquery.c.last_delete_id.is_(None),
                        TableHistory.id > last_since_delete_subquery.c.last_delete_id))) \
        .distinct() \
        .subquery()

    upgradable_episodes_conditions = [(TableHistory.action.in_(query_actions)),
                                      (TableHistory.timestamp > minimum_timestamp),
                                      or_(and_(TableHistory.score.is_(None), TableHistory.action == 6),
                                      (TableHistory.score < TableHistory.score_out_of - 3))]
    upgradable_episodes_conditions += get_exclusion_clause('series')
    subtitles_to_upgrade = database.execute(
        select(TableHistory.id,
               TableHistory.video_path,
               TableHistory.language,
               TableHistory.upgradedFromId)
        .select_from(TableHistory)
        .join(TableShows, onclause=TableHistory.sonarrSeriesId == TableShows.sonarrSeriesId)
        .join(TableEpisodes, onclause=TableHistory.sonarrEpisodeId == TableEpisodes.sonarrEpisodeId)
        .join(max_id_timestamp, onclause=and_(TableHistory.video_path == max_id_timestamp.c.video_path,
                                              TableHistory.language == max_id_timestamp.c.language,
                                              max_id_timestamp.c.timestamp == TableHistory.timestamp))
        .where(reduce(operator.and_, upgradable_episodes_conditions))
        .order_by(TableHistory.timestamp.desc())) \
        .all()
    logging.debug(f"{len(subtitles_to_upgrade)} subtitles are candidates and we've selected the latest timestamp for "
                  f"each of them.")

    upgradable_episode_subtitles = {}
    for subtitle_to_upgrade in subtitles_to_upgrade:
        # exclude subtitles that are not in history_id_list if provided
        if history_id_list and subtitle_to_upgrade.id not in history_id_list:
            continue

        # exclude subtitles with ID that as been "upgraded from" and shouldn't be considered
        if any(x.upgradedFromId == subtitle_to_upgrade.id for x in subtitles_to_upgrade):
            logging.debug(f"TableHistory ID {subtitle_to_upgrade.id} is the original subtitles event and has already "
                          f"been upgraded so we'll skip it.")
            continue

        # check if we have the original subtitles ID in database
        if subtitle_to_upgrade.upgradedFromId:
            upgradable_episode_subtitles.update({subtitle_to_upgrade.id: subtitle_to_upgrade.upgradedFromId})
            logging.debug(f"The original subtitles ID for TableHistory ID {subtitle_to_upgrade.id} stored in DB is: "
                          f"{subtitle_to_upgrade.upgradedFromId}")
            continue
        else:
            upgradable_episode_subtitles.update({subtitle_to_upgrade.id: None})
            logging.debug(f"It seems to be the first time we've seen this TableHistory ID {subtitle_to_upgrade.id}.")
            continue

    logging.debug(f"We've found {len(upgradable_episode_subtitles)} episode subtitles IDs to be upgradable")
    return upgradable_episode_subtitles


def get_upgradable_movies_subtitles(history_id_list=None):
    if not settings.general.upgrade_subs:
        # return an empty set of rows
        logging.debug("Subtitles upgrade is disabled so we won't go further.")
        return {}

    minimum_timestamp, query_actions = get_queries_condition_parameters()
    logging.debug(f"Minimum timestamp used for subtitles upgrade: {minimum_timestamp}")
    logging.debug(f"These actions are considered for subtitles upgrade: {query_actions}")

    logging.debug("Determining upgradable movie subtitles")
    last_since_delete_subquery = (
        select(TableHistoryMovie.video_path,
               TableHistoryMovie.language,
               func.max(TableHistoryMovie.id).label('last_delete_id'))
        .group_by(TableHistoryMovie.video_path, TableHistoryMovie.language)
        .where(TableHistoryMovie.action == 0)
        .subquery()
    )

    max_id_timestamp = select(TableHistoryMovie.video_path,
                              TableHistoryMovie.language,
                              func.max(TableHistoryMovie.timestamp).label('timestamp')) \
        .outerjoin(last_since_delete_subquery, onclause=and_(
            TableHistoryMovie.video_path == last_since_delete_subquery.c.video_path,
            TableHistoryMovie.language == last_since_delete_subquery.c.language)) \
        .group_by(TableHistoryMovie.video_path, TableHistoryMovie.language) \
        .where(and_(TableHistoryMovie.action.in_(query_actions),
                    or_(last_since_delete_subquery.c.last_delete_id.is_(None),
                        TableHistoryMovie.id > last_since_delete_subquery.c.last_delete_id))) \
        .distinct() \
        .subquery()

    upgradable_movies_conditions = [(TableHistoryMovie.action.in_(query_actions)),
                                    (TableHistoryMovie.timestamp > minimum_timestamp),
                                    or_(and_(TableHistoryMovie.score.is_(None), TableHistoryMovie.action == 6),
                                    (TableHistoryMovie.score < TableHistoryMovie.score_out_of - 3))]
    upgradable_movies_conditions += get_exclusion_clause('movie')
    subtitles_to_upgrade = database.execute(
        select(TableHistoryMovie.id,
               TableHistoryMovie.video_path,
               TableHistoryMovie.language,
               TableHistoryMovie.upgradedFromId)
        .select_from(TableHistoryMovie)
        .join(TableMovies, onclause=TableHistoryMovie.radarrId == TableMovies.radarrId)
        .join(max_id_timestamp, onclause=and_(TableHistoryMovie.video_path == max_id_timestamp.c.video_path,
                                              TableHistoryMovie.language == max_id_timestamp.c.language,
                                              max_id_timestamp.c.timestamp == TableHistoryMovie.timestamp))
        .where(reduce(operator.and_, upgradable_movies_conditions))
        .order_by(TableHistoryMovie.timestamp.desc())) \
        .all()
    logging.debug(f"{len(subtitles_to_upgrade)} subtitles are candidates and we've selected the latest timestamp for "
                  f"each of them.")

    upgradable_movie_subtitles = {}
    for subtitle_to_upgrade in subtitles_to_upgrade:
        # exclude subtitles that are not in history_id_list if provided
        if history_id_list and subtitle_to_upgrade.id not in history_id_list:
            continue

        # exclude subtitles with ID that as been "upgraded from" and shouldn't be considered
        if any(x.upgradedFromId == subtitle_to_upgrade.id for x in subtitles_to_upgrade):
            logging.debug(f"TableHistoryMovie ID {subtitle_to_upgrade.id} is the original subtitles event and has "
                          f"already been upgraded so we'll skip it.")
            continue

        # check if we have the original subtitles ID in database
        if subtitle_to_upgrade.upgradedFromId:
            upgradable_movie_subtitles.update({subtitle_to_upgrade.id: subtitle_to_upgrade.upgradedFromId})
            logging.debug(f"The original subtitles ID for TableHistoryMovie ID {subtitle_to_upgrade.id} stored in DB "
                          f"is: {subtitle_to_upgrade.upgradedFromId}")
            continue
        else:
            upgradable_movie_subtitles.update({subtitle_to_upgrade.id: None})
            logging.debug(f"It seems to be the first time we've seen this TableHistoryMovie ID "
                          f"{subtitle_to_upgrade.id}.")
            continue

    logging.debug(f"We've found {len(upgradable_movie_subtitles)} movie subtitles IDs to be upgradable")
    return upgradable_movie_subtitles


def _language_still_desired(language, profile_id):
    if not profile_id:
        return False

    profile = get_profiles_list(profile_id)
    if not isinstance(profile, dict):
        return False

    if language in _language_from_items(profile.get('items', [])):
        return True
    else:
        return False


def _language_from_items(items):
    results = []
    if not isinstance(items, list):
        return results

    for item in items:
        if not isinstance(item, dict):
            continue

        language = item.get('language')
        if not isinstance(language, str) or not language.strip():
            continue

        if str(item.get('forced')) == 'True':
            results.append(f'{language}:forced')
        elif str(item.get('hi')) == 'True':
            results.append(f'{language}:hi')
        elif item.get('hi') == HI_EXCLUDED:
            results.append(language)
        else:
            results.append(language)
            results.append(f'{language}:hi')
    return results


def _is_hi_required(language, profile_id):
    profile = get_profiles_list(profile_id=profile_id)
    if not isinstance(language, str):
        return False
    if not isinstance(profile, dict):
        return False

    items = profile.get('items')
    if not isinstance(items, list):
        return False

    base_language = language.split(':')[0]
    for item in items:
        if not isinstance(item, dict):
            continue
        if base_language == item.get('language') and str(item.get('hi')) == 'True':
            return True
    return False
