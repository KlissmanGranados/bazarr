from typing import Callable
from types import ModuleType

import importlib
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import event, insert, select

from subtitles import adaptive_searching, wanted_state
from subtitles.tools import pipeline


def _run_scheduled_search(monkeypatch, wanted_module, jobs_queue_factory, policy, queued):
    """Run the scheduled wanted search and return the (media id, languages) it asked the flow for."""
    requested = []
    monkeypatch.setattr(pipeline, 'enqueue_for_languages',
                        lambda _type, media_id, languages, **_kw: requested.append((media_id, list(languages)))
                        or queued)
    monkeypatch.setattr(wanted_module, 'jobs_queue', jobs_queue_factory())
    monkeypatch.setattr(wanted_module, 'get_exclusion_clause', lambda _type: [])
    monkeypatch.setattr(wanted_module, 'get_adaptive_search_policy', lambda: policy)
    monkeypatch.setattr(wanted_state, 'get_adaptive_search_policy', lambda: policy)
    name = 'movies' if wanted_module.__name__.endswith('movies') else 'series'
    getattr(wanted_module, f'wanted_search_missing_subtitles_{name}')(job_id='job')
    return requested


@pytest.mark.parametrize('kind', ['movies', 'series'])
def test_wanted_search_uses_normalized_retries_and_missing_languages(
    kind: str, row_factory: Callable[..., SimpleNamespace], wanted_module: ModuleType, jobs_queue_factory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime.now()
    row = row_factory(
        missing_languages=['en', 'fr:hi:forced'],
        failed_attempts=[['en', (now - timedelta(days=30)).timestamp()], ['en', now.timestamp()]],
    )
    media_type, media_id = ('movie', row.radarrId) if kind == 'movies' else ('series', row.sonarrEpisodeId)
    policy = {
        'delay': timedelta(days=21), 'delta': timedelta(days=7),
        'initial_search_cutoff': (now - timedelta(days=21)).timestamp(),
        'latest_search_cutoff': (now - timedelta(days=7)).timestamp(),
    }
    requested = _run_scheduled_search(monkeypatch, wanted_module, jobs_queue_factory, policy, queued=True)

    assert requested == [(media_id, ['fr:forced:hi'])]
    attempts = wanted_state.get_failed_attempt_pairs(media_type, media_id)
    assert ['en', now.timestamp()] in attempts
    assert any(language == 'fr:forced:hi' for language, _ in attempts)


@pytest.mark.parametrize('kind', ['movies', 'series'])
@pytest.mark.parametrize('queued', [True, False])
def test_wanted_search_records_an_attempt_only_when_the_flow_is_queued(
    kind, queued, row_factory, wanted_module, jobs_queue_factory, monkeypatch,
):
    row = row_factory(missing_languages=['en', 'fr'], failed_attempts=[])
    media_type, media_id = ('movie', row.radarrId) if kind == 'movies' else ('series', row.sonarrEpisodeId)

    _run_scheduled_search(monkeypatch, wanted_module, jobs_queue_factory, None, queued=queued)

    attempts = wanted_state.get_failed_attempt_pairs(media_type, media_id)
    assert {language for language, _ in attempts} == ({'en', 'fr'} if queued else set())


@pytest.mark.parametrize('kind', ['movies', 'series'])
def test_sync_checks_normalized_retry_windows(kind, row_factory, bind_wanted_database, monkeypatch):
    now = datetime.now()
    row = row_factory(missing_languages=['en'], failed_attempts=[
        ['en', (now - timedelta(days=30)).timestamp()], ['en', now.timestamp()],
    ])
    module = importlib.import_module('radarr.sync.movies' if kind == 'movies' else 'sonarr.sync.episodes')
    bind_wanted_database(module, kind)
    monkeypatch.setattr(module, 'get_exclusion_clause', lambda *args: [])
    policy = {
        'delay': timedelta(days=21), 'delta': timedelta(days=7),
        'initial_search_cutoff': (now - timedelta(days=21)).timestamp(),
        'latest_search_cutoff': (now - timedelta(days=7)).timestamp(),
    }
    monkeypatch.setattr(adaptive_searching, 'get_adaptive_search_policy', lambda: policy)
    monkeypatch.setattr(wanted_state, 'get_adaptive_search_policy', lambda: policy)
    kwargs = {'radarr_id': row.radarrId} if kind == 'movies' else {'episode_id': row.sonarrEpisodeId}
    assert module._is_there_missing_subtitles(**kwargs) is False
    media_type = 'movie' if kind == 'movies' else 'series'
    media_id = row.radarrId if kind == 'movies' else row.sonarrEpisodeId
    wanted_state.refresh_failed_subtitle_attempts(media_type, media_id, [])
    assert module._is_there_missing_subtitles(**kwargs) is True


@pytest.mark.parametrize('kind', ['movies', 'series'])
def test_indexer_updates_normalized_missing_languages_before_sync_checks(
    kind, row_factory, bind_wanted_database, monkeypatch,
):
    now = datetime.now()
    row = row_factory(missing_languages=['fr'], failed_attempts=[
        ['en', (now - timedelta(days=30)).timestamp()], ['en', now.timestamp()],
    ])
    indexer = importlib.import_module('subtitles.indexer.movies' if kind == 'movies' else 'subtitles.indexer.series')
    bind_wanted_database(indexer, kind)
    monkeypatch.setattr(indexer, 'get_profiles_list', lambda **kwargs: {'items': [{
        'language': 'en', 'hi': 'False', 'forced': 'False', 'audio_exclude': 'False', 'audio_only_include': 'False',
    }]})
    monkeypatch.setattr(indexer, 'get_profile_cutoff', lambda **kwargs: None)
    monkeypatch.setattr(indexer, 'event_stream', lambda **kwargs: None)
    if kind == 'movies':
        indexer.list_missing_subtitles_movies(no=row.radarrId)
        media_type, media_id = 'movie', row.radarrId
    else:
        indexer.list_missing_subtitles(epno=row.sonarrEpisodeId)
        media_type, media_id = 'series', row.sonarrEpisodeId
    assert wanted_state.get_missing_languages(media_type, media_id) == ['en']
    sync = importlib.import_module('radarr.sync.movies' if kind == 'movies' else 'sonarr.sync.episodes')
    bind_wanted_database(sync, kind)
    monkeypatch.setattr(sync, 'get_exclusion_clause', lambda *args: [])
    policy = {
        'delay': timedelta(days=21), 'delta': timedelta(days=7),
        'initial_search_cutoff': (now - timedelta(days=21)).timestamp(),
        'latest_search_cutoff': (now - timedelta(days=7)).timestamp(),
    }
    monkeypatch.setattr(adaptive_searching, 'get_adaptive_search_policy', lambda: policy)
    monkeypatch.setattr(wanted_state, 'get_adaptive_search_policy', lambda: policy)
    kwargs = {'radarr_id': media_id} if kind == 'movies' else {'episode_id': media_id}
    assert sync._is_there_missing_subtitles(**kwargs) is False


def test_retry_upsert_canonicalizes_languages_and_preserves_timestamp_bounds(
    movie_row_factory, monkeypatch,
):
    movie = movie_row_factory(failed_attempts=[['en', 10], ['en', 20]])
    for timestamp in (100, 200, 150):
        monkeypatch.setattr(wanted_state, 'datetime', SimpleNamespace(
            now=lambda: datetime.fromtimestamp(timestamp), timestamp=datetime.timestamp,
        ))
        assert wanted_state.record_failed_subtitle_attempts(
            'movie', movie.radarrId, [' EN ', 'fr:hi:forced', 'FR:FORCED:HI', '', None],
        ) is None
    assert sorted(wanted_state.get_failed_attempt_pairs('movie', movie.radarrId)) == [
        ['en', 10.0], ['en', 200.0], ['fr:forced:hi', 100.0], ['fr:forced:hi', 200.0],
    ]


def test_retry_upsert_rolls_back_all_chunks_on_failure(
    movie_row_factory, transactional_connection, monkeypatch,
):
    movie = movie_row_factory(failed_attempts=[])
    monkeypatch.setattr(wanted_state, 'FAILED_ATTEMPT_UPSERT_BATCH_SIZE', 1)
    calls = []

    def reject_second_insert(connection, cursor, statement, parameters, context, executemany):
        if statement.startswith('INSERT INTO table_failed_subtitle_attempts'):
            calls.append(statement)
            if len(calls) == 2:
                raise RuntimeError('write failed')

    event.listen(transactional_connection, 'before_cursor_execute', reject_second_insert)
    try:
        with pytest.raises(RuntimeError, match='write failed'):
            wanted_state.record_failed_subtitle_attempts('movie', movie.radarrId, ['en', 'fr'])
    finally:
        event.remove(transactional_connection, 'before_cursor_execute', reject_second_insert)
    assert wanted_state.get_failed_attempt_pairs('movie', movie.radarrId) == []


@pytest.mark.parametrize('kind', ['movies', 'series'])
def test_deleting_media_cleans_up_retries_and_skips_late_writes(
    kind, row_factory, wanted_search_tables, transactional_session,
):
    row = row_factory()
    media_type, media_id, table, id_column = (
        ('movie', row.radarrId, wanted_search_tables.movie, 'radarrId') if kind == 'movies' else
        ('series', row.sonarrEpisodeId, wanted_search_tables.episode, 'sonarrEpisodeId')
    )
    assert wanted_state.delete_media_and_wanted_search_state(media_type, table, id_column, media_id) == [media_id]
    wanted_state.record_failed_subtitle_attempts(media_type, media_id, ['en'])
    assert wanted_state.get_failed_attempt_pairs(media_type, media_id) == []
    assert wanted_state.get_missing_languages(media_type, media_id) == []
    assert transactional_session.execute(select(table.c[id_column])).all() == []


def test_bulk_retry_writes_and_deletion_respect_older_sqlite_bind_limits(
    movie_row_factory, wanted_search_tables, transactional_session, transactional_connection,
):
    movie = movie_row_factory(missing_languages=[], failed_attempts=[])
    table = wanted_search_tables.movie
    media_ids = list(range(1000, 2005))
    transactional_session.execute(insert(table), [
        dict(vars(movie), id=media_id, radarrId=media_id) for media_id in media_ids
    ])

    def check_bind_count(connection, cursor, statement, parameters, context, executemany):
        if not executemany:
            assert len(parameters) <= 999

    event.listen(transactional_connection, 'before_cursor_execute', check_bind_count)
    try:
        wanted_state.record_failed_subtitle_attempts_map('movie', {media_id: ['en'] for media_id in media_ids})
        assert len(transactional_session.execute(select(wanted_search_tables.failed_subtitle_attempts)).all()) == 1005
        assert wanted_state.delete_media_and_wanted_search_state('movie', table, 'radarrId', media_ids) == media_ids
        assert transactional_session.execute(select(wanted_search_tables.failed_subtitle_attempts)).all() == []
    finally:
        event.remove(transactional_connection, 'before_cursor_execute', check_bind_count)
