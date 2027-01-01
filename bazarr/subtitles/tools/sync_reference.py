# coding=utf-8
"""References of the synchronization: for each hundredth of a second of a video, whether somebody speaks.

Getting one means reading the whole video, which can be a download of several GB. It is kept in the database, so it
happens once per video and track, and again only when the video changes.
"""

import io
import logging
import os
import zipfile

from contextlib import contextmanager
from datetime import datetime
from threading import Lock

import numpy as np

from app.database import TableEpisodes, TableMovies, TableSyncReferences, database, delete, insert, select
from app.jobs_queue import JobCanceled

# Raise it when the same video would give another reference: the stored ones are then replaced as they are needed
VERSION = 1
SAMPLE_RATE = 100  # ffsubsync's
# The track is chosen by the rules of subsync_worker.choose_reference
AUTO = 'auto'

_locks = {}
_locks_guard = Lock()


class VideoReference:
    """The stored reference of one track of an episode or movie."""

    def __init__(self, video_path, stream=None, sonarr_episode_id=None, radarr_id=None):
        self.video_path = video_path
        self.stream = stream or AUTO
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
        media = (TableSyncReferences.sonarrEpisodeId == self.sonarr_episode_id if self.sonarr_episode_id
                 else TableSyncReferences.radarrId == self.radarr_id)
        return media, TableSyncReferences.stream == self.stream

    def load(self, fingerprint, newer_than=None):
        """Return the speech of this video, or None when there is none or it belongs to another version of it."""
        row = database.execute(
            select(TableSyncReferences.file_size, TableSyncReferences.file_mtime, TableSyncReferences.file_id,
                   TableSyncReferences.speech, TableSyncReferences.sample_rate, TableSyncReferences.version,
                   TableSyncReferences.created_at, TableSyncReferences.source)
            .where(*self._is_this())).first()
        if not row or row.version != VERSION or row.sample_rate != SAMPLE_RATE:
            return None
        if any(getattr(row, name) != value for name, value in fingerprint.items()):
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

    def save(self, fingerprint, speech, source):
        database.execute(delete(TableSyncReferences).where(*self._is_this()))
        database.execute(insert(TableSyncReferences).values(
            sonarrEpisodeId=self.sonarr_episode_id, radarrId=self.radarr_id, stream=self.stream, source=source,
            speech=pack_speech(speech), sample_rate=SAMPLE_RATE, version=VERSION, created_at=datetime.now(),
            **fingerprint))

    @contextmanager
    def reserved(self, cancel_event=None):
        """Let one job at a time read this video: the ones that wait find the reference stored."""
        key = (self.sonarr_episode_id, self.radarr_id, self.stream)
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
    """Return the speech of the video, stored or read now with ``read_video``, which returns (speech, source, complete).

    An incomplete one, from a read that failed half way, is used but not stored: the next sync reads again.
    The database is only a shortcut: when it fails, the video is read as if nothing was stored.
    """
    with reference.reserved(cancel_event):
        fingerprint = speech = None
        try:
            fingerprint = reference.fingerprint()
            speech = reference.load(fingerprint, newer_than)
        except Exception:
            logging.exception(f'BAZARR could not look for the sync reference of {reference.video_path}')
        if speech is not None:
            return speech

        speech, source, complete = read_video()
        if not complete:
            logging.warning(f'BAZARR could not read the whole video, its sync reference is not stored: '
                            f'{reference.video_path}')
            return speech
        try:
            # a video replaced while it was read has a reference that matches neither of them
            if fingerprint and reference.fingerprint() == fingerprint:
                reference.save(fingerprint, speech, source)
        except Exception:
            logging.exception(f'BAZARR could not store the sync reference of {reference.video_path}')
        return speech
