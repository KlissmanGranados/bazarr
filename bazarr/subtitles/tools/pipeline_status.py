# coding=utf-8
"""In-memory view of where each media item is in the subtitle flow.

A stage is identified by its flow step id. Last stage outcomes are kept in memory only (lost on restart, like the jobs queue). Everything else is derived on
demand from the missing-subtitles state, the adaptive search policy and the live jobs queue.
"""

import threading
from datetime import datetime

from app.jobs_queue import has_own_slot, is_extraction, jobs_queue
from subtitles.tools.flow_config import STEP_LABELS
from subtitles.adaptive_searching import get_adaptive_search_policy, get_active_search_languages, get_attempt_windows
from subtitles.wanted_state import get_failed_attempt_pairs, get_missing_languages_map

# Queue and wanted-state tables name episodes 'series'; the pipeline and its jobs name them 'episode'.
_WANTED_STATE_MEDIA_TYPE = {'episode': 'series', 'movie': 'movie'}

_STATUS_REASONS = {
    'resolved': 'Subtitle found online or on disk',
    'queued_translate': 'Source subtitle found; waiting for translation',
    'queued_whisper': 'No subtitle online or on disk; waiting to generate it from audio',
    'queued_search': 'Waiting to search for the subtitle',
    'no_result': 'No step of the subtitle flow could produce the subtitle',
    'no_source': 'No subtitle online or on disk, and generating from audio is not available',
    'no_targets': 'No missing languages to look for',
    'missing_video': 'Video file not found',
    'already_resolved': 'Subtitle already available',
    'whisper_empty': 'No subtitle could be generated from audio',
    'resolved_by_whisper': 'Subtitle generated from audio',
    'completed': 'Translation completed',
    'missing_source': 'No source subtitle available to translate',
}

_store = {}
_store_lock = threading.Lock()


def record_stage_outcome(media_type: str, media_id: int, stage: str, result: dict) -> None:
    """Remember the latest pipeline stage outcome for a media item (only the most recent one is kept)."""
    if not isinstance(result, dict) or not result.get('status'):
        return
    entry = {'stage': stage, 'status': str(result['status']), 'at': datetime.now().isoformat()}
    with _store_lock:
        _store[(media_type, int(media_id))] = entry


def clear_stage_outcomes() -> None:
    with _store_lock:
        _store.clear()


def _last_outcome(media_type, media_id):
    with _store_lock:
        entry = _store.get((media_type, int(media_id)))
        return dict(entry) if entry else None


def _reason_for(last):
    reason = _STATUS_REASONS.get(last['status'])
    if reason:
        return reason
    step = STEP_LABELS.get(last['stage'], last['stage'])
    return f"Last {step} step: {last['status'].replace('_', ' ')}"


def _queue_snapshot(media_type):
    """Return {media_id: (state, lane, position, step)} for the given media type from the live jobs queue.

    The queue picks an upgrade after the other jobs of its lane and of its media, so positions are counted in that
    order and a media with both a request and an upgrade waiting shows the request.
    """
    snapshot = {}
    with jobs_queue._queue_lock:
        # extracting the subtitles of an import is not a step of the flow
        running, pending = ([job for job in jobs if not is_extraction(job.media_key)]
                            for jobs in (jobs_queue.jobs_running_queue, jobs_queue.jobs_pending_queue))

    for job in running:
        key = job.media_key
        if key and key[0] == media_type:
            snapshot[int(key[1])] = ('running', job.queue_lane, None, getattr(job, 'flow_step', None))

    lane_counts = {}
    for job in sorted(pending, key=lambda job: has_own_slot(job.media_key)):
        lane = job.queue_lane
        lane_counts[lane] = lane_counts.get(lane, 0) + 1
        key = job.media_key
        if key and key[0] == media_type and int(key[1]) not in snapshot:
            snapshot[int(key[1])] = ('queued', lane, lane_counts[lane], getattr(job, 'flow_step', None))
    return snapshot


def _next_attempt_at(wanted_type, media_id, missing, policy):
    """Earliest time at which every missing language is due again, or None when a search is already due."""
    if policy is None or not missing:
        return None
    attempts = get_failed_attempt_pairs(wanted_type, media_id)
    if not attempts:
        return None
    if get_active_search_languages(missing, attempts, adaptive_search_policy=policy):
        return None
    windows = get_attempt_windows(attempts)
    due_times = []
    for language in missing:
        window = windows.get(language.split(':')[0])
        if window is not None:
            due_times.append(window[1] + policy['delta'].total_seconds())
    if not due_times:
        return None
    return datetime.fromtimestamp(min(due_times)).isoformat()


def get_flow_status(media_type: str, media_ids) -> dict:
    """Describe the current subtitle-flow state of each media item.

    media_type is 'episode' or 'movie'. Returns {media_id: status dict}.
    """
    media_ids = [int(media_id) for media_id in dict.fromkeys(media_ids)]
    wanted_type = _WANTED_STATE_MEDIA_TYPE[media_type]
    missing_map = get_missing_languages_map(wanted_type, media_ids)
    queue = _queue_snapshot(media_type)
    policy = get_adaptive_search_policy()

    result = {}
    for media_id in media_ids:
        missing = list(missing_map.get(media_id, []))
        last = _last_outcome(media_type, media_id)
        queue_state, lane, position, step = queue.get(media_id, (None, None, None, None))
        next_attempt_at = None

        if queue_state is not None:
            state = queue_state
        elif not missing:
            state = 'resolved'
        else:
            next_attempt_at = _next_attempt_at(wanted_type, media_id, missing, policy)
            state = 'backoff' if next_attempt_at else 'idle'

        result[media_id] = {
            'id': media_id,
            'state': state,
            'lane': lane,
            'step': step,
            'position': position,
            'next_attempt_at': next_attempt_at,
            'missing': missing,
            'last': {'stage': last['stage'], 'status': last['status'], 'at': last['at']} if last else None,
            'reasons': [_reason_for(last)] if last else [],
        }
    return result
