# coding=utf-8
# fmt: off

import logging
import operator

from functools import reduce

from sqlalchemy import func

from app.database import get_exclusion_clause, TableMissingSubtitles, TableShows, TableEpisodes, database, select
from app.jobs_queue import jobs_queue, JobCanceled

from ..adaptive_searching import get_adaptive_search_policy
from ..language_utils import format_episode_part
from subtitles.wanted_state import (
    due_missing_languages_statement,
    iter_due_missing_languages_maps,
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


def wanted_search_missing_subtitles_series(job_id=None, wait_for_completion=False):
    if not job_id:
        jobs_queue.add_job_from_function("Searching for missing series subtitles", is_progress=True,
                                         wait_for_completion=wait_for_completion, is_cancellable=True)
        return
    _run_wanted_search_missing_subtitles_series(job_id)


def _run_wanted_search_missing_subtitles_series(job_id):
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

                # The flow records the attempt when it ends without a subtitle some step tried to get
                pipeline.enqueue_for_languages('episode', episode.sonarrEpisodeId, due_languages, trigger='wanted')

    jobs_queue.update_job_progress(job_id=job_id, progress_message="Search completed")
    jobs_queue.update_job_name(job_id=job_id, new_job_name="Searched for missing series subtitles")
    logging.info('BAZARR Finished searching for missing Series Subtitles. Check History for more information.')
