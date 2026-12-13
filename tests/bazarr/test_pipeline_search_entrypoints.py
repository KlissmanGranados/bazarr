# coding=utf-8

import pytest

from app.config import settings
from subtitles.tools import pipeline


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
    monkeypatch.setattr(series_api, 'series_download_subtitles', lambda *_a, **_kw: pytest.fail('classic search ran'))
    series_id = _seed_series()
    try:
        response = api_client.patch(
            '/api/series', data={'seriesid': series_id, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
        )
    finally:
        _cleanup_series(series_id)

    assert response.status_code == 204
    assert pipeline_spy == [('episode', [95002, 95003], 'manual')]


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
    monkeypatch.setattr(movies_api, 'movies_download_subtitles', lambda *_a, **_kw: pytest.fail('classic search ran'))

    response = api_client.patch(
        '/api/movies', data={'radarrid': 96001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert pipeline_spy == [('movie', [96001], 'manual')]


def test_movie_search_missing_keeps_classic_search_when_disabled(api_client, api_key, monkeypatch, pipeline_spy):
    import api.movies.movies as movies_api

    classic = []
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', False)
    monkeypatch.setattr(movies_api, 'movies_download_subtitles', lambda radarrid: classic.append(radarrid))

    response = api_client.patch(
        '/api/movies', data={'radarrid': 96001, 'action': 'search-missing'}, headers={'X-API-KEY': api_key}
    )

    assert response.status_code == 204
    assert classic == [96001]
    assert pipeline_spy == []
