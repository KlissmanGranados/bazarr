# coding=utf-8
# fmt: off

import os

from app.database import TableEpisodes, TableShows, database, select
from utilities.path_mappings import path_mappings


def series_download_subtitles(no):
    """Run the subtitle flow for every episode of the series that misses subtitles."""
    from subtitles.tools import pipeline

    series = database.execute(select(TableShows.path).where(TableShows.sonarrSeriesId == no)).first()
    if series:
        directory = path_mappings.path_replace(series.path)
        if not os.path.isdir(directory) or not os.access(directory, os.R_OK):
            raise OSError(f'Series directory not found or unreadable: {directory}')

    episode_ids = [row.sonarrEpisodeId for row in database.execute(
        select(TableEpisodes.sonarrEpisodeId)
        .where(TableEpisodes.sonarrSeriesId == no)
        .order_by(TableEpisodes.season, TableEpisodes.episode))]
    pipeline.enqueue_pipeline_for_missing('episode', episode_ids, trigger='search')


def episode_download_subtitles(no, job_id=None):
    """Run the subtitle flow for the episode's missing subtitles. ``job_id`` is set when run as a queued job."""
    from subtitles.tools import pipeline

    pipeline.require_media_file('episode', no)
    pipeline.enqueue_pipeline_for_missing('episode', [no], trigger='search')


def episode_download_specific_subtitles(sonarr_series_id, sonarr_episode_id, language, hi, forced, job_id=None):
    """Run the subtitle flow for one language of the episode."""
    from subtitles.tools import pipeline

    token = ':'.join([language] + [flag for flag, wanted in (('forced', forced), ('hi', hi)) if wanted == 'True'])
    pipeline.require_media_file('episode', sonarr_episode_id)
    pipeline.enqueue_for_languages('episode', sonarr_episode_id, [token], trigger='manual')
