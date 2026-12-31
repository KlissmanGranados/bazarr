# coding=utf-8

import sys
from collections import deque
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

from subtitles.tools import pipeline_status


@pytest.fixture(autouse=True)
def _stub_init_module(monkeypatch):
    # Importing the api package imports init, which boots the whole app; stub it like the other API tests do.
    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))


@pytest.fixture(autouse=True)
def _clean_store():
    pipeline_status.clear_stage_outcomes()
    yield
    pipeline_status.clear_stage_outcomes()


def _job(media_key, lane, status='pending'):
    return SimpleNamespace(media_key=media_key, queue_lane=lane, status=status)


@pytest.fixture
def env(monkeypatch):
    state = SimpleNamespace(missing={}, pending=deque(), running=deque(), attempts={}, policy=None)
    fake_queue = SimpleNamespace(
        jobs_pending_queue=state.pending,
        jobs_running_queue=state.running,
        _queue_lock=__import__('threading').RLock(),
    )
    monkeypatch.setattr(pipeline_status, 'jobs_queue', fake_queue)
    monkeypatch.setattr(
        pipeline_status, 'get_missing_languages_map',
        lambda media_type, ids: (state.__dict__.setdefault('seen', []).append(media_type)
                                 or {i: list(state.missing.get(i, [])) for i in ids}),
    )
    monkeypatch.setattr(pipeline_status, 'get_failed_attempt_pairs',
                        lambda media_type, media_id: list(state.attempts.get(media_id, [])))
    monkeypatch.setattr(pipeline_status, 'get_adaptive_search_policy', lambda: state.policy)
    return state


def _policy(now, delay=timedelta(days=3), delta=timedelta(weeks=1)):
    return {
        'delay': delay, 'delta': delta, 'delay_label': '3d', 'delta_label': '1w', 'now': now,
        'initial_search_cutoff': now.timestamp() - delay.total_seconds(),
        'latest_search_cutoff': now.timestamp() - delta.total_seconds(),
    }


def test_resolved_when_nothing_missing(env):
    status = pipeline_status.get_flow_status('episode', [1])[1]

    assert status['state'] == 'resolved'
    assert status['missing'] == []
    assert status['lane'] is None and status['position'] is None and status['next_attempt_at'] is None
    assert status['last'] is None


def test_episode_uses_series_media_type_for_missing_state(env):
    pipeline_status.get_flow_status('episode', [1])
    pipeline_status.get_flow_status('movie', [1])

    assert env.seen == ['series', 'movie']


def test_queued_reports_lane_and_position_within_lane(env):
    env.missing = {1: ['es'], 2: ['es'], 3: ['es']}
    env.pending.extend([
        _job(('episode', 9), 'whisper'),
        _job(('episode', 1), 'search'),
        _job(('episode', 2), 'search'),
        _job(('episode', 3), 'whisper'),
    ])

    result = pipeline_status.get_flow_status('episode', [1, 2, 3])

    assert (result[1]['state'], result[1]['lane'], result[1]['position']) == ('queued', 'search', 1)
    assert (result[2]['state'], result[2]['lane'], result[2]['position']) == ('queued', 'search', 2)
    assert (result[3]['state'], result[3]['lane'], result[3]['position']) == ('queued', 'whisper', 2)


def test_a_request_shows_before_the_upgrade_of_its_media_and_is_counted_ahead_of_upgrades(env):
    env.missing = {1: ['fr'], 2: ['fr']}
    env.pending.extend([
        _job(('episode', 8, 'upgrade'), 'search'),
        _job(('episode', 1, 'upgrade'), 'search'),
        _job(('episode', 1), 'whisper'),
        _job(('episode', 2), 'search'),
        _job(('episode', 3, 'upgrade'), 'search'),
    ])

    result = pipeline_status.get_flow_status('episode', [1, 2, 3])

    assert (result[1]['state'], result[1]['lane'], result[1]['position']) == ('queued', 'whisper', 1)
    assert (result[2]['state'], result[2]['lane'], result[2]['position']) == ('queued', 'search', 1)
    assert (result[3]['state'], result[3]['lane'], result[3]['position']) == ('queued', 'search', 4)


def test_running_job_wins_over_pending(env):
    env.missing = {1: ['es']}
    env.running.append(_job(('movie', 1), 'translate', 'running'))

    result = pipeline_status.get_flow_status('movie', [1])[1]

    assert (result['state'], result['lane'], result['position']) == ('running', 'translate', None)
    assert result['missing'] == ['es']


def test_queue_jobs_of_other_media_type_are_ignored(env):
    env.missing = {1: ['es']}
    env.pending.append(_job(('movie', 1), 'search'))

    assert pipeline_status.get_flow_status('episode', [1])[1]['state'] == 'idle'


