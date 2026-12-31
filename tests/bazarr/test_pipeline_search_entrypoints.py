# coding=utf-8

import pytest

from app.config import settings
from subtitles.tools import pipeline


@pytest.fixture(autouse=True)
def _translate_on(monkeypatch):
    # without the Translate step, audio only serves a target in its own language
    monkeypatch.setitem(settings.flow, 'translate_enabled', True)


@pytest.fixture(autouse=True)
def _stub_init_module(monkeypatch):
    # Importing the api package imports init, which boots the whole app; stub it like the other API tests do.
    import sys
    from types import SimpleNamespace

    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))


def test_missing_target_languages_reads_missing_table_and_keeps_forced(monkeypatch):
    seen = []

    def fake_get_missing_languages(media_type, media_id):
        seen.append((media_type, media_id))
        return ['en', 'es:hi', 'pt:forced', 'es']

    monkeypatch.setattr('subtitles.wanted_state.get_missing_languages', fake_get_missing_languages)

    assert pipeline._missing_target_languages('episode', 11) == ['en', 'es:hi', 'pt:forced', 'es']
    assert pipeline._missing_target_languages('movie', 12) == ['en', 'es:hi', 'pt:forced', 'es']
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


def test_series_search_missing_runs_the_flow(api_client, api_key, monkeypatch, pipeline_spy):
    monkeypatch.setattr('os.path.isdir', lambda _path: True)
    monkeypatch.setattr('os.access', lambda *_args: True)
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    series_id = _seed_series()
    try:
        response = api_client.patch(
            '/api/series', data={'seriesid': series_id, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
        )
    finally:
        _cleanup_series(series_id)

    assert response.status_code == 204
    assert pipeline_spy == [('episode', [95002, 95003], 'search')]


def test_movie_search_missing_runs_the_flow(api_client, api_key, monkeypatch, pipeline_spy):
    import api.movies.movies as movies_api

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)

    response = api_client.patch(
        '/api/movies', data={'radarrid': 96001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert pipeline_spy == [('movie', [96001], 'search')]


def test_enqueue_for_languages_normalizes_and_keeps_forced(monkeypatch):
    enqueued = []
    monkeypatch.setattr(pipeline, 'enqueue_subtitle_pipeline', lambda **kw: enqueued.append(kw) or 3)

    assert pipeline.enqueue_for_languages('episode', 4, ['es:hi', 'en', 'pt:forced'], trigger='wanted') is True
    assert pipeline.enqueue_for_languages('episode', 5, ['zz']) is False
    assert [(kw['media_id'], kw['target_languages'], kw['trigger']) for kw in enqueued] == [
        (4, ['es:hi', 'en', 'pt:forced'], 'wanted')]


def test_auto_translate_api_uses_missing_languages(api_client, api_key, monkeypatch,
                                                                         pipeline_spy):
    monkeypatch.setitem(settings.flow, 'translate_enabled', True)
    from app.database import TableMovies, database, delete, insert

    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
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
