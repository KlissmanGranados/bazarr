# coding=utf-8
"""Where each existing subtitle came from, worked out from history and the flow's file-name markers."""

from datetime import datetime, timedelta

import pytest
from sqlalchemy import event

from app.database import (TableEpisodes, TableEpisodesSubtitles, TableHistory, TableHistoryMovie, TableMovies,
                          TableMoviesSubtitles, TableShows)
from subtitles import origin

START = datetime(2026, 1, 1, 12, 0)


def _origin(kind, **details):
    return {'kind': kind, 'provider': None, 'score': None, 'translator': None, 'source_language': None,
            'engine': None, **details}


@pytest.fixture
def db(memory_session, monkeypatch):
    import app.database as app_database
    import subtitles.wanted_state as wanted_state

    for module in (app_database, origin, wanted_state):
        monkeypatch.setattr(module, 'database', memory_session)
    memory_session.add(TableShows(path='/tv/show', sonarrSeriesId=1, title='Show', tags='[]'))
    memory_session.add(TableMovies(path='/movies/film.mkv', radarrId=1, title='Film', tmdbId='1', tags='[]'))
    memory_session.commit()
    return memory_session


def _episode(db, episode_id):
    db.add(TableEpisodes(sonarrEpisodeId=episode_id, sonarrSeriesId=1, path=f'/tv/show/{episode_id}.mkv', season=1,
                         episode=episode_id, title=f'Episode {episode_id}'))
    db.commit()


def _subtitle(db, path, episode_id=1, language='es', track=None):
    row = TableEpisodesSubtitles(language=language, hi=False, forced=False, path=path, embedded_track_id=track,
                                 sonarrEpisodeId=episode_id, sonarrSeriesId=1)
    db.add(row)
    db.commit()
    return row.id


def _history(db, path, action, episode_id=1, provider=None, score=None, description='', minutes=0):
    db.add(TableHistory(action=action, description=description, provider=provider, score=score,
                        score_out_of=360 if score else None, sonarrEpisodeId=episode_id, sonarrSeriesId=1,
                        subtitles_path=path, timestamp=START + timedelta(minutes=minutes)))
    db.commit()


def _resolve(db, path, episode_id=1):
    subtitle_id = _subtitle(db, path, episode_id)
    return origin.get_subtitle_origins('series', [episode_id])[subtitle_id]


@pytest.mark.parametrize('action', [1, 2, 3])
def test_downloaded_with_provider_and_match_score(db, action):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', action, provider='opensubtitlescom', score=324)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('downloaded', provider='opensubtitlescom', score=90)


@pytest.mark.parametrize('description, source', [
    ('English subtitles translated to Spanish.', 'English'),
    ('Auto-detected subtitles translated to Spanish using LibreTranslate.', None),
    ('Unknown subtitles translated to Spanish.', None),
    ('Something else happened.', None),
])
def test_translated_with_translator_and_known_source(db, description, source):
    _episode(db, 1)
    _history(db, '/tv/show/1.Translated.es.srt', 6, provider='gemini', score=324, description=description)

    assert _resolve(db, '/tv/show/1.Translated.es.srt') == _origin('translated', translator='gemini',
                                                                   source_language=source)


def test_generated_from_audio_with_engine_from_history(db):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', 1, provider='whisperai', score=200)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('generated', engine='whisperai')


def test_generated_from_audio_recognized_by_marker(db):
    _episode(db, 1)

    assert _resolve(db, '/tv/show/1.Whisper.es.srt') == _origin('generated')


@pytest.mark.parametrize('path', ['/tv/show/1.Translated.es.srt', '/tv/show/1.Translated.es.hi.ass'])
def test_translated_file_recognized_by_marker_without_history(db, path):
    _episode(db, 1)

    assert _resolve(db, path) == _origin('translated')


@pytest.mark.parametrize('action, provider', [(7, None), (1, 'embeddedsubtitles')])
def test_extracted_from_the_video(db, action, provider):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', action, provider=provider, score=360)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('extracted')


def test_uploaded_by_hand(db):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', 4, provider='manual', score=360)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('uploaded')


def test_embedded_track_is_already_in_the_video_file(db):
    _episode(db, 1)
    subtitle_id = _subtitle(db, None, track=2)

    assert origin.get_subtitle_origins('series', [1])[subtitle_id] == _origin('embedded')


def test_unknown_without_history_or_marker(db):
    _episode(db, 1)

    assert _resolve(db, '/tv/show/1.Lost.in.Translated.Land.es.srt') == _origin('unknown')


