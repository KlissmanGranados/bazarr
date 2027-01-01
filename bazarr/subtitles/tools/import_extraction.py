# coding=utf-8
"""Save every text subtitle embedded in a newly imported video as a file next to it.

The files are named <video>.Track<stream index>[.<language>[.forced|.hi]].<extension>. The marker tells them from any
other subtitle, so they can be replaced with the video without ever touching a file this module did not write.
"""

import logging
import os
import re
import shutil
import tempfile

from app.config import settings
from app.events import publish
from app.jobs_queue import EXTRACTION_ROLE, jobs_queue
from utilities.path_mappings import path_mappings
from utilities.post_processing import set_chmod

logger = logging.getLogger(__name__)

# What was last extracted of each video, so a file with several episodes, or reported twice, is read once
_extracted = {}


def _own_files(video_path, moved_to=None):
    """The files this module wrote for the video, as (path, what follows the name of the video).

    With ``moved_to``, the video that took its place, they may have moved to the folders of that one.
    """
    from subtitles.tools.translate.auto_translate import TRACK_MARKER, _candidate_subtitle_dirs

    own = re.compile(rf'{re.escape(os.path.splitext(os.path.basename(video_path))[0])}'
                     rf'(\.{TRACK_MARKER}\d+(?:\.[^.]+)*\.(?:srt|ass|ssa|vtt))')
    # asking for the folders of a video creates its subfolder, so not when its own is gone
    folders = _candidate_subtitle_dirs(video_path) if os.path.isdir(os.path.dirname(video_path)) else []
    folders += [folder for folder in (_candidate_subtitle_dirs(moved_to) if moved_to else []) if folder not in folders]
    found = []
    for folder in folders:
        try:
            names = sorted(os.listdir(folder))
        except OSError:
            continue
        found += [(os.path.join(folder, name), match[1]) for name in names if (match := own.fullmatch(name))]
    return found


def _remove_own_files(video_path, moved_to=None):
    for path, _ in _own_files(video_path, moved_to):
        os.remove(path)


def _destination(video_path, track):
    from subliminal_patch.core import get_subtitle_path
    from subtitles.tools.translate.auto_translate import COMMENTARY_MARKER, TRACK_MARKER
    from subtitles.tools.translate.core.translator_utils import convert_language_codes
    from subzero.language import Language
    from utilities.helper import get_target_folder

    base = f'{os.path.splitext(video_path)[0]}.{TRACK_MARKER}{track.stream_index:02d}'
    if track.commentary:
        base += f'.{COMMENTARY_MARKER}'
    if track.language_code2:
        language, _ = convert_language_codes(track.language_code2, forced=track.forced, hi=track.hi)
        # get_subtitle_path removes an extension
        path = get_subtitle_path(f'{base}.mkv',
                                 language=language if isinstance(language, Language) else language.subzero_language(),
                                 extension=f'.{track.extension}', forced_tag=track.forced,
                                 hi_tag=track.hi and not track.forced,
                                 m49_language_tag=settings.general.use_m49_language_tag)
    else:
        path = f'{base}.{track.extension}'
    folder = get_target_folder(video_path)
    return os.path.join(folder, os.path.basename(path)) if folder else path


def _fingerprint(video_path):
    stat = os.stat(video_path)
    return stat.st_size, stat.st_mtime_ns


def video_changed(media_type, media_id, *, old_file_id, new_file_id, old_path, new_path):
    """React to a video Sonarr or Radarr imported or renamed, before its subtitles are indexed.

    A rename takes its extracted files along, which needs no read. Paths are those of Sonarr or Radarr.
    """
    local = path_mappings.path_replace_movie if media_type == 'movie' else path_mappings.path_replace
    try:
        new_video = local(new_path)
        old_video = local(old_path) if old_path and old_path != new_path else None
        if old_file_id is not None and old_file_id == new_file_id:
            if old_video:
                _rename_own_files(old_video, new_video)
            return
        enqueue(media_type, media_id, new_video, new_file_id, old_video)
    except Exception:
        # the import has to go on
        logger.exception('BAZARR unable to prepare the extraction of the subtitles of %s', new_path)


