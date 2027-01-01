# coding=utf-8
"""What failed, kept until the user or a later change settles it: subtitles whose synchronization was rejected or failed,
and any other job.

Any later history entry of the file (synchronized, replaced, deleted...) settles it, see sonarr/history.py and
radarr/history.py.
"""

import json
import re

from datetime import datetime

from sqlalchemy import or_

from app.database import (TableEpisodes, TableEpisodesSubtitles, TableMovies, TableMoviesSubtitles,
                          TableRejectedSyncs, TableShows, database, delete, func, insert, select)
from app.event_handler import event_stream
from app.jobs_queue import jobs_queue
from app.logger import FileHandlerFormatter
from subtitles.origin import get_provider_subtitles
from utilities.path_mappings import path_mappings

_QUERY_CHUNK = 900
_MAX_DETAIL = 500
# Besides those the log hides: the key of Google services, tokens in headers and passwords in addresses
_SECRETS = re.compile(r'(?<=[?&]key=)[^&\s\'"]+|(?<=Bearer )[^\s\'"]+|(?<=://)[^/\s:@]+:[^/\s@]+(?=@)', re.IGNORECASE)


def _hide_secrets(text):
    """An error often has the whole address that was requested."""
    return _SECRETS.sub('xxxxxxxx', FileHandlerFormatter().formatApikey(text))


def record_rejected_sync(srt_path, language, hi, reasons, sonarr_series_id=None, sonarr_episode_id=None,
                         radarr_id=None):
    """Remember that this file could not be synchronized, replacing what was known of it.

    ``reasons`` is a list of {'code': ..., 'value': ..., 'limit': ..., 'detail': ...}; only the code is required.
    """
    if not sonarr_episode_id and not radarr_id:
        return False
    path = (path_mappings.path_replace_reverse(srt_path) if sonarr_episode_id
            else path_mappings.path_replace_reverse_movie(srt_path))
    code, _, modifier = str(language).partition(':')
    reasons = [{**reason, 'detail': _hide_secrets(str(reason['detail']))} if reason.get('detail') else reason
               for reason in reasons]
    database.execute(delete(TableRejectedSyncs).where(*_same_file(path, sonarr_episode_id, radarr_id)))
    database.execute(insert(TableRejectedSyncs).values(
        sonarrSeriesId=sonarr_series_id if sonarr_episode_id else None,
        sonarrEpisodeId=sonarr_episode_id or None,
        radarrId=None if sonarr_episode_id else radarr_id,
        path=path,
        language=code,
        hi=bool(hi) or modifier == 'hi',
        reasons=json.dumps(reasons),
        timestamp=datetime.now(),
    ))
    event_stream(type='rejected-syncs')
    return True


def record_failed_job(name, error):
    """Remember that this job failed, replacing its earlier failure: a scheduled one may fail every hour."""
    name, detail = _hide_secrets(name), _hide_secrets(str(error) or type(error).__name__)[:_MAX_DETAIL]
    database.execute(delete(TableRejectedSyncs).where(TableRejectedSyncs.job_name == name))
    database.execute(insert(TableRejectedSyncs).values(
        job_name=name, path='', language='', hi=False, reasons=json.dumps([{'code': 'job', 'detail': detail}]),
        timestamp=datetime.now()))
    event_stream(type='rejected-syncs')


def settle_rejected_sync(srt_path, sonarr_episode_id=None, radarr_id=None):
    """Forget the rejection of a file whose timing the user corrected by hand."""
    path = (path_mappings.path_replace_reverse(srt_path) if sonarr_episode_id
            else path_mappings.path_replace_reverse_movie(srt_path))
    database.execute(delete(TableRejectedSyncs).where(*_same_file(path, sonarr_episode_id, radarr_id)))
    event_stream(type='rejected-syncs')


def _same_file(path, sonarr_episode_id, radarr_id):
    media = (TableRejectedSyncs.sonarrEpisodeId == sonarr_episode_id if sonarr_episode_id
             else TableRejectedSyncs.radarrId == radarr_id)
    return TableRejectedSyncs.path == path, media


