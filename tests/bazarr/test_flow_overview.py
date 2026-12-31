# coding=utf-8
"""Per-series counts of missing subtitles by flow state."""

import pytest

from app.database import TableEpisodes, TableMissingSubtitles, TableShows
from subtitles.tools import flow_overview


@pytest.fixture
def db(memory_session, monkeypatch):
    monkeypatch.setattr(flow_overview, 'database', memory_session)
    for series_id in (1, 2, 3):
        memory_session.add(TableShows(path=f'/tv/{series_id}', sonarrSeriesId=series_id, title=f'Show {series_id}',
                                      tags='[]', monitored='True', seriesType='Standard'))
    memory_session.commit()
    for episode_id, series_id in ((10, 1), (11, 1), (12, 1), (13, 1), (14, 1), (15, 1), (20, 2), (30, 3)):
        memory_session.add(TableEpisodes(sonarrEpisodeId=episode_id, sonarrSeriesId=series_id,
                                         path=f'/tv/{episode_id}.mkv', season=1, episode=episode_id,
                                         title='Episode', monitored='True'))
    memory_session.commit()
    for episode_id, language in ((10, 'es'), (10, 'fr'), (11, 'es'), (12, 'es'), (13, 'es'), (14, 'es'),
                                 (15, 'es'), (20, 'es')):
        memory_session.add(TableMissingSubtitles(media_type='series', media_id=episode_id, language=language))
    memory_session.commit()
    return memory_session


def _status(state, missing, step=None, lane=None, last=None):
    return {'state': state, 'step': step, 'lane': lane, 'missing': ['es'] * missing,
            'last': {'status': last} if last else None}


@pytest.fixture
def statuses(monkeypatch):
    values = {
        10: _status('running', 2, step='search', lane='search'),
        11: _status('running', 1, lane='whisper'),
        12: _status('queued', 1, step='translate', lane='translate'),
        13: _status('backoff', 1, last='no_result'),
        14: _status('idle', 1, last='whisper_empty'),
        15: _status('idle', 1),
        20: _status('queued', 1, lane='search'),
    }
    calls = []

    def fake(media_type, ids):
        calls.append((media_type, sorted(ids)))
        return {media_id: values[media_id] for media_id in ids}

    monkeypatch.setattr(flow_overview, 'get_flow_status', fake)
    return calls


def _counts(series_id, **counts):
    return {'series_id': series_id, 'missing': 0, 'running': [], 'queued': 0, 'backoff': 0, 'no_result': 0,
            'idle': 0, **counts}


def test_counts_episodes_per_state_for_several_series_at_once(db, statuses):
    overview = flow_overview.get_series_flow_overview([1, 2, 3])

    assert overview == [
        _counts(1, missing=6, running=[{'step': 'search', 'count': 1}, {'step': 'audio', 'count': 1}], queued=1,
                backoff=1, no_result=1, idle=1),
        _counts(2, missing=1, queued=1),
        _counts(3),
    ]
    assert statuses == [('episode', [10, 11, 12, 13, 14, 15, 20])]


def test_an_episode_missing_several_languages_counts_once(db, monkeypatch):
    monkeypatch.setattr(flow_overview, 'get_flow_status',
                        lambda media_type, ids: {media_id: _status('idle', 3) for media_id in ids})

    assert flow_overview.get_series_flow_overview([1]) == [_counts(1, missing=6, idle=6)]


def test_excluded_episodes_are_not_counted(db, statuses, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings.sonarr, 'only_monitored', True)
    db.query(TableEpisodes).filter(TableEpisodes.sonarrEpisodeId == 20).update({'monitored': 'False'})
    db.commit()

    assert flow_overview.get_series_flow_overview([2]) == [_counts(2)]


def test_route_returns_the_counts(api_client, api_key, db, statuses):
    response = api_client.get('/api/subtitles/flow-status/series', query_string={'seriesid[]': [2, 3]},
                              headers={'X-API-KEY': api_key})

    assert response.status_code == 200
    assert response.json == {'data': [_counts(2, missing=1, queued=1), _counts(3)]}


def test_route_requires_authentication(api_client):
    assert api_client.get('/api/subtitles/flow-status/series', query_string={'seriesid[]': 1}).status_code == 401
