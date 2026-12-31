# coding=utf-8
# fmt: off

import logging
import operator
import time

from functools import reduce

from sqlalchemy import func

from app.database import get_exclusion_clause, TableMissingSubtitles, TableShows, TableEpisodes, database, select
from app.jobs_queue import jobs_queue, JobCanceled

from ..adaptive_searching import get_adaptive_search_policy
from ..language_utils import format_episode_part
from subtitles.wanted_state import (
    due_missing_languages_statement,
    iter_due_missing_languages_maps,
    record_failed_subtitle_attempts_map,
)


_DUE_EPISODE_DETAILS_BATCH_SIZE = 300


def _count_searchable_due_episodes(adaptive_search_policy, exclusion_clause):
    statement = (
        due_missing_languages_statement('series', adaptive_search_policy)
        .join(TableEpisodes, TableEpisodes.sonarrEpisodeId == TableMissingSubtitles.media_id)
        .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
        .where(*exclusion_clause)
        .with_only_columns(func.count(func.distinct(TableMissingSubtitles.media_id)))
        .order_by(None)
    )
    return database.execute(statement).scalar() or 0


def wanted_download_subtitles(media_id):
    """Run the subtitle flow for one wanted episode. Unused: only the package ``__init__`` still exports it."""
    from subtitles.tools import pipeline

    pipeline.enqueue_pipeline_for_missing('episode', [media_id], trigger='wanted')


def _record_failed_episode_attempts(failed_attempt_languages, attempted_at_by_media_id=None):
    return record_failed_subtitle_attempts_map(
        'series',
        failed_attempt_languages,
        attempted_at_by_media_id=attempted_at_by_media_id,
    )


def _record_pending_failed_episode_attempts(pending_failed_attempts):
    if not pending_failed_attempts:
        return
    languages_by_media_id = {}
    attempted_at_by_media_id = {}
    for media_id, (languages, attempted_at) in pending_failed_attempts.items():
        languages_by_media_id[media_id] = languages
        attempted_at_by_media_id[media_id] = attempted_at
    _record_failed_episode_attempts(languages_by_media_id, attempted_at_by_media_id)
    pending_failed_attempts.clear()


def wanted_search_missing_subtitles_series(job_id=None, wait_for_completion=False):
    if not job_id:
        jobs_queue.add_job_from_function("Searching for missing series subtitles", is_progress=True,
                                         wait_for_completion=wait_for_completion, is_cancellable=True)
        return
    pending_failed_attempts = {}
    try:
        _run_wanted_search_missing_subtitles_series(job_id, pending_failed_attempts)
    except Exception:
        try:
            _record_pending_failed_episode_attempts(pending_failed_attempts)
        except Exception:
            logging.exception("BAZARR failed to save completed series search attempts after a search error")
        raise


def _run_wanted_search_missing_subtitles_series(job_id, pending_failed_attempts):
    from subtitles.tools import pipeline

    job = jobs_queue.get_job(job_id=job_id)
    adaptive_search_policy = get_adaptive_search_policy()
    exclusion_clause = get_exclusion_clause('series')
    count_episodes = _count_searchable_due_episodes(adaptive_search_policy, exclusion_clause)
    jobs_queue.update_job_progress(job_id=job_id, progress_max=count_episodes)

    if count_episodes == 0:
        jobs_queue.update_job_progress(job_id=job_id, progress_value='max')

    processed_count = 0
    if count_episodes:
        eligible_media_ids = (
            select(TableEpisodes.sonarrEpisodeId)
            .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
            .where(*exclusion_clause)
        )
        for due_languages_by_chunk in iter_due_missing_languages_maps(
            'series',
            adaptive_search_policy=adaptive_search_policy,
            batch_size=_DUE_EPISODE_DETAILS_BATCH_SIZE,
            eligible_media_ids=eligible_media_ids,
        ):
            due_episode_id_chunk = list(due_languages_by_chunk)
            base_conditions = [TableEpisodes.sonarrEpisodeId.in_(due_episode_id_chunk)]
            base_conditions += exclusion_clause
            for episode in database.execute(
                select(TableEpisodes.sonarrEpisodeId,
                       TableEpisodes.season,
                       TableEpisodes.episode,
                       TableShows.title,
                       TableEpisodes.title.label('episodeTitle'))
                .select_from(TableEpisodes)
                .join(TableShows)
                .where(reduce(operator.and_, base_conditions))
            ):
                if job.cancel_event.is_set():
                    raise JobCanceled

                due_languages = due_languages_by_chunk.get(episode.sonarrEpisodeId)
                if not due_languages:
                    continue

                processed_count += 1
                season_part = format_episode_part(episode.season)
                episode_part = format_episode_part(episode.episode)
                jobs_queue.update_job_progress(
                    job_id=job_id,
                    progress_value=processed_count,
                    progress_message=f'{episode.title} - S{season_part}E{episode_part}'
                                     f' - {episode.episodeTitle}',
                )

                if pipeline.enqueue_for_languages('episode', episode.sonarrEpisodeId, due_languages,
                                                  trigger='wanted'):
                    # Each enqueue counts as an attempt, so adaptive searching backs off instead of queueing the
                    # same media again on every scheduled run.
                    pending_failed_attempts[episode.sonarrEpisodeId] = (due_languages, time.time())
            _record_pending_failed_episode_attempts(pending_failed_attempts)

    jobs_queue.update_job_progress(job_id=job_id, progress_message="Search completed")
    jobs_queue.update_job_name(job_id=job_id, new_job_name="Searched for missing series subtitles")
    logging.info('BAZARR Finished searching for missing Series Subtitles. Check History for more information.')