def test_backoff_reports_next_attempt_when_not_due(env):
    now = datetime.now()
    env.policy = _policy(now)
    env.missing = {1: ['es']}
    initial = (now - timedelta(days=10)).timestamp()
    latest = (now - timedelta(days=2)).timestamp()
    env.attempts = {1: [['es', initial], ['es', latest]]}

    result = pipeline_status.get_flow_status('episode', [1])[1]

    assert result['state'] == 'backoff'
    expected = datetime.fromtimestamp(latest + timedelta(weeks=1).total_seconds()).isoformat()
    assert result['next_attempt_at'] == expected


def test_idle_when_attempt_is_due(env):
    now = datetime.now()
    env.policy = _policy(now)
    env.missing = {1: ['es']}
    env.attempts = {1: [['es', (now - timedelta(days=20)).timestamp()],
                        ['es', (now - timedelta(days=9)).timestamp()]]}

    result = pipeline_status.get_flow_status('episode', [1])[1]

    assert result['state'] == 'idle'
    assert result['next_attempt_at'] is None


def test_idle_without_failed_attempts(env):
    env.policy = _policy(datetime.now())
    env.missing = {1: ['es']}

    assert pipeline_status.get_flow_status('episode', [1])[1]['state'] == 'idle'


def test_queued_wins_over_backoff(env):
    now = datetime.now()
    env.policy = _policy(now)
    env.missing = {1: ['es']}
    env.attempts = {1: [['es', (now - timedelta(days=10)).timestamp()], ['es', (now - timedelta(days=1)).timestamp()]]}
    env.pending.append(_job(('episode', 1), 'search'))

    result = pipeline_status.get_flow_status('episode', [1])[1]

    assert result['state'] == 'queued'
    assert result['next_attempt_at'] is None


def test_last_outcome_and_reasons(env):
    env.missing = {1: ['es']}
    env.pending.append(_job(('episode', 1), 'whisper'))
    pipeline_status.record_stage_outcome('episode', 1, 'search', {'status': 'queued_whisper', 'next_stage': 'whisper'})

    result = pipeline_status.get_flow_status('episode', [1])[1]

    assert result['last']['stage'] == 'search'
    assert result['last']['status'] == 'queued_whisper'
    assert isinstance(result['last']['at'], str)
    assert result['reasons'] == ['No subtitle online or on disk; waiting to generate it from audio']


def test_last_outcome_keeps_only_latest_per_media(env):
    pipeline_status.record_stage_outcome('movie', 4, 'search', {'status': 'queued_whisper'})
    pipeline_status.record_stage_outcome('movie', 4, 'whisper', {'status': 'whisper_empty'})
    env.missing = {4: ['en']}

    result = pipeline_status.get_flow_status('movie', [4])[4]

    assert (result['last']['stage'], result['last']['status']) == ('whisper', 'whisper_empty')
    assert result['reasons'] == ['No subtitle could be generated from audio']


def test_unknown_status_still_gets_a_readable_reason(env):
    pipeline_status.record_stage_outcome('movie', 4, 'search', {'status': 'something_new'})
    env.missing = {4: ['en']}

    assert pipeline_status.get_flow_status('movie', [4])[4]['reasons'] == ['Last Search online step: something new']


def test_record_ignores_results_without_status(env):
    pipeline_status.record_stage_outcome('movie', 4, 'search', {})
    pipeline_status.record_stage_outcome('movie', 4, 'search', None)

    assert pipeline_status.get_flow_status('movie', [4])[4]['last'] is None


def test_api_endpoint_returns_flow_status(api_client, api_key, env):
    env.missing = {1: ['es'], 2: []}
    env.pending.append(_job(('episode', 1), 'search'))

    response = api_client.get('/api/subtitles/flow-status?type=episode&id[]=1&id[]=2',
                              headers={'X-API-KEY': api_key})

    assert response.status_code == 200
    data = {item['id']: item for item in response.json['data']}
    assert set(data[1]) == {'id', 'state', 'lane', 'step', 'position', 'next_attempt_at', 'missing', 'last', 'reasons'}
    assert (data[1]['state'], data[1]['lane'], data[1]['position']) == ('queued', 'search', 1)
    assert data[2]['state'] == 'resolved'


def test_api_endpoint_requires_auth_and_valid_type(api_client, api_key, env):
    assert api_client.get('/api/subtitles/flow-status?type=episode&id[]=1').status_code == 401
    bad = api_client.get('/api/subtitles/flow-status?type=series&id[]=1', headers={'X-API-KEY': api_key})
    assert bad.status_code == 400
