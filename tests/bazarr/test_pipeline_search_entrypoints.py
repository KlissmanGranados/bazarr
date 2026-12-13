# coding=utf-8

import pytest

from app.config import settings
from subtitles.tools import pipeline


@pytest.fixture(autouse=True)
def _stub_init_module(monkeypatch):
    # Importing the api package imports init, which boots the whole app; stub it like the other API tests do.
    import sys
    from types import SimpleNamespace

    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))


def test_missing_target_languages_reads_missing_table_and_skips_forced(monkeypatch):
    seen = []

    def fake_get_missing_languages(media_type, media_id):
        seen.append((media_type, media_id))
        return ['en', 'es:hi', 'pt:forced', 'es']

    monkeypatch.setattr('subtitles.wanted_state.get_missing_languages', fake_get_missing_languages)

    assert pipeline._missing_target_languages('episode', 11) == ['en', 'es']
    assert pipeline._missing_target_languages('movie', 12) == ['en', 'es']
    assert seen == [('series', 11), ('movie', 12)]


def test_enqueue_pipeline_for_missing_only_enqueues_media_with_missing_languages(monkeypatch):
    missing = {1: ['en', 'es'], 2: [], 3: ['es:forced'], 4: ['es']}
    monkeypatch.setattr(pipeline, '_missing_target_languages', lambda _t, media_id: [
        code for code in (missing[media_id]) if ':forced' not in code
    ])
    enqueued = []
    monkeypatch.setattr(
        pipeline,
        'enqueue_subtitle_pipeline',
        lambda **kw: enqueued.append((kw['media_id'], kw['target_languages'], kw['trigger'])) or 1,
    )

    count = pipeline.enqueue_pipeline_for_missing('episode', [1, 2, 3, 4], trigger='manual')

    assert count == 2
    assert enqueued == [(1, ['en', 'es'], 'manual'), (4, ['es'], 'manual')]


def test_search_stage_without_explicit_targets_uses_missing_table(monkeypatch, tmp_path):
    from types import SimpleNamespace

    video = tmp_path / 'Show - S01E01.mkv'
    video.write_bytes(b'x')
    metadata = SimpleNamespace(title='Show', season=1, episode=1, path=str(video))
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es'])
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(video), 'Show - S01E01'))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    monkeypatch.setattr(pipeline, '_missing_target_languages', lambda _t, _id: ['fr'])
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *a, **kw: None)
    searched = []

    def fake_search(**kw):
        searched.append(kw['lang_code2'])
        out = tmp_path / f"Show - S01E01.{kw['lang_code2']}.srt"
        out.write_text('1\n00:00:01,000 --> 00:00:02,000\nSalut\n', encoding='utf-8')
        return str(out)

    monkeypatch.setattr(pipeline, '_search_online_without_whisper', fake_search)

    res = pipeline.run_pipeline_search_stage('episode', 1, job_id=1)

    assert res['status'] == 'resolved'
    assert searched == ['fr']


@pytest.fixture
def pipeline_spy(monkeypatch):
    calls = []
    monkeypatch.setattr(
        pipeline,
        'enqueue_pipeline_for_missing',
        lambda media_type, media_ids, trigger='manual': calls.append((media_type, list(media_ids), trigger)) or 1,
    )
    return calls


def _seed_series():
    from app.database import TableEpisodes, TableShows, database, delete, insert

    series_id = 95001
    database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == series_id))
    database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == series_id))
    database.execute(insert(TableShows).values(
        sonarrSeriesId=series_id, title='Pipeline Search Show', path='/tv/Pipeline Search Show', tvdbId=950001,
    ))
    database.execute(insert(TableEpisodes).values([
        {'sonarrEpisodeId': 95002, 'sonarrSeriesId': series_id, 'episode_file_id': 9501,
         'path': '/tv/Pipeline Search Show/S01E01.mkv', 'season': 1, 'episode': 1, 'title': 'Ep 1',
         'monitored': 'True'},
        {'sonarrEpisodeId': 95003, 'sonarrSeriesId': series_id, 'episode_file_id': 9502,
         'path': '/tv/Pipeline Search Show/S01E02.mkv', 'season': 1, 'episode': 2, 'title': 'Ep 2',
         'monitored': 'True'},
    ]))
    return series_id


