# coding=utf-8

import importlib
from types import SimpleNamespace

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect, text

import app.database as app_database
from app.config import settings
from app.database import TableEpisodes, TableShows
from subtitles.tools import pipeline

SONARR_AUDIO = "['Japanese']"


@pytest.fixture(autouse=True)
def _translate_on(monkeypatch):
    # without the Translate step, audio only serves a target in its own language
    monkeypatch.setitem(settings.flow, 'translate_enabled', True)


@pytest.fixture
def db(memory_session, monkeypatch):
    """One show (id 1) with one episode (id 10); Sonarr says Japanese, no overrides."""
    monkeypatch.setattr(app_database, 'database', memory_session)
    for profile_id in (3, 4):
        memory_session.add(app_database.TableLanguagesProfiles(profileId=profile_id, name=f'P{profile_id}',
                                                               items='[]'))
    memory_session.commit()
    memory_session.add(TableShows(sonarrSeriesId=1, path='/tv/show', title='Show', sortTitle='Show',
                                  audio_language=SONARR_AUDIO))
    memory_session.commit()
    memory_session.add(TableEpisodes(sonarrEpisodeId=10, sonarrSeriesId=1, path='/tv/show/ep.mkv', season=1,
                                     episode=1, title='Pilot', audio_language=SONARR_AUDIO))
    memory_session.commit()
    return memory_session


def _set_overrides(session, series=None, episode=None):
    session.execute(app_database.update(TableShows).values(audio_language_override=series))
    session.execute(app_database.update(TableEpisodes).values(audio_language_override=episode))
    session.commit()


@pytest.fixture
def base_context(monkeypatch):
    metadata = SimpleNamespace(audio_language=SONARR_AUDIO, sonarrSeriesId=1)
    monkeypatch.setattr(pipeline, '_load_base_media_context', lambda _t, _id: (metadata, '/tv/show/ep.mkv', 'Show'))


class _Stop(Exception):
    pass


@pytest.fixture
def whisper_hint(db, base_context, monkeypatch, tmp_path):
    """Run the Whisper stage and return the language hint sent to the transcription service."""
    video = tmp_path / 'ep.mkv'
    video.write_bytes(b'')
    monkeypatch.setattr(pipeline, '_load_base_media_context', lambda _t, _id: (
        SimpleNamespace(audio_language=SONARR_AUDIO, sonarrSeriesId=1), str(video), 'Show'))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda *_a: [])
    seen = {}

    def fake_transcribe(**kwargs):
        seen.update(kwargs)
        raise _Stop

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fake_transcribe)

    def run():
        seen.clear()
        with pytest.raises(_Stop):
            pipeline.run_pipeline_whisper_stage('episode', 10, ['es'])
        return seen['preferred_audio_lang']

    return run


def test_without_override_whisper_hint_is_the_sonarr_language(db, whisper_hint):
    assert whisper_hint() == 'ja'


def test_series_override_wins_over_sonarr(db, whisper_hint):
    _set_overrides(db, series='zh')
    assert whisper_hint() == 'zh'


def test_episode_override_wins_over_series_override(db, whisper_hint):
    _set_overrides(db, series='zh', episode='ko')
    assert whisper_hint() == 'ko'


def test_clearing_overrides_falls_back_level_by_level(db, whisper_hint):
    _set_overrides(db, series='zh', episode='ko')
    _set_overrides(db, series='zh', episode=None)
    assert whisper_hint() == 'zh'
    _set_overrides(db, series=None, episode=None)
    assert whisper_hint() == 'ja'


def test_track_selection_uses_the_effective_language(db, base_context):
    _set_overrides(db, series='zh')
    metadata, _, _ = pipeline._load_media_context('episode', 10)

    assert pipeline._audio_languages(metadata) == ['zh']
    assert pipeline._whisper_audio_language(metadata, ['zh']) == 'zh'
    assert pipeline._whisper_audio_language(metadata, ['es']) == 'zh'


def test_search_fields_use_the_effective_language(db):
    assert pipeline._load_search_fields('episode', 10)['audio_language'] == 'Japanese'
    _set_overrides(db, series='zh')
    assert pipeline._load_search_fields('episode', 10)['audio_language'] == 'Chinese Simplified'
    _set_overrides(db, series='zh', episode='ko')
    assert pipeline._load_search_fields('episode', 10)['audio_language'] == 'Korean'


@pytest.fixture
def api(db, api_key, api_client, monkeypatch):
    from api.series import series as series_api
    from api.episodes import audio_language as episode_api

    events = []
    for module in (series_api, episode_api):
        monkeypatch.setattr(module, 'database', db)
        monkeypatch.setattr(module, 'event_stream', lambda **kwargs: events.append(kwargs))
    monkeypatch.setattr(series_api, 'list_missing_subtitles', lambda **kwargs: None)
    import api.utils as api_utils
    monkeypatch.setattr(api_utils, 'database', db)
    import api.episodes.episodes as episodes_api
    monkeypatch.setattr(episodes_api, 'database', db)
    headers = {'X-API-KEY': api_key}
    return SimpleNamespace(client=api_client, headers=headers, events=events, db=db)


