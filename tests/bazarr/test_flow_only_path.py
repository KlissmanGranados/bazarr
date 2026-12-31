# coding=utf-8
"""The subtitle flow is the only automatic path, whatever the old switches hold."""
import sys
import threading
from types import SimpleNamespace
from unittest import mock

import pytest
from flask import Flask
from subzero.language import Language

from app import config as app_config
from app.config import settings
from app.jobs_queue import jobs_queue
from subtitles.tools import flow_config, pipeline

from tests.bazarr.test_flow_engine import flow  # noqa: F401  (fixture)


@pytest.fixture(autouse=True)
def _classic_switches_off(monkeypatch):
    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    monkeypatch.setitem(settings.translator, 'auto_translate_on_import', False)
    monkeypatch.setitem(settings.flow, 'run_on_import', True)


@pytest.fixture
def enqueued(monkeypatch):
    """(media type, media id, target tokens, trigger) of every flow enqueue, with the given missing languages."""
    calls = []
    monkeypatch.setattr('subtitles.wanted_state.get_missing_languages', lambda _t, _id: ['en', 'es:forced'])
    monkeypatch.setattr(
        pipeline, 'enqueue_subtitle_pipeline',
        lambda media_type, media_id, target_languages=None, trigger='import', is_signalr=False: calls.append(
            (media_type, media_id, list(target_languages or []), trigger)) or 1)
    monkeypatch.setattr(jobs_queue, 'add_job_from_function',
                        lambda *_a, **_kw: pytest.fail('a classic search job was queued'))
    return calls


MISSING = ['en', 'es:forced']


# --- entry points ----------------------------------------------------------------------------------------------

def test_search_missing_of_an_episode_and_a_movie_runs_the_flow(enqueued):
    from subtitles.mass_download import episode_download_subtitles, movies_download_subtitles

    episode_download_subtitles(no=5, job_id=1)
    movies_download_subtitles(no=7)

    assert enqueued == [('episode', 5, MISSING, 'search'), ('movie', 7, MISSING, 'search')]


def test_series_mass_download_runs_the_flow_for_every_episode(enqueued, monkeypatch):
    from subtitles.mass_download import series as mass_series

    database = mock.MagicMock()
    database.execute.return_value = [SimpleNamespace(sonarrEpisodeId=11), SimpleNamespace(sonarrEpisodeId=12)]
    monkeypatch.setattr(mass_series, 'database', database)

    mass_series.series_download_subtitles(3)

    assert enqueued == [('episode', 11, MISSING, 'search'), ('episode', 12, MISSING, 'search')]


@pytest.mark.parametrize('hi, forced, token', [('False', 'False', 'es'), ('True', 'False', 'es'),
                                               ('False', 'True', 'es:forced')])
def test_the_search_of_one_language_runs_the_flow(enqueued, hi, forced, token):
    from subtitles.mass_download.movies import movie_download_specific_subtitles
    from subtitles.mass_download.series import episode_download_specific_subtitles

    episode_download_specific_subtitles(1, 21, 'es', hi, forced)
    movie_download_specific_subtitles(31, 'es', hi, forced)

    assert enqueued == [('episode', 21, [token], 'manual'), ('movie', 31, [token], 'manual')]


