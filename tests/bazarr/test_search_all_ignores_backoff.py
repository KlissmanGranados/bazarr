# coding=utf-8
"""The Wanted page "Search All" button searches every wanted item now; the scheduled search keeps the backoff."""
import sys
import threading
from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles import adaptive_searching
from subtitles.wanted import movies as wanted_movies
from subtitles.wanted import series as wanted_series


@pytest.fixture(autouse=True)
def _stub_init_module(monkeypatch):
    # Importing the api package imports init, which boots the whole app.
    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))


@pytest.fixture
def adaptive_on(monkeypatch):
    monkeypatch.setitem(settings.general, 'adaptive_searching', True)
    monkeypatch.setitem(settings.general, 'adaptive_searching_delay', '3w')
    monkeypatch.setitem(settings.general, 'adaptive_searching_delta', '1w')


def test_ignoring_adaptive_searching_disables_the_policy_only_inside_the_block(adaptive_on):
    assert adaptive_searching.get_adaptive_search_policy() is not None

    with adaptive_searching.ignore_adaptive_searching():
        assert adaptive_searching.get_adaptive_search_policy() is None

    assert adaptive_searching.get_adaptive_search_policy() is not None


def test_ignoring_adaptive_searching_does_not_leak_to_other_threads(adaptive_on):
    seen = []
    with adaptive_searching.ignore_adaptive_searching():
        worker = threading.Thread(target=lambda: seen.append(adaptive_searching.get_adaptive_search_policy()))
        worker.start()
        worker.join()

    assert seen[0] is not None  # the scheduled search running elsewhere keeps its backoff


@pytest.mark.parametrize('module, run_name, entry_name', [
    (wanted_series, '_run_wanted_search_missing_subtitles_series', 'wanted_search_missing_subtitles_series'),
    (wanted_movies, '_run_wanted_search_missing_subtitles_movies', 'wanted_search_missing_subtitles_movies'),
])
@pytest.mark.parametrize('force, policy_is_none', [(True, True), (False, False)])
def test_forced_wanted_search_runs_without_the_backoff(monkeypatch, adaptive_on, module, run_name, entry_name, force,
                                                        policy_is_none):
    seen = []
    monkeypatch.setattr(module, run_name,
                        lambda job_id, pending: seen.append(adaptive_searching.get_adaptive_search_policy()))

    getattr(module, entry_name)(job_id='job', force=force)

    assert (seen[0] is None) is policy_is_none
    assert adaptive_searching.get_adaptive_search_policy() is not None


@pytest.mark.parametrize('module, entry_name', [
    (wanted_series, 'wanted_search_missing_subtitles_series'),
    (wanted_movies, 'wanted_search_missing_subtitles_movies'),
])
def test_queued_wanted_search_keeps_the_force_flag(monkeypatch, module, entry_name):
    queued = []
    monkeypatch.setattr(module.jobs_queue, 'feed_jobs_pending_queue', lambda **kwargs: queued.append(kwargs) or 7)

    getattr(module, entry_name)(force=True)

    assert queued[0]['func'] == entry_name
    assert queued[0]['kwargs']['force'] is True


@pytest.mark.parametrize('path, data, target', [
    ('/api/series', {'seriesid': 1, 'action': 'search-wanted'}, 'api.series.series.wanted_search_missing_subtitles_series'),
    ('/api/movies', {'radarrid': 1, 'action': 'search-wanted'}, 'api.movies.movies.wanted_search_missing_subtitles_movies'),
])
def test_search_all_button_forces_the_wanted_search(api_client, api_key, monkeypatch, path, data, target):
    import importlib
    module_name, func_name = target.rsplit('.', 1)
    module = importlib.import_module(module_name)
    calls = []
    monkeypatch.setattr(module, func_name, lambda **kwargs: calls.append(kwargs))

    response = api_client.patch(path, data=data, headers={'X-API-KEY': api_key})

    assert response.status_code == 204
    assert calls == [{'force': True}]
