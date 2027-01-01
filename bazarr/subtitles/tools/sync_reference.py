# coding=utf-8
"""References of the synchronization: for each hundredth of a second of a video, whether somebody speaks.

Getting one means reading the whole video, which can be a download of several GB. That single read gets one of each
track, and they are kept in the database: it happens once per video, and again only when the video changes.
"""

import io
import logging
import os
import zipfile

from contextlib import contextmanager
from datetime import datetime
from threading import Lock
from typing import NamedTuple

import numpy as np

from app.database import TableEpisodes, TableMovies, TableSyncReferences, database, delete, insert, select, update
from app.jobs_queue import JobCanceled

# Raise it when the same video would give another reference: the stored ones are then replaced as they are needed
VERSION = 1
SAMPLE_RATE = 100  # ffsubsync's

_locks = {}
_locks_guard = Lock()


class Track(NamedTuple):
    """What was read from a track. An incomplete one comes from a read that failed half way."""
    speech: np.ndarray
    source: str
    complete: bool


class VideoReference:
    """The stored references of an episode or movie, to use the one of ``stream``.

    Without it, the one of the track chosen by the rules of subsync_worker.choose_reference.
    """

    def __init__(self, video_path, stream=None, sonarr_episode_id=None, radarr_id=None):
        self.video_path = video_path
        self.stream = stream
        self.sonarr_episode_id = sonarr_episode_id or None
        self.radarr_id = None if sonarr_episode_id else radarr_id

    def fingerprint(self):
        """What tells a video from another without reading it. Raises OSError when it cannot be found."""
        stat = os.stat(self.video_path)
        if self.sonarr_episode_id:
            statement = select(TableEpisodes.episode_file_id).where(
                TableEpisodes.sonarrEpisodeId == self.sonarr_episode_id)
        else:
            statement = select(TableMovies.movie_file_id).where(TableMovies.radarrId == self.radarr_id)
        row = database.execute(statement).first()
        return {'file_size': stat.st_size, 'file_mtime': int(stat.st_mtime), 'file_id': row[0] if row else None}

    def _is_this(self):
        return (TableSyncReferences.sonarrEpisodeId == self.sonarr_episode_id if self.sonarr_episode_id
                else TableSyncReferences.radarrId == self.radarr_id)

    @staticmethod
    def _is_current(row, fingerprint):
        return row.version == VERSION and row.sample_rate == SAMPLE_RATE and all(
            getattr(row, name) == value for name, value in fingerprint.items())

    def stored_streams(self, fingerprint):
        """The tracks of this video that do not have to be read again.

        None of them until one is chosen: that takes all of them.
        """
        rows = [row for row in database.execute(
            select(TableSyncReferences.stream, TableSyncReferences.chosen, TableSyncReferences.file_size,
                   TableSyncReferences.file_mtime, TableSyncReferences.file_id, TableSyncReferences.sample_rate,
                   TableSyncReferences.version).where(self._is_this())).all() if self._is_current(row, fingerprint)]
        return [row.stream for row in rows] if any(row.chosen for row in rows) else []

    def load(self, fingerprint, newer_than=None):
        """Return the speech of this video, or None when there is none or it belongs to another version of it."""
        row = database.execute(
            select(TableSyncReferences.file_size, TableSyncReferences.file_mtime, TableSyncReferences.file_id,
                   TableSyncReferences.speech, TableSyncReferences.sample_rate, TableSyncReferences.version,
                   TableSyncReferences.created_at, TableSyncReferences.source)
            .where(self._is_this(), TableSyncReferences.stream == self.stream if self.stream
                   else TableSyncReferences.chosen.is_(True))).first()
        if not row:
            return None
        if not self._is_current(row, fingerprint):
            logging.debug(f'BAZARR the video changed, its sync reference has to be read again: {self.video_path}')
            return None
        if newer_than and row.created_at.timestamp() < newer_than:
            return None
        try:
            speech = unpack_speech(row.speech)
        except (ValueError, KeyError, OSError, EOFError, zipfile.BadZipFile):
            logging.warning(f'BAZARR the stored sync reference cannot be read, getting it again: {self.video_path}')
            return None
        logging.debug(f'BAZARR using the stored sync reference ({row.source}): {self.video_path}')
        return speech

    def save(self, fingerprint, tracks, chosen):
        """Store these tracks, {stream: Track}, next to the ones already stored of the same version of the video."""
        rows = database.execute(
            select(TableSyncReferences.id, TableSyncReferences.stream, TableSyncReferences.chosen,
                   TableSyncReferences.file_size, TableSyncReferences.file_mtime, TableSyncReferences.file_id,
                   TableSyncReferences.sample_rate, TableSyncReferences.version).where(self._is_this())).all()
        replaced = [row.id for row in rows if row.stream in tracks or not self._is_current(row, fingerprint)]
        database.execute(delete(TableSyncReferences).where(TableSyncReferences.id.in_(replaced)))
        if chosen is None:
            # only some tracks were read, maybe the chosen one among them
            chosen = next((row.stream for row in rows if row.chosen and self._is_current(row, fingerprint)), None)
        if chosen in tracks:
            database.execute(update(TableSyncReferences).where(self._is_this()).values(chosen=False))
        database.execute(insert(TableSyncReferences).values([{
            'sonarrEpisodeId': self.sonarr_episode_id, 'radarrId': self.radarr_id, 'stream': stream,
            'chosen': stream == chosen, 'source': track.source, 'speech': pack_speech(track.speech),
            'sample_rate': SAMPLE_RATE, 'version': VERSION, 'created_at': datetime.now(), **fingerprint,
        } for stream, track in tracks.items()]))

    @contextmanager
    def reserved(self, cancel_event=None):
        """Let one job at a time read this video: the ones that wait find the reference stored."""
        key = (self.sonarr_episode_id, self.radarr_id)
        with _locks_guard:
            entry = _locks.setdefault(key, [Lock(), 0])
            entry[1] += 1
        try:
            while not entry[0].acquire(timeout=0.5):
                if cancel_event is not None and cancel_event.is_set():
                    raise JobCanceled
            try:
                yield
            finally:
                entry[0].release()
        finally:
            with _locks_guard:
                entry[1] -= 1
                if not entry[1]:
                    _locks.pop(key, None)


