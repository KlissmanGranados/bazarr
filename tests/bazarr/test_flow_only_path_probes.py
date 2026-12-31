# coding=utf-8
"""Verifier probes for the removal of the classic mode (S1, D3)."""
import sys
import threading
from types import SimpleNamespace

import pytest

from app.config import settings
from app.database import TableMovies, database, delete, insert
from app.jobs_queue import jobs_queue
from subtitles.tools import pipeline

from tests.bazarr.test_flow_engine import flow  # noqa: F401  (fixture)

MOVIE_ID = 62101


@pytest.fixture
def movie(monkeypatch):
    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))
    enqueued = []
    monkeypatch.setattr('subtitles.wanted_state.get_missing_languages', lambda _t, _id: ['es'])
    monkeypatch.setattr(pipeline, 'enqueue_subtitle_pipeline', lambda **kw: enqueued.append(kw['media_id']) or 1)
    database.execute(delete(TableMovies).where(TableMovies.radarrId == MOVIE_ID))

    def add(monitored='True', tags='[]'):
        database.execute(insert(TableMovies).values(
            radarrId=MOVIE_ID, movie_file_id=62102, title='Excluded', path='/movies/Excluded Probe.mkv',
            tmdbId=621010, monitored=monitored, tags=tags))

    yield SimpleNamespace(add=add, enqueued=enqueued)
    database.execute(delete(TableMovies).where(TableMovies.radarrId == MOVIE_ID))


@pytest.mark.parametrize('monitored, tags', [('False', '[]'), ('True', "['skip']")])
def test_search_missing_keeps_the_exclusion_settings(movie, monkeypatch, monitored, tags):
    from subtitles.mass_download import movies_download_subtitles

    monkeypatch.setitem(settings.radarr, 'only_monitored', True)
    monkeypatch.setitem(settings.radarr, 'excluded_tags', ['skip'])
    movie.add(monitored=monitored, tags=tags)

    movies_download_subtitles(MOVIE_ID)

    assert movie.enqueued == []


def test_a_hearing_impaired_target_is_searched_next_to_a_plain_subtitle(flow):  # noqa: F811
    flow.write('es.srt')

    flow.run(targets=('es:hi',))

    assert flow.online_calls == ['es']


def test_a_forced_subtitle_does_not_satisfy_a_full_target(flow):  # noqa: F811
    flow.write('es.forced.srt')

    flow.run(targets=('es',))

    assert ('online', 'es') in flow.calls


def test_a_full_subtitle_does_not_satisfy_a_forced_target(flow):  # noqa: F811
    flow.write('es.srt')

    flow.run(targets=('es:forced',))

    assert flow.calls == [('online', 'es', 'forced')]
    assert flow.outcome['status'] == 'no_result'


@pytest.fixture
def queue(flow, monkeypatch):  # noqa: F811
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue',
                        type(jobs_queue).feed_jobs_pending_queue.__get__(jobs_queue))
    monkeypatch.setattr('app.jobs_queue.event_stream', lambda **_kw: None)
    monkeypatch.setattr('app.jobs_queue.database', SimpleNamespace(remove=lambda: None))
    jobs_queue.jobs_pending_queue.clear()
    jobs_queue.jobs_running_queue.clear()
    yield flow
    jobs_queue.jobs_pending_queue.clear()
    jobs_queue.jobs_running_queue.clear()


def _active():
    jobs = list(jobs_queue.jobs_pending_queue) + list(jobs_queue.jobs_running_queue)
    return [job for job in jobs if job.media_key == ('episode', 1)]


def _pump():
    while job := jobs_queue._reserve_next_runnable_job():
        jobs_queue._run_job(job, reserved=True)
        assert len(_active()) <= 1


def test_forced_targets_keep_one_job_per_media_through_the_handoffs(queue):
    pipeline.enqueue_for_languages('episode', 1, ['es', 'es:forced'])
    assert not pipeline.enqueue_for_languages('episode', 1, ['es'], trigger='wanted')

    _pump()

    assert _active() == []
    assert ('online', 'es', 'forced') in queue.calls
    assert ('translate', 'ja', 'es') in queue.calls


def test_canceling_a_flow_with_forced_targets_leaves_nothing_queued(queue, monkeypatch):
    def cancel(**_kw):
        for job in list(jobs_queue.jobs_running_queue):
            jobs_queue.cancel_running_job(job.job_id)
        return queue.transcription

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', cancel)
    pipeline.enqueue_for_languages('episode', 1, ['es', 'es:forced'])

    _pump()

    assert _active() == []


def test_simultaneous_triggers_enqueue_one_job(queue):
    results, barrier = [], threading.Barrier(8)

    def trigger():
        barrier.wait()
        results.append(pipeline.enqueue_for_languages('episode', 1, ['es'], trigger='wanted'))

    threads = [threading.Thread(target=trigger) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert results.count(True) == 1 and len(_active()) == 1


@pytest.mark.parametrize('media_type', ['episode', 'movie'])
def test_a_flow_download_is_indexed_and_recorded_in_history(monkeypatch, media_type):
    calls = []
    monkeypatch.setattr('subtitles.indexer.series.store_subtitles', lambda i: calls.append(('index', i)))
    monkeypatch.setattr('subtitles.indexer.movies.store_subtitles_movie', lambda i: calls.append(('index', i)))
    monkeypatch.setattr('sonarr.history.history_log', lambda *a: calls.append(('history', a[0], a[2])))
    monkeypatch.setattr('radarr.history.history_log_movie', lambda *a: calls.append(('history', a[0], a[1])))
    monkeypatch.setattr('app.database.database',
                        SimpleNamespace(execute=lambda _s: SimpleNamespace(
                            first=lambda: SimpleNamespace(sonarrSeriesId=3))))

    pipeline._index_media_subtitles(media_type, 5, object())

    assert calls == [('index', 5), ('history', 1, 5)]