@pytest.mark.parametrize('media_type', ['series', 'movie'])
def test_scheduled_wanted_search_runs_the_flow_and_records_attempts(enqueued, monkeypatch, media_type):
    from app.database import (TableEpisodes, TableFailedSubtitleAttempts, TableMissingSubtitles, TableMovies,
                              TableShows, database, delete, insert, select)

    if media_type == 'series':
        from subtitles.wanted import series as wanted_module
        run = wanted_module.wanted_search_missing_subtitles_series
        media_id = 97102
    else:
        from subtitles.wanted import movies as wanted_module
        run = wanted_module.wanted_search_missing_subtitles_movies
        media_id = 98102

    def cleanup():
        for table in (TableMissingSubtitles, TableFailedSubtitleAttempts):
            database.execute(delete(table).where(table.media_id == media_id))
        database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == 97101))
        database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == 97101))
        database.execute(delete(TableMovies).where(TableMovies.radarrId == media_id))

    cleanup()
    if media_type == 'series':
        database.execute(insert(TableShows).values(
            sonarrSeriesId=97101, title='Wanted Show', path='/tv/Wanted Flow Show', tvdbId=971010))
        database.execute(insert(TableEpisodes).values(
            sonarrEpisodeId=media_id, sonarrSeriesId=97101, episode_file_id=97103, path='/tv/Wanted Flow/S01E01.mkv',
            season=1, episode=1, title='Ep 1', monitored='True', missing_subtitles_calculated=True))
    else:
        database.execute(insert(TableMovies).values(
            radarrId=media_id, movie_file_id=98103, title='Wanted Movie', path='/movies/Wanted Flow Movie.mkv',
            tmdbId=981020, monitored='True', missing_subtitles_calculated=True))
    for language in ('es', 'en:forced'):
        database.execute(insert(TableMissingSubtitles).values(
            media_type=media_type, media_id=media_id, language=language))
    monkeypatch.setattr(jobs_queue, 'get_job', lambda job_id: SimpleNamespace(cancel_event=threading.Event()))
    monkeypatch.setattr(jobs_queue, 'update_job_progress', lambda **_kw: None)
    monkeypatch.setattr(jobs_queue, 'update_job_name', lambda **_kw: None)
    monkeypatch.setattr(wanted_module, 'get_exclusion_clause', lambda _t: [])
    try:
        run(job_id=1)
        attempts = database.execute(
            select(TableFailedSubtitleAttempts.language)
            .where(TableFailedSubtitleAttempts.media_type == media_type)
            .where(TableFailedSubtitleAttempts.media_id == media_id)).scalars().all()
    finally:
        cleanup()

    expected_type = 'episode' if media_type == 'series' else 'movie'
    mine = [call for call in enqueued if call[1] == media_id]
    assert [(call[0], sorted(call[2]), call[3]) for call in mine] == [(expected_type, ['en:forced', 'es'], 'wanted')]
    assert sorted(attempts) == ['en:forced', 'es']


def _webhook_post(monkeypatch, name):
    if name == 'sonarr':
        from api.webhooks import sonarr as hook
        row = SimpleNamespace(sonarrEpisodeId=9, path='/tv/a.mkv')
        payload = {'eventType': 'Download', 'episodeFiles': [{'id': 1}], 'episodes': [{'id': 9}]}
        resource = hook.WebHooksSonarr
        store = 'store_subtitles'
    else:
        from api.webhooks import radarr as hook
        row = SimpleNamespace(radarrId=4, path='/movies/a.mkv')
        payload = {'eventType': 'Download', 'movieFile': {'id': 1}, 'movie': {'id': 4}}
        resource = hook.WebHooksRadarr
        store = 'store_subtitles_movie'
    database = mock.MagicMock()
    database.execute.return_value.first.return_value = row
    monkeypatch.setattr(hook, 'database', database)
    monkeypatch.setattr(hook, store, lambda _id: None)
    with Flask('t').test_request_context(json=payload):
        resource.post.__wrapped__(resource())


@pytest.mark.parametrize('name, expected', [('sonarr', ('episode', 9, MISSING, 'search')),
                                            ('radarr', ('movie', 4, MISSING, 'search'))])
def test_import_webhooks_run_the_flow_once(enqueued, monkeypatch, name, expected):
    _webhook_post(monkeypatch, name)

    assert enqueued == [expected]


@pytest.mark.parametrize('name', ['sonarr', 'radarr'])
def test_import_webhooks_do_nothing_when_run_on_import_is_off(enqueued, monkeypatch, name):
    monkeypatch.setitem(settings.flow, 'run_on_import', False)

    _webhook_post(monkeypatch, name)

    assert enqueued == []