def _cleanup_series(series_id):
    from app.database import TableEpisodes, TableShows, database, delete

    database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == series_id))
    database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == series_id))


def test_series_search_missing_routes_to_pipeline_when_enabled(api_client, api_key, monkeypatch, pipeline_spy):
    import api.series.series as series_api

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', True)
    monkeypatch.setattr(series_api.series_download_subtitles.__globals__['jobs_queue'], 'add_job_from_function',
                        lambda *_a, **_kw: pytest.fail('classic search job was queued'))
    series_id = _seed_series()
    try:
        response = api_client.patch(
            '/api/series', data={'seriesid': series_id, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
        )
    finally:
        _cleanup_series(series_id)

    assert response.status_code == 204
    assert pipeline_spy == [('episode', [95002, 95003], 'search')]


def test_series_search_missing_keeps_classic_search_when_disabled(api_client, api_key, monkeypatch, pipeline_spy):
    import api.series.series as series_api

    classic = []
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    monkeypatch.setattr(series_api, 'series_download_subtitles', lambda seriesid: classic.append(seriesid))

    response = api_client.patch(
        '/api/series', data={'seriesid': 95001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert classic == [95001]
    assert pipeline_spy == []


def test_movie_search_missing_routes_to_pipeline_when_enabled(api_client, api_key, monkeypatch, pipeline_spy):
    import api.movies.movies as movies_api

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', True)
    monkeypatch.setattr(movies_api.movies_download_subtitles.__globals__['jobs_queue'], 'add_job_from_function',
                        lambda *_a, **_kw: pytest.fail('classic search job was queued'))

    response = api_client.patch(
        '/api/movies', data={'radarrid': 96001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert pipeline_spy == [('movie', [96001], 'search')]


def test_movie_search_missing_keeps_classic_search_when_disabled(api_client, api_key, monkeypatch, pipeline_spy):
    import api.movies.movies as movies_api

    classic = []
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    monkeypatch.setattr(movies_api, 'movies_download_subtitles', lambda radarrid, **_kw: classic.append(radarrid))

    response = api_client.patch(
        '/api/movies', data={'radarrid': 96001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert classic == [96001]
    assert pipeline_spy == []


@pytest.mark.parametrize('switch', [True, False])
def test_movie_search_missing_uses_the_whisper_switch_like_series(api_client, api_key, monkeypatch, switch):
    import api.movies.movies as movies_api

    calls = []
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', switch)
    monkeypatch.setattr(movies_api, 'movies_download_subtitles',
                        lambda radarrid, **kw: calls.append((radarrid, kw.get('fallback_allowed'))))

    response = api_client.patch(
        '/api/movies', data={'radarrid': 96001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert calls == [(96001, switch)]


# --- Every classic search entrypoint delegates to the pipeline when it is enabled ---


@pytest.fixture
def languages_spy(monkeypatch):
    calls = []
    monkeypatch.setattr(
        pipeline,
        'enqueue_for_languages',
        lambda media_type, media_id, language_tokens, trigger='search': calls.append(
            (media_type, media_id, list(language_tokens), trigger)) or True,
    )
    return calls


@pytest.fixture
def classic_jobs(monkeypatch):
    from app.jobs_queue import jobs_queue

    calls = []
    monkeypatch.setattr(jobs_queue, 'add_job_from_function', lambda *a, **kw: calls.append(a) or 1)
    return calls


@pytest.mark.parametrize('enabled', [True, False])
def test_episode_download_subtitles_routes_by_flag(monkeypatch, pipeline_spy, classic_jobs, enabled):
    from subtitles.mass_download.series import episode_download_subtitles

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', enabled)
    episode_download_subtitles(no=5)

    if enabled:
        assert pipeline_spy == [('episode', [5], 'search')]
        assert classic_jobs == []
    else:
        assert pipeline_spy == []
        assert len(classic_jobs) == 1


@pytest.mark.parametrize('enabled', [True, False])
def test_movies_download_subtitles_routes_by_flag(monkeypatch, pipeline_spy, classic_jobs, enabled):
    from subtitles.mass_download.movies import movies_download_subtitles

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', enabled)
    movies_download_subtitles(no=7)

    if enabled:
        assert pipeline_spy == [('movie', [7], 'search')]
        assert classic_jobs == []
    else:
        assert pipeline_spy == []
        assert len(classic_jobs) == 1


def test_specific_language_search_routes_to_pipeline_except_forced(monkeypatch, languages_spy, classic_jobs):
    from subtitles.mass_download.movies import movie_download_specific_subtitles
    from subtitles.mass_download.series import episode_download_specific_subtitles

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', True)
    episode_download_specific_subtitles(1, 21, 'es', 'False', 'False')
    movie_download_specific_subtitles(31, 'en', 'True', 'False')
    assert languages_spy == [('episode', 21, ['es'], 'manual'), ('movie', 31, ['en'], 'manual')]
    assert classic_jobs == []

    # Forced subtitles are never produced by the pipeline: keep the classic search for them.
    episode_download_specific_subtitles(1, 21, 'es', 'False', 'True')
    assert len(classic_jobs) == 1

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    movie_download_specific_subtitles(31, 'en', 'False', 'False')
    assert len(classic_jobs) == 2
    assert len(languages_spy) == 2


def test_enqueue_for_languages_skips_forced_and_normalizes(monkeypatch):
    enqueued = []
    monkeypatch.setattr(pipeline, 'enqueue_subtitle_pipeline', lambda **kw: enqueued.append(kw) or 3)

    assert pipeline.enqueue_for_languages('episode', 4, ['es:hi', 'en', 'pt:forced'], trigger='wanted') is True
    assert pipeline.enqueue_for_languages('episode', 5, ['pt:forced']) is False
    assert [(kw['media_id'], kw['target_languages'], kw['trigger']) for kw in enqueued] == [(4, ['es', 'en'], 'wanted')]


def _fake_job():
    import threading
    from types import SimpleNamespace

    return SimpleNamespace(cancel_event=threading.Event())


@pytest.mark.parametrize('media_type', ['series', 'movie'])
def test_wanted_search_enqueues_pipeline_instead_of_searching(monkeypatch, languages_spy, media_type):
    from app.database import TableEpisodes, TableMissingSubtitles, TableMovies, TableShows, database, delete, insert
    from app.jobs_queue import jobs_queue

    if media_type == 'series':
        from subtitles.wanted import series as wanted_module
        run = wanted_module._run_wanted_search_missing_subtitles_series
        search_name = 'wanted_download_subtitles'
        media_id = 95102
    else:
        from subtitles.wanted import movies as wanted_module
        run = wanted_module._run_wanted_search_missing_subtitles_movies
        search_name = 'wanted_download_subtitles_movie'
        media_id = 96102

    def cleanup():
        database.execute(delete(TableMissingSubtitles).where(TableMissingSubtitles.media_id == media_id))
        database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == 95101))
        database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == 95101))
        database.execute(delete(TableMovies).where(TableMovies.radarrId == media_id))

    cleanup()
    if media_type == 'series':
        database.execute(insert(TableShows).values(
            sonarrSeriesId=95101, title='Wanted Show', path='/tv/Wanted Show', tvdbId=951010,
        ))
        database.execute(insert(TableEpisodes).values(
            sonarrEpisodeId=media_id, sonarrSeriesId=95101, episode_file_id=95103, path='/tv/Wanted Show/S01E01.mkv',
            season=1, episode=1, title='Ep 1', monitored='True', missing_subtitles_calculated=True,
        ))
    else:
        database.execute(insert(TableMovies).values(
            radarrId=media_id, movie_file_id=96103, title='Wanted Movie', path='/movies/Wanted Movie.mkv',
            tmdbId=961020, monitored='True', missing_subtitles_calculated=True,
        ))
    database.execute(insert(TableMissingSubtitles).values(media_type=media_type, media_id=media_id, language='es'))
    database.execute(insert(TableMissingSubtitles).values(
        media_type=media_type, media_id=media_id, language='en:forced'))

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', True)
    monkeypatch.setattr(jobs_queue, 'get_job', lambda job_id: _fake_job())
    monkeypatch.setattr(jobs_queue, 'update_job_progress', lambda **_kw: None)
    monkeypatch.setattr(wanted_module, 'get_exclusion_clause', lambda _t: [])
    classic = []

    def classic_search(media, **kwargs):
        classic.append((media, kwargs['due_languages']))
        return kwargs['due_languages']

    monkeypatch.setattr(wanted_module, search_name, classic_search)
    monkeypatch.setattr(wanted_module, 'get_providers', lambda: ['opensubtitlescom'])
    recorded = {}
    record_name = '_record_failed_episode_attempts' if media_type == 'series' else '_record_failed_movie_attempts'
    monkeypatch.setattr(wanted_module, record_name,
                        lambda languages, attempted_at=None: recorded.update(
                            {key: (languages[key], attempted_at[key]) for key in languages}))
    try:
        run(1, {})
    finally:
        cleanup()

    expected_type = 'episode' if media_type == 'series' else 'movie'
    assert (expected_type, media_id, ['es'], 'wanted') in languages_spy
    # Forced subtitles are never produced by the pipeline: only they go through the classic search.
    assert classic == [(media_id, ['en:forced'])]
    # The pipeline enqueue counts as an attempt, so adaptive searching backs off before re-queueing it.
    languages, attempted_at = recorded[media_id]
    assert sorted(languages) == ['en:forced', 'es']
    assert attempted_at > 0


@pytest.mark.parametrize('webhook', ['sonarr', 'radarr'])
def test_import_webhooks_do_not_enqueue_twice_when_pipeline_enabled(monkeypatch, webhook):
    import inspect

    import api.webhooks.radarr as radarr_hook
    import api.webhooks.sonarr as sonarr_hook

    module = sonarr_hook if webhook == 'sonarr' else radarr_hook
    source = inspect.getsource(module)
    # The legacy auto-translate trigger must be skipped when the pipeline owns the search,
    # otherwise the same media is queued by two different paths.
    assert 'if not pipeline_enabled()' in source


def test_auto_translate_api_uses_missing_languages_when_pipeline_enabled(api_client, api_key, monkeypatch,
                                                                         pipeline_spy):
    from app.database import TableMovies, database, delete, insert

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', True)
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es'])
    database.execute(delete(TableMovies).where(TableMovies.radarrId == 96201))
    database.execute(insert(TableMovies).values(
        radarrId=96201, movie_file_id=96202, title='Api Movie', path='/movies/Api Movie.mkv', tmdbId=962010,
        monitored='True',
    ))
    try:
        response = api_client.post(
            '/api/subtitles/auto-translate', data={'type': 'movie', 'id': 96201}, headers={'X-API-KEY': api_key}
        )
    finally:
        database.execute(delete(TableMovies).where(TableMovies.radarrId == 96201))

    assert response.status_code == 204
    assert pipeline_spy == [('movie', [96201], 'manual')]


def test_whisper_stage_skips_transcription_when_targets_appeared_meanwhile(monkeypatch, tmp_path):
    from types import SimpleNamespace

    video = tmp_path / 'Show - S01E02.mkv'
    video.write_bytes(b'x')
    (tmp_path / 'Show - S01E02.es.srt').write_text('1\n00:00:01,000 --> 00:00:02,000\nHola\n', encoding='utf-8')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    metadata = SimpleNamespace(title='Show', season=1, episode=2, path=str(video), audio_language=None)
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(video), 'Show - S01E02'))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service',
                        lambda **_kw: pytest.fail('Whisper ran although the target already exists'))

    res = pipeline.run_pipeline_whisper_stage('episode', 2, target_languages=['es'], job_id=1)

    assert res['status'] == 'already_resolved'


def test_whisper_stage_reuses_any_existing_whisper_file_when_audio_language_is_unknown(monkeypatch, tmp_path):
    from types import SimpleNamespace

    video = tmp_path / 'Donghua - S01E04.mkv'
    video.write_bytes(b'x')
    existing = tmp_path / 'Donghua - S01E04.Whisper.zh.srt'
    existing.write_text('ORIGINAL', encoding='utf-8')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    metadata = SimpleNamespace(title='Donghua', season=1, episode=4, path=str(video), audio_language='[]')
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(video), 'Donghua - S01E04'))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service',
                        lambda **_kw: pytest.fail('Whisper ran although a Whisper transcription exists'))
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 9)

    res = pipeline.run_pipeline_whisper_stage('episode', 4, target_languages=['en'], job_id=1)

    assert res['whisper_path'] == str(existing)
    assert queued[0]['kwargs']['source_lang'] == 'zh'
    assert queued[0]['kwargs']['target_languages'] == ['en']