def _query(*columns):
    """Select from the failures: jobs, and the files that are still indexed.

    A file removed or renamed outside Bazarr is left out.
    """
    return (
        select(*columns)
        .select_from(TableRejectedSyncs)
        .outerjoin(TableEpisodes, TableEpisodes.sonarrEpisodeId == TableRejectedSyncs.sonarrEpisodeId)
        .outerjoin(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
        .outerjoin(TableMovies, TableMovies.radarrId == TableRejectedSyncs.radarrId)
        .where(or_(
            TableRejectedSyncs.job_name.is_not(None),
            select(TableEpisodesSubtitles.id)
            .where(TableEpisodesSubtitles.path == TableRejectedSyncs.path,
                   TableEpisodesSubtitles.sonarrEpisodeId == TableRejectedSyncs.sonarrEpisodeId).exists(),
            select(TableMoviesSubtitles.id)
            .where(TableMoviesSubtitles.path == TableRejectedSyncs.path,
                   TableMoviesSubtitles.radarrId == TableRejectedSyncs.radarrId).exists())))


def _rows(*conditions, start=0, length=None):
    """The failures that match, newest first."""
    statement = (
        _query(TableRejectedSyncs.id, TableRejectedSyncs.path, TableRejectedSyncs.language, TableRejectedSyncs.hi,
               TableRejectedSyncs.reasons, TableRejectedSyncs.timestamp, TableRejectedSyncs.sonarrSeriesId,
               TableRejectedSyncs.sonarrEpisodeId, TableRejectedSyncs.radarrId, TableRejectedSyncs.job_name,
               func.coalesce(TableEpisodes.path, TableMovies.path).label('video_path'),
               func.coalesce(TableShows.title, TableMovies.title).label('title'), TableEpisodes.season,
               TableEpisodes.episode, TableEpisodes.title.label('episode_title'))
        .where(*conditions)
        .order_by(TableRejectedSyncs.timestamp.desc(), TableRejectedSyncs.id.desc()))
    if length is not None:
        statement = statement.limit(length).offset(start)
    return database.execute(statement).all()


def _files(ids):
    """The rows of these ids that are files, not jobs."""
    return [row for offset in range(0, len(ids), _QUERY_CHUNK)
            for row in _rows(TableRejectedSyncs.id.in_(ids[offset:offset + _QUERY_CHUNK]),
                             TableRejectedSyncs.job_name.is_(None))]


def ids_up_to(last_id, excluded=()):
    """The ids of every failure the user could see when the newest one was ``last_id``, but the excluded ones.

    What fails after the user chose "all" has a greater id and is never part of it.
    """
    left_out = set(excluded)
    found = database.execute(_query(TableRejectedSyncs.id).where(TableRejectedSyncs.id <= last_id)
                             .order_by(TableRejectedSyncs.timestamp.desc(), TableRejectedSyncs.id.desc())).scalars()
    return [failure_id for failure_id in found if failure_id not in left_out]


def _local_paths(row):
    """The video and the subtitles file, as this machine sees them."""
    local = path_mappings.path_replace if row.sonarrEpisodeId else path_mappings.path_replace_movie
    return local(row.video_path), local(row.path)


def _provider_subtitles(rows):
    """Return {rejected id: provider subtitle} for the files that are still what a provider delivered."""
    episodes = [row.sonarrEpisodeId for row in rows if row.sonarrEpisodeId]
    movies = [row.radarrId for row in rows if not row.sonarrEpisodeId]
    found = {'series': get_provider_subtitles('series', episodes), 'movie': get_provider_subtitles('movie', movies)}
    return {row.id: entry for row in rows
            if (entry := found['series' if row.sonarrEpisodeId else 'movie'].get(
                (row.sonarrEpisodeId or row.radarrId, row.path)))}


def list_rejected_syncs(start=0, length=None):
    """A page of the failures, with what is needed to act on all of them: how many, how many are files, the last id."""
    rows = _rows(start=start, length=length)
    files = [row for row in rows if row.job_name is None]
    providers = _provider_subtitles(files)
    total, file_count, last_id = database.execute(
        _query(func.count(), func.count() - func.count(TableRejectedSyncs.job_name),
               func.max(TableRejectedSyncs.id))).one()
    return {
        'data': [_item(row, providers.get(row.id)) for row in rows],
        'total': total,
        'files': file_count,
        'last_id': last_id or 0,
    }


def _item(row, provider):
    is_job, is_episode = row.job_name is not None, bool(row.sonarrEpisodeId)
    return {
        'id': row.id,
        'type': 'job' if is_job else 'episode' if is_episode else 'movie',
        'series_id': row.sonarrSeriesId,
        'media_id': row.sonarrEpisodeId or row.radarrId,
        'title': row.job_name if is_job else row.title,
        'season': row.season,
        'episode': row.episode,
        'episode_title': row.episode_title,
        'path': None if is_job else _local_paths(row)[1],
        'language': None if is_job else row.language,
        'hi': row.hi,
        'reasons': json.loads(row.reasons),
        'provider': provider.provider if provider else None,
        'timestamp': row.timestamp.astimezone().isoformat(),
    }


def get_rejected_syncs(ids):
    """The rejected files with these ids, with the local paths a new synchronization needs."""
    return [(row, *_local_paths(row)) for row in _files(ids)]


def count_failures(ids):
    """How many of these ids are still listed, and how many of them are files."""
    return {'total': sum(len(_rows(TableRejectedSyncs.id.in_(ids[offset:offset + _QUERY_CHUNK])))
                         for offset in range(0, len(ids), _QUERY_CHUNK)),
            'files': len(_files(ids))}


def dismiss_rejected_syncs(ids):
    """Forget these failures; the subtitles stay as they are."""
    for offset in range(0, len(ids), _QUERY_CHUNK):
        database.execute(delete(TableRejectedSyncs)
                         .where(TableRejectedSyncs.id.in_(ids[offset:offset + _QUERY_CHUNK])))
    event_stream(type='rejected-syncs')


def delete_rejected_subtitles(ids, blacklist=False, job_id=None):
    """Delete these subtitles from disk. With ``blacklist``, also blacklist the ones a provider delivered and search
    their replacement.

    Without blacklisting no search is started: it would find the same file, or the flow would write it again.
    """
    if not job_id:
        jobs_queue.add_job_from_function("Deleting rejected subtitles", is_progress=True, progress_max=len(ids))
        return

    # the indexers import a good part of the application
    from subtitles.tools.delete import delete_and_blacklist_subtitles, delete_subtitles, search_replacement

    search_again = {}  # ordered, without duplicates
    deleted = blacklisted = 0
    for index, rejected_id in enumerate(ids, start=1):
        # read again each time: a retry may have settled or replaced the file since the user chose it
        row = next(iter(_files([rejected_id])), None)
        if row:
            media = ('series', row.sonarrEpisodeId) if row.sonarrEpisodeId else ('movie', row.radarrId)
            fields = {'language': row.language, 'forced': False, 'hi': row.hi, 'media_path': _local_paths(row)[0],
                      'sonarr_series_id': row.sonarrSeriesId, 'sonarr_episode_id': row.sonarrEpisodeId,
                      'radarr_id': row.radarrId}
            if blacklist:
                was_deleted, was_blacklisted = delete_and_blacklist_subtitles(*media, row.path, **fields)
            else:
                was_deleted, was_blacklisted = delete_subtitles(media[0], subtitles_path=row.path, **fields), False
            deleted += was_deleted
            blacklisted += was_blacklisted
            if was_blacklisted:
                search_again[media] = True
        jobs_queue.update_job_progress(job_id=job_id, progress_value=index, progress_max=len(ids))

    for media in search_again:
        search_replacement(*media)
    jobs_queue.update_job_name(job_id=job_id, new_job_name=f"Deleted {deleted} rejected subtitles, "
                                                           f"{blacklisted} blacklisted")
    event_stream(type='rejected-syncs')