@pytest.fixture
def sync_jobs(monkeypatch):
    """Sync one episode or movie that is new to Bazarr and has missing subtitles; return the queued job functions."""
    from app.database import TableEpisodes, TableMovies, TableShows, database, delete, insert
    from radarr.sync import movies as radarr_movies
    from sonarr.sync import episodes as sonarr_episodes

    def cleanup():
        database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == 97201))
        database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == 97201))
        database.execute(delete(TableMovies).where(TableMovies.radarrId.in_([97210, 97211])))

    cleanup()
    database.execute(insert(TableShows).values(
        sonarrSeriesId=97201, title='Sync Show', path='/tv/Sync Flow Show', tvdbId=972010))
    jobs = []
    monkeypatch.setattr(jobs_queue, 'feed_jobs_pending_queue',
                        lambda **kw: jobs.append((kw['module'], kw['func'])) or len(jobs))
    for module in (sonarr_episodes, radarr_movies):
        monkeypatch.setattr(module, 'event_stream', lambda **_kw: None)
        monkeypatch.setattr(module, '_is_there_missing_subtitles', lambda **_kw: True)
    monkeypatch.setattr(sonarr_episodes, 'store_subtitles', lambda _id: None)
    monkeypatch.setattr(radarr_movies, 'store_subtitles_movie', lambda _id: None)
    monkeypatch.setattr(sonarr_episodes.os.path, 'exists', lambda _p: True)
    monkeypatch.setattr(radarr_movies, 'check_radarr_rootfolder', lambda: None)
    monkeypatch.setattr(radarr_movies, 'get_profile_list', lambda: [])
    monkeypatch.setattr(radarr_movies, 'get_tags', lambda: {})
    monkeypatch.setattr(radarr_movies, 'get_language_profiles', lambda: [])
    monkeypatch.setattr('subtitles.wanted_state.get_missing_languages', lambda _t, _id: ['es'])

    def movie(radarr_id):
        return {'radarrId': radarr_id, 'movie_file_id': radarr_id, 'title': 'Sync Movie', 'year': '2025',
                'path': f'/movies/Sync Flow {radarr_id}.mkv', 'tmdbId': radarr_id, 'monitored': 'True'}

    def run(kind):
        if kind == 'episode':
            monkeypatch.setattr(sonarr_episodes.get_sonarr_info, 'is_legacy', lambda: True)
            monkeypatch.setattr(sonarr_episodes, 'get_episodes_from_sonarr_api', lambda **_kw: {'id': 97202})
            monkeypatch.setattr(sonarr_episodes, 'episodeParser', lambda _e: {
                'sonarrEpisodeId': 97202, 'sonarrSeriesId': 97201, 'episode_file_id': 97203,
                'path': '/tv/Sync Flow Show/S01E01.mkv', 'season': 1, 'episode': 1, 'title': 'Ep 1',
                'monitored': 'True'})
            sonarr_episodes.sync_one_episode(97202, is_signalr=True)
        elif kind == 'movie':
            monkeypatch.setattr(radarr_movies, 'get_movies_from_radarr_api', lambda **_kw: {'id': 97210})
            monkeypatch.setattr(radarr_movies, 'movieParser', lambda *_a, **_kw: movie(97210))
            radarr_movies.update_one_movie(97210, 'updated', is_signalr=True)
        else:
            radarr_movies.add_movie(movie(97211))
        return jobs

    yield run
    cleanup()


@pytest.mark.parametrize('kind, job', [
    ('episode', ('subtitles.mass_download.series', 'episode_download_subtitles')),
    ('movie', ('subtitles.mass_download.movies', 'movies_download_subtitles')),
    ('full movie sync', ('subtitles.tools.pipeline', 'run_pipeline_search_stage')),
])
def test_an_import_by_sync_starts_the_flow_once(sync_jobs, kind, job):
    assert sync_jobs(kind) == [job]


@pytest.mark.parametrize('kind', ['episode', 'movie', 'full movie sync'])
def test_an_import_by_sync_does_nothing_when_run_on_import_is_off(sync_jobs, monkeypatch, kind):
    monkeypatch.setitem(settings.flow, 'run_on_import', False)

    assert sync_jobs(kind) == []