def _show(session):
    session.expire_all()
    return session.execute(app_database.select(TableShows.audio_language_override, TableShows.profileId)).one()


def test_series_post_sets_the_override_and_updates_the_profile(api):
    response = api.client.post('/api/series', headers=api.headers,
                               data={'seriesid': 1, 'profileid': '3', 'audio_language_override': 'zh'})

    assert response.status_code == 204
    assert _show(api.db) == ('zh', 3)
    assert {'type': 'series', 'payload': 1} in api.events


def test_series_post_empty_value_clears_the_override(api):
    _set_overrides(api.db, series='zh')
    response = api.client.post('/api/series', headers=api.headers,
                               data={'seriesid': 1, 'profileid': '3', 'audio_language_override': ''})

    assert response.status_code == 204
    assert _show(api.db) == (None, 3)


def test_series_post_without_the_field_leaves_the_override_unchanged(api):
    _set_overrides(api.db, series='zh')
    response = api.client.post('/api/series', headers=api.headers, data={'seriesid': 1, 'profileid': '4'})

    assert response.status_code == 204
    assert _show(api.db) == ('zh', 4)


def test_series_post_with_only_seriesid_and_profileid_behaves_as_before(api):
    response = api.client.post('/api/series', headers=api.headers, data={'seriesid': 1, 'profileid': 'null'})

    assert response.status_code == 204
    assert _show(api.db) == (None, None)
    bad = api.client.post('/api/series', headers=api.headers, data={'seriesid': 1, 'profileid': 'abc'})
    assert bad.status_code == 404


def test_series_post_rejects_an_invalid_language(api):
    response = api.client.post('/api/series', headers=api.headers,
                               data={'seriesid': 1, 'profileid': '3', 'audio_language_override': 'xx1'})

    assert response.status_code == 400
    assert _show(api.db) == (None, None)


def _episode_override(session):
    session.expire_all()
    return session.execute(app_database.select(TableEpisodes.audio_language_override)).scalar_one()


def test_episode_endpoint_sets_and_clears_the_override(api):
    response = api.client.post('/api/episodes/audio-language', headers=api.headers,
                               data={'episodeid': 10, 'language': 'ZH'})
    assert response.status_code == 204
    assert _episode_override(api.db) == 'zh'
    assert {'type': 'episode', 'payload': 10} in api.events

    response = api.client.post('/api/episodes/audio-language', headers=api.headers,
                               data={'episodeid': 10, 'language': ''})
    assert response.status_code == 204
    assert _episode_override(api.db) is None


def test_episode_endpoint_unknown_episode_is_404(api):
    response = api.client.post('/api/episodes/audio-language', headers=api.headers,
                               data={'episodeid': 999, 'language': 'zh'})
    assert response.status_code == 404


def test_episode_endpoint_invalid_language_is_400_and_stores_nothing(api):
    response = api.client.post('/api/episodes/audio-language', headers=api.headers,
                               data={'episodeid': 10, 'language': 'klingon'})
    assert response.status_code == 400
    assert _episode_override(api.db) is None


def test_episode_endpoint_requires_authentication(api):
    response = api.client.post('/api/episodes/audio-language', data={'episodeid': 10, 'language': 'zh'})
    assert response.status_code == 401


def test_get_returns_the_override_and_keeps_the_sonarr_language(api):
    _set_overrides(api.db, series='zh', episode='ko')

    series = api.client.get('/api/series', headers=api.headers).get_json()['data'][0]
    episode = api.client.get('/api/episodes?episodeid[]=10', headers=api.headers).get_json()['data'][0]

    assert series['audio_language_override'] == 'zh'
    assert episode['audio_language_override'] == 'ko'
    assert [x['name'] for x in series['audio_language']] == ['Japanese']
    assert [x['name'] for x in episode['audio_language']] == ['Japanese']


def test_get_returns_null_when_there_is_no_override(api):
    series = api.client.get('/api/series', headers=api.headers).get_json()['data'][0]
    episode = api.client.get('/api/episodes?episodeid[]=10', headers=api.headers).get_json()['data'][0]

    assert series['audio_language_override'] is None
    assert episode['audio_language_override'] is None


def test_migration_adds_the_columns_to_shows_and_episodes():
    migration = importlib.import_module('migrations.versions.b7e3d5a91c24_')
    engine = create_engine('sqlite://')
    with engine.begin() as connection:
        for table in ('table_shows', 'table_episodes'):
            connection.execute(text(f'CREATE TABLE {table} (id INTEGER PRIMARY KEY)'))
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            migration.upgrade()  # idempotent
        for table in ('table_shows', 'table_episodes'):
            columns = {c['name']: c for c in inspect(connection).get_columns(table)}
            assert columns['audio_language_override']['nullable'] is True
    engine.dispose()
