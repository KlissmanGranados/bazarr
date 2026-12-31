# coding=utf-8
"""PATCH /api/episodes runs the subtitle flow for one episode."""

import pytest

import subtitles.wanted_state as wanted_state
from subtitles.tools import pipeline


@pytest.fixture
def flow(monkeypatch):
    missing = {7: ['es', 'fr:forced'], 8: ['es']}
    enqueued = []
    monkeypatch.setattr(wanted_state, 'get_missing_languages',
                        lambda media_type, media_id: missing.get(media_id, []))
    monkeypatch.setattr(pipeline, 'enqueue_subtitle_pipeline', lambda **kwargs: enqueued.append(kwargs) or True)
    return enqueued


def _search(api_client, headers, **data):
    return api_client.patch('/api/episodes', data={'action': 'search-missing', **data}, headers=headers)


def test_runs_the_flow_for_that_episode_only(api_client, api_key, flow):
    response = _search(api_client, {'X-API-KEY': api_key}, episodeid=7)

    assert response.status_code == 204
    assert flow == [{'media_type': 'episode', 'media_id': 7, 'target_languages': ['es', 'fr:forced'],
                     'trigger': 'search'}]


def test_does_nothing_when_nothing_is_missing(api_client, api_key, flow):
    response = _search(api_client, {'X-API-KEY': api_key}, episodeid=9)

    assert response.status_code == 204
    assert flow == []


def test_requires_authentication(api_client, flow):
    assert _search(api_client, {}, episodeid=7).status_code == 401
    assert flow == []


@pytest.mark.parametrize('data', [{'episodeid': 7, 'action': 'nope'}, {'action': 'search-missing'}])
def test_rejects_an_unknown_action_or_a_missing_episode(api_client, api_key, flow, data):
    response = api_client.patch('/api/episodes', data=data, headers={'X-API-KEY': api_key})

    assert response.status_code == 400
    assert flow == []