def pack_speech(speech):
    """Two values per moment take one bit: about 2 KB for an episode."""
    buffer = io.BytesIO()
    np.savez_compressed(buffer, bits=np.packbits(np.asarray(speech) >= 1.0), length=len(speech))
    return buffer.getvalue()


def unpack_speech(data):
    with np.load(io.BytesIO(data), allow_pickle=False) as stored:
        return np.unpackbits(stored['bits'], count=int(stored['length'])).astype(float)


def get_speech(reference, read_video, cancel_event=None, newer_than=None):
    """Return the speech of the video, stored or read now.

    ``read_video`` gets the tracks that are already stored and returns ({stream: Track} of the others, the chosen one).
    An incomplete track is used but not stored: the next sync reads it again.
    The database is only a shortcut: when it fails, the video is read as if nothing was stored.
    """
    with reference.reserved(cancel_event):
        fingerprint, stored = None, []
        try:
            fingerprint = reference.fingerprint()
            speech = reference.load(fingerprint, newer_than)
            if speech is not None:
                return speech
            if reference.stream and not newer_than:
                stored = reference.stored_streams(fingerprint)
        except Exception:
            logging.exception(f'BAZARR could not look for the sync reference of {reference.video_path}')

        tracks, chosen = read_video(stored)
        used = tracks[reference.stream or chosen]
        if not used.complete:
            logging.warning(f'BAZARR could not read the whole video, its sync reference is not stored: '
                            f'{reference.video_path}')
        complete = {stream: track for stream, track in tracks.items() if track.complete}
        try:
            # a video replaced while it was read has references that match neither of them
            if complete and fingerprint and reference.fingerprint() == fingerprint:
                reference.save(fingerprint, complete, chosen)
        except Exception:
            logging.exception(f'BAZARR could not store the sync references of {reference.video_path}')
        return used.speech