def test_latest_history_entry_wins(db):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', 3, provider='subdl', score=360, minutes=10)
    _history(db, '/tv/show/1.es.srt', 4, provider='manual', minutes=0)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('downloaded', provider='subdl', score=100)


def test_timing_sync_does_not_change_the_origin(db):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', 1, provider='subdl', score=360)
    _history(db, '/tv/show/1.es.srt', 5, minutes=10)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('downloaded', provider='subdl', score=100)


def test_entries_before_a_delete_are_ignored(db):
    _episode(db, 1)
    _history(db, '/tv/show/1.es.srt', 1, provider='subdl', score=360)
    _history(db, '/tv/show/1.es.srt', 0, minutes=10)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('unknown')


def test_history_of_another_media_item_is_not_used(db):
    _episode(db, 1)
    _episode(db, 2)
    _history(db, '/tv/show/1.es.srt', 1, episode_id=2, provider='subdl', score=360)

    assert _resolve(db, '/tv/show/1.es.srt') == _origin('unknown')


def test_movie_subtitles_use_the_movie_history(db):
    row = TableMoviesSubtitles(language='es', hi=False, forced=False, path='/movies/film.es.srt', radarrId=1)
    db.add(row)
    db.add(TableHistoryMovie(action=2, description='', provider='subdl', score=60, score_out_of=120, radarrId=1,
                             subtitles_path='/movies/film.es.srt', timestamp=START))
    db.commit()

    assert origin.get_subtitle_origins('movie', [1]) == {row.id: _origin('downloaded', provider='subdl', score=50)}


def test_query_count_does_not_grow_with_the_page(db):
    for episode_id in range(1, 41):
        _episode(db, episode_id)
        for language in ('es', 'fr', 'de'):
            _subtitle(db, f'/tv/show/{episode_id}.{language}.srt', episode_id, language)
        _history(db, f'/tv/show/{episode_id}.es.srt', 1, episode_id=episode_id, provider='subdl', score=360)

    statements = []

    def count(*args):
        statements.append(args)

    event.listen(db.get_bind(), 'before_cursor_execute', count)
    try:
        origins = origin.get_subtitle_origins('series', list(range(1, 41)))
    finally:
        event.remove(db.get_bind(), 'before_cursor_execute', count)

    assert len(origins) == 120
    assert len(statements) == 2


def test_no_query_for_an_empty_page(db):
    assert origin.get_subtitle_origins('series', []) == {}


def _without_origin(subtitles):
    return [{key: value for key, value in subtitle.items() if key != 'origin'} for subtitle in subtitles]


def test_episode_list_adds_origin_and_keeps_every_other_field(db, api_client, api_key, monkeypatch):
    import api.episodes.episodes as episodes_api

    from app.config import settings

    monkeypatch.setattr(episodes_api, 'database', db)
    monkeypatch.setattr(settings.general, 'embedded_subs_show_desired', False)
    _episode(db, 1)
    external = _subtitle(db, '/tv/show/1.Whisper.es.srt')
    embedded = _subtitle(db, None, language='en', track=2)

    response = api_client.get('/api/episodes', query_string={'episodeid[]': 1}, headers={'X-API-KEY': api_key})

    subtitles = response.json['data'][0]['subtitles']
    assert _without_origin(subtitles) == [
        {'name': 'English', 'code2': 'en', 'code3': 'eng', 'path': None, 'forced': False, 'hi': False,
         'file_size': None, 'embedded_track_id': 2, 'id': embedded},
        {'name': 'Spanish', 'code2': 'es', 'code3': 'spa', 'path': '/tv/show/1.Whisper.es.srt', 'forced': False,
         'hi': False, 'file_size': None, 'embedded_track_id': None, 'id': external},
    ]
    assert [subtitle['origin'] for subtitle in subtitles] == [_origin('embedded'), _origin('generated')]


def test_movie_list_adds_origin(db, api_client, api_key, monkeypatch):
    import api.movies.movies as movies_api

    monkeypatch.setattr(movies_api, 'database', db)
    db.add(TableMoviesSubtitles(language='es', hi=False, forced=False, path='/movies/film.es.srt', radarrId=1))
    db.add(TableHistoryMovie(action=1, description='', provider='subdl', score=90, score_out_of=120, radarrId=1,
                             subtitles_path='/movies/film.es.srt', timestamp=START))
    db.commit()

    response = api_client.get('/api/movies', query_string={'radarrid[]': 1}, headers={'X-API-KEY': api_key})

    assert response.json['data'][0]['subtitles'][0]['origin'] == _origin('downloaded', provider='subdl', score=75)