def _rename_own_files(old_video, new_video):
    if os.path.exists(old_video):
        return
    from utilities.helper import get_target_folder

    folder = get_target_folder(new_video) or os.path.dirname(new_video)
    for path, suffix in _own_files(old_video, new_video):
        destination = os.path.join(folder, os.path.splitext(os.path.basename(new_video))[0] + suffix)
        if not os.path.exists(destination):
            shutil.move(path, destination)


def enqueue(media_type, media_id, video_path, file_id, replaced_video=None):
    """Queue the extraction, which runs before any other work on this media.

    One that is waiting will read the current video, but one that is running may be reading the previous one.
    """
    from subtitles.tools.pipeline import _is_excluded, _load_media_context, _media_display_label

    if not settings.flow.extract_on_import or _is_excluded(media_type, media_id):
        return False
    metadata, _, _ = _load_media_context(media_type, int(media_id))
    label = _media_display_label(media_type, int(media_id), metadata=metadata, video_path=video_path)
    media_key = (media_type, int(media_id), EXTRACTION_ROLE)
    running = next((job.job_id for job in list(jobs_queue.jobs_running_queue) if job.media_key == media_key
                    and job.kwargs.get('file_id') != file_id), None)
    return bool(jobs_queue.feed_jobs_pending_queue(
        job_name=f'Extracting embedded subtitles for {label}',
        module='subtitles.tools.import_extraction',
        func='extract_imported_subtitles',
        kwargs={'media_type': media_type, 'media_id': int(media_id), 'file_id': file_id,
                'replaced_video': replaced_video},
        is_progress=True,
        is_cancellable=True,
        queue_lane='extract',
        media_key=media_key,
        allow_handoff_from_job_id=running,
    ))


def extract_imported_subtitles(media_type, media_id, file_id=None, replaced_video=None, job_id=None):
    """Job: extract every text subtitle of the video in a single read and index the files. Returns their paths.

    ``file_id``, of Sonarr or Radarr, only tells the import of a video from the import of the one that replaces it.
    """
    from subtitles.tools.pipeline import _load_media_context
    from subtitles.tools.translate.auto_translate import extract_embedded_tracks, probe_embedded_subtitles

    _, video_path, _ = _load_media_context(media_type, int(media_id))
    if not video_path or not os.path.isfile(video_path):
        raise OSError(f'Video file not found: {video_path}')

    fingerprint = _fingerprint(video_path)
    own = [path for path, _ in _own_files(video_path)]
    if own and _extracted.get(video_path) == fingerprint:
        _index(media_type, media_id)
        return own

    # those left belong to the previous video, whatever happens next
    _remove_own_files(video_path)
    written = []
    tracks = probe_embedded_subtitles(video_path, every_text_track=True)
    if tracks:
        jobs_queue.update_job_progress(job_id=job_id, progress_value=0,
                                       progress_message=f'Reading the video to extract {len(tracks)} subtitles')
        with tempfile.TemporaryDirectory(prefix='bazarr_import_extract_') as folder:
            files = extract_embedded_tracks(video_path, tracks, folder,
                                            check_cancel=lambda: jobs_queue.raise_if_cancel_requested(job_id))
            for track, extracted in files:
                destination = _destination(video_path, track)
                os.makedirs(os.path.dirname(destination), exist_ok=True)
                shutil.copyfile(extracted, destination)
                set_chmod(destination)
                written.append(destination)
        _extracted[video_path] = fingerprint

    if replaced_video and replaced_video != video_path and not os.path.exists(replaced_video):
        _remove_own_files(replaced_video, video_path)

    _index(media_type, media_id)
    if written:
        publish('subtitle.extracted', media_type, media_id, video_path=video_path, subtitle_path=written[0],
                message=f'{len(written)} embedded subtitles extracted.')
    return written


def _index(media_type, media_id):
    from app.event_handler import event_stream
    from subtitles.indexer.movies import store_subtitles_movie
    from subtitles.indexer.series import store_subtitles

    if media_type == 'movie':
        store_subtitles_movie(media_id)
    else:
        store_subtitles(media_id)
    event_stream(type=media_type, payload=int(media_id))
