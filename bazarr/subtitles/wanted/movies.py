# coding=utf-8
# fmt: off

import logging
import operator

from functools import reduce

from sqlalchemy import func

from app.database import get_exclusion_clause, TableMissingSubtitles, TableMovies, database, select
from app.jobs_queue import jobs_queue, JobCanceled

from ..adaptive_searching import get_adaptive_search_policy
from subtitles.wanted_state import (
    due_missing_languages_statement,
    iter_due_missing_languages_maps,
)


_DUE_MOVIE_DETAILS_BATCH_SIZE = 300


def _count_searchable_due_movies(adaptive_search_policy, exclusion_clause):
    statement = (
        due_missing_languages_statement('movie', adaptive_search_policy)
        .join(TableMovies, TableMovies.radarrId == TableMissingSubtitles.media_id)
        .where(*exclusion_clause)
        .with_only_columns(func.count(func.distinct(TableMissingSubtitles.media_id)))
        .order_by(None)
    )
    return database.execute(statement).scalar() or 0


def wanted_search_missing_subtitles_movies(job_id=None, wait_for_completion=False):
    if not job_id:
        jobs_queue.add_job_from_function("Searching for missing movies subtitles", is_progress=True,
                                         wait_for_completion=wait_for_completion, is_cancellable=True)
        return
    _run_wanted_search_missing_subtitles_movies(job_id)


def _run_wanted_search_missing_subtitles_movies(job_id):
    from subtitles.tools import pipeline

    job = jobs_queue.get_job(job_id=job_id)
    adaptive_search_policy = get_adaptive_search_policy()
    exclusion_clause = get_exclusion_clause('movie')
    count_movies = _count_searchable_due_movies(adaptive_search_policy, exclusion_clause)
    jobs_queue.update_job_progress(job_id=job_id, progress_max=count_movies)

    if count_movies == 0:
        jobs_queue.update_job_progress(job_id=job_id, progress_value='max')

    processed_count = 0
    if count_movies:
        eligible_media_ids = select(TableMovies.radarrId).where(*exclusion_clause)
        for due_languages_by_chunk in iter_due_missing_languages_maps(
            'movie',
            adaptive_search_policy=adaptive_search_policy,
            batch_size=_DUE_MOVIE_DETAILS_BATCH_SIZE,
            eligible_media_ids=eligible_media_ids,
        ):
            due_movie_id_chunk = list(due_languages_by_chunk)
            base_conditions = [TableMovies.radarrId.in_(due_movie_id_chunk)]
            base_conditions += exclusion_clause
            for movie in database.execute(
                select(TableMovies.radarrId, TableMovies.title)
                .where(reduce(operator.and_, base_conditions))
            ):
                if job.cancel_event.is_set():
                    raise JobCanceled

                due_languages = due_languages_by_chunk.get(movie.radarrId)
                if not due_languages:
                    continue

                processed_count += 1
                jobs_queue.update_job_progress(job_id=job_id, progress_value=processed_count,
                                               progress_message=movie.title)

                # The flow records the attempt when it ends without a subtitle some step tried to get
                pipeline.enqueue_for_languages('movie', movie.radarrId, due_languages, trigger='wanted')

    jobs_queue.update_job_progress(job_id=job_id, progress_message="Search completed")
    jobs_queue.update_job_name(job_id=job_id, new_job_name="Searched for missing movies subtitles")
    logging.info('BAZARR Finished searching for missing Movies Subtitles. Check History for more information.')
