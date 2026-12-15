# coding=utf-8
"""SubX hands rate limits to Bazarr's provider throttling instead of sleeping inside a search."""
import time as real_time

import pytest
from subliminal.video import Episode
from subliminal_patch.exceptions import APIThrottled
from subliminal_patch.providers import subx


class _Response:
    def __init__(self, status_code, data=None, headers=None):
        self.status_code = status_code
        self._data = data or {}
        self.headers = headers or {}
        self.text = ''

    def json(self):
        return self._data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f'HTTP {self.status_code}')


@pytest.fixture
def provider(monkeypatch):
    sleeps = []
    monkeypatch.setattr(subx.time, 'sleep', lambda seconds: sleeps.append(seconds))
    instance = subx.SubxSubtitlesProvider(api_key='test-key')
    instance.sleeps = sleeps
    return instance


def _serve(provider, *responses):
    calls = []
    queue = list(responses)

    def fake_get(url, params=None, timeout=None):
        calls.append(params)
        return queue.pop(0) if len(queue) > 1 else queue[0]

    provider.session.get = fake_get
    return calls


def _episode():
    return Episode('/tv/Full-Time Magister - S02E04.mp4', 'Full-Time Magister', 2, 4, year=2016)


ITEM = {'id': 7, 'title': 'Full-Time Magister S02E04', 'season': 2, 'episode': 4, 'description': 'HDTV',
        'uploader_name': 'someone'}


def test_rate_limit_raises_api_throttled_at_once_without_sleeping(provider):
    calls = _serve(provider, _Response(429, headers={'Retry-After': '60'}))

    with pytest.raises(APIThrottled):
        provider.run_query('Full-Time Magister S02E04', _episode(), 'episode', season=2, episode=4)

    assert len(calls) == 1
    assert provider.sleeps == []


def test_rate_limit_reaches_the_provider_pool_from_list_subtitles(provider):
    calls = _serve(provider, _Response(429, headers={'Retry-After': '60'}))

    with pytest.raises(APIThrottled):
        provider.list_subtitles(_episode(), {subx.Language('spa')})

    assert len(calls) == 1  # no further title or season queries once SubX is throttled
    assert provider.sleeps == []


def test_low_remaining_quota_waits_at_most_a_couple_of_seconds(provider):
    reset = int(real_time.time()) + 600
    _serve(provider, _Response(200, {'total': 1, 'items': [ITEM]},
                               {'X-RateLimit-Remaining': '1', 'X-RateLimit-Limit': '100',
                                'X-RateLimit-Reset': str(reset)}))

    found = provider.run_query('Full-Time Magister S02E04', _episode(), 'episode', season=2, episode=4)

    assert len(found) == 1
    assert provider.sleeps and max(provider.sleeps) <= 2


def test_successful_search_still_returns_subtitles(provider):
    _serve(provider, _Response(200, {'total': 1, 'items': [ITEM]}))

    found = provider.run_query('Full-Time Magister S02E04', _episode(), 'episode', season=2, episode=4)

    assert len(found) == 1
    assert found[0].id is not None
    assert provider.sleeps == []


def test_server_errors_are_still_retried(provider):
    calls = _serve(provider, _Response(502), _Response(200, {'total': 1, 'items': [ITEM]}))

    found = provider.run_query('Full-Time Magister S02E04', _episode(), 'episode', season=2, episode=4)

    assert len(found) == 1
    assert len(calls) == 2