def test_run_on_import_is_on_by_default_and_the_migration_turns_it_on(monkeypatch):
    fake = SimpleNamespace(
        flow=SimpleNamespace(migrated=False, run_on_import=False),
        general=SimpleNamespace(use_whisper_fallback=False),
        translator=SimpleNamespace(use_subtitle_pipeline=False, translate_fallback_enabled=False,
                                   auto_translate_on_import=False, auto_translate_pairs=[]))
    monkeypatch.setattr(app_config, 'settings', fake)
    monkeypatch.setattr(app_config, 'write_config', lambda: None)

    app_config.migrate_flow_config()

    assert fake.flow.run_on_import is True
    validator = next(v for v in app_config.validators if 'flow.run_on_import' in v.names)
    assert validator.default is True


@pytest.mark.parametrize('pair', [{}, {'source_language': 'en', 'target_language': 'es'}])
def test_auto_translate_api_runs_the_flow(enqueued, api_client, api_key, monkeypatch, pair):
    from app.database import TableMovies, database, delete, insert

    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es'])
    database.execute(delete(TableMovies).where(TableMovies.radarrId == 97301))
    database.execute(insert(TableMovies).values(
        radarrId=97301, movie_file_id=97302, title='Api Movie', path='/movies/Api Flow Movie.mkv', tmdbId=973010,
        monitored='True'))
    try:
        response = api_client.post('/api/subtitles/auto-translate', data={'type': 'movie', 'id': 97301, **pair},
                                   headers={'X-API-KEY': api_key})
    finally:
        database.execute(delete(TableMovies).where(TableMovies.radarrId == 97301))

    assert response.status_code == 204
    assert enqueued == [('movie', 97301, ['es'] if pair else MISSING, 'manual')]


# --- forced targets --------------------------------------------------------------------------------------------

def test_missing_targets_keep_the_forced_flag_and_collapse_hearing_impaired(monkeypatch):
    monkeypatch.setattr('subtitles.wanted_state.get_missing_languages',
                        lambda _t, _id: ['en', 'es:hi', 'pt:forced', 'es'])

    assert pipeline._missing_target_languages('episode', 1) == ['en', 'es', 'pt:forced']


def test_a_forced_target_is_only_searched_and_ends_with_no_result(flow):  # noqa: F811
    flow.write('en.srt')
    flow.embedded = {'es'}

    flow.run(targets=('es:forced',))

    assert flow.calls == [('online', 'es', 'forced')]
    assert [job['queue_lane'] for job in flow.jobs] == ['search']
    assert flow.outcome['status'] == 'no_result'


def test_a_found_forced_subtitle_resolves_the_target(flow):  # noqa: F811
    flow.online = {'es:forced'}

    flow.run(targets=('es:forced',))

    assert flow.outcome['status'] == 'resolved'


def test_a_forced_target_is_left_out_of_translate_and_audio(flow):  # noqa: F811
    flow.run(targets=('es', 'es:forced'))

    assert flow.calls == [('online', 'es'), ('online', 'es', 'forced'), ('online', 'en'), ('transcribe',),
                          ('translate', 'ja', 'es')]


def test_a_forced_target_is_searched_after_a_translation_ordered_first(flow):  # noqa: F811
    flow.configure(order=['translate', 'search', 'existing', 'audio'])
    flow.write('en.srt')

    flow.run(targets=('es', 'es:forced'))

    assert flow.calls == [('translate', 'en', 'es'), ('online', 'es', 'forced')]


def test_a_forced_target_is_searched_after_audio_ordered_first(flow):  # noqa: F811
    flow.configure(order=['audio', 'search', 'existing', 'translate'])

    flow.run(targets=('es', 'es:forced'))

    assert flow.calls == [('transcribe',), ('translate', 'ja', 'es'), ('online', 'es', 'forced')]


def test_a_forced_target_never_starts_in_the_audio_lane(flow):  # noqa: F811
    flow.configure(order=['audio', 'search', 'existing', 'translate'])

    flow.run(targets=('es:forced',))

    assert [job['queue_lane'] for job in flow.jobs] == ['search']
    assert flow.calls == [('online', 'es', 'forced')]


