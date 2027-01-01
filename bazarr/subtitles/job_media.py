# coding=utf-8
"""Which episode or movie each queued job works on, so it can be shown and linked."""

import logging

from app.database import (TableEpisodes, TableEpisodesSubtitles, TableMovies, TableMoviesSubtitles, TableShows,
                          database, select)

_QUERY_CHUNK = 900
# Jobs whose ``no`` is an episode or a movie; for others it is a whole series
_DOWNLOADS = {'episode_download_subtitles': 'episode', 'movies_download_subtitles': 'movie'}


def with_media(jobs):
    """Return the jobs, as listed by the queue, with their ``media`` (None without one) and their subtitle ``paths``."""
    keys = [_media_key(job['func'], job['kwargs'] or {}) for job in jobs]
    try:
        found = _load_media({key for key in keys if key})
    except Exception:
        # the queue has to be visible, above all when something is wrong
        logging.exception('BAZARR unable to read the media of the queued jobs')
        found = {}
    return [{**job, 'media': found.get(key), 'paths': _paths(job['kwargs'] or {})} for job, key in zip(jobs, keys)]


def _paths(kwargs):
    source = kwargs.get('source_path') or kwargs.get('source_srt_file')
    return [path for path in (kwargs.get('srt_path'), *(kwargs.get('srt_paths') or ()), source) if path]


def _media_key(func, kwargs):
    """What identifies the media: (kind, id). The kind of an extraction is the table of its subtitles."""
    kind = 'movie' if kwargs.get('media_type') == 'movie' else 'episode'
    if kwargs.get('media_id'):
        return kind, int(kwargs['media_id'])
    if episode_id := kwargs.get('sonarr_episode_id') or kwargs.get('sonarrEpisodeId'):
        return 'episode', int(episode_id)
    if movie_id := kwargs.get('radarr_id') or kwargs.get('radarrId'):
        return 'movie', int(movie_id)
    if func in _DOWNLOADS and kwargs.get('no'):
        return _DOWNLOADS[func], int(kwargs['no'])
    if kwargs.get('subtitles_id'):
        return f'{kind}_subtitles', int(kwargs['subtitles_id'])
    return None


def _episodes(key):
    return select(key.label('key'), TableEpisodes.sonarrEpisodeId, TableEpisodes.sonarrSeriesId, TableEpisodes.season,
                  TableEpisodes.episode, TableEpisodes.title.label('episode_title'), TableShows.title,
                  TableShows.year).join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)


def _movies(key):
    return select(key.label('key'), TableMovies.radarrId, TableMovies.title, TableMovies.year)


def _load_media(keys):
    """Return {key: media} for the keys that are still in the library."""
    queries = {
        'episode': (TableEpisodes.sonarrEpisodeId, _episodes(TableEpisodes.sonarrEpisodeId)),
        'movie': (TableMovies.radarrId, _movies(TableMovies.radarrId)),
        'episode_subtitles': (TableEpisodesSubtitles.id, _episodes(TableEpisodesSubtitles.id).join(
            TableEpisodesSubtitles, TableEpisodesSubtitles.sonarrEpisodeId == TableEpisodes.sonarrEpisodeId)),
        'movie_subtitles': (TableMoviesSubtitles.id, _movies(TableMoviesSubtitles.id).join(
            TableMoviesSubtitles, TableMoviesSubtitles.radarrId == TableMovies.radarrId)),
    }
    found = {}
    for kind, (column, query) in queries.items():
        ids = [media_id for key_kind, media_id in keys if key_kind == kind]
        for offset in range(0, len(ids), _QUERY_CHUNK):
            for row in database.execute(query.where(column.in_(ids[offset:offset + _QUERY_CHUNK]))).all():
                found[kind, row.key] = _movie(row) if kind.startswith('movie') else _episode(row)
    return found


def _episode(row):
    return {'type': 'episode', 'series_id': row.sonarrSeriesId, 'media_id': row.sonarrEpisodeId, 'title': row.title,
            'year': row.year, 'season': row.season, 'episode': row.episode, 'episode_title': row.episode_title}


def _movie(row):
    return {'type': 'movie', 'series_id': None, 'media_id': row.radarrId, 'title': row.title, 'year': row.year,
            'season': None, 'episode': None, 'episode_title': None}