def test_a_forced_target_is_dropped_only_by_a_forced_subtitle_on_disk(flow):  # noqa: F811
    flow.write('es.forced.srt')

    flow.run(targets=('es:forced',))

    assert flow.calls == []
    assert flow.outcome['status'] == 'resolved'


def test_the_search_step_asks_providers_for_a_forced_subtitle(monkeypatch, tmp_path):
    from subtitles import download

    seen = []
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setattr(download, 'generate_subtitles',
                        lambda _path, languages, *_a, **kw: seen.append((languages, kw)) or iter(()))
    monkeypatch.setattr(pipeline, '_load_search_fields', lambda _t, _id: {'profile_id': 1})

    pipeline._search_online_without_whisper('movie', 1, str(tmp_path / 'a.mkv'), 'es', None, forced=True)

    assert seen[0][0] == [('es', 'False', 'True')]
    assert seen[0][1]['translate_fallback'] is False


# --- translate-from-another-language and the audio engine ------------------------------------------------------

def _search_languages(translate_fallback, pool_providers=('opensubtitlescom',)):
    """Run the real generate_subtitles; return the languages asked to providers and the providers it excluded."""
    from subtitles import download

    video = mock.MagicMock()
    fake_settings = mock.MagicMock()
    fake_settings.general.utf8_encode = False
    fake_settings.embeddedsubtitles.prefer_embedded = False
    fake_settings.translator.translate_fallback_enabled = True
    fake_settings.translator.translate_fallback_source_language = 'en'
    searched = []

    def fake_download(languages, **_kw):
        searched.append(next(iter(languages)).alpha3)
        return {}

    with mock.patch('subtitles.pool._update_pool', return_value=False), \
         mock.patch('subtitles.download.settings', fake_settings), \
         mock.patch('subtitles.download.get_profiles_list', return_value={'originalFormat': False, 'items': []}), \
         mock.patch('subtitles.download._get_pool_excluding') as pool, \
         mock.patch('subtitles.download._get_language_obj', return_value=[Language('fra')]), \
         mock.patch('subtitles.download._set_forced_providers'), \
         mock.patch('subtitles.download._get_scores', return_value=(0, 100, {})), \
         mock.patch('subtitles.download.get_video', return_value=video), \
         mock.patch('subtitles.download._find_embedded_fallback_source', return_value=None), \
         mock.patch('subtitles.download.download_best_subtitles', side_effect=fake_download), \
         mock.patch('subtitles.download.subliminal'):
        pool.return_value.providers = list(pool_providers)
        kwargs = {} if translate_fallback else {'translate_fallback': False}
        list(download.generate_subtitles('/media/Movie.mkv', [('fr', 'False', 'False')], None, None, 'Movie',
                                         'movie', 1, **kwargs))
    return searched, pool.call_args.args[2]


def test_translate_from_another_language_runs_for_callers_outside_the_flow():
    searched, _ = _search_languages(translate_fallback=True)

    assert searched == ['fra', 'eng']


def test_translate_from_another_language_does_not_run_for_a_flow_search():
    searched, _ = _search_languages(translate_fallback=False)

    assert searched == ['fra']


def test_automatic_searches_never_include_the_audio_engine():
    _, excluded = _search_languages(translate_fallback=True)

    assert excluded == ['whisperai']


def test_automatic_searches_skip_a_pool_that_still_holds_the_audio_engine():
    # an exclusion that leaves no provider falls back to every provider in the pool
    searched, _ = _search_languages(translate_fallback=True, pool_providers=('whisperai',))

    assert searched == []


@pytest.mark.parametrize('audio_enabled', [True, False])
def test_manual_search_has_the_audio_engine_when_the_audio_step_is_on(monkeypatch, audio_enabled):
    from app import get_providers as app_get_providers

    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', not audio_enabled)
    monkeypatch.setitem(settings.flow, 'audio_enabled', audio_enabled)

    assert flow_config.audio_enabled() is audio_enabled
    assert app_get_providers.get_providers() == ['opensubtitlescom'] + (['whisperai'] if audio_enabled else [])
