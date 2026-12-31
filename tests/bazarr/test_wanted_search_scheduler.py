import sqlite3
import time
from datetime import timedelta

import pytest
from sqlalchemy import select

import subtitles.wanted_state as wanted_state
from subtitles.tools import pipeline


def _no_exclusions(media_type):
    return []


@pytest.fixture
def flow_requests(monkeypatch):
    """(media id, due languages) of every flow run the scheduled search asks for."""
    requests = []
    monkeypatch.setattr(pipeline, "enqueue_for_languages",
                        lambda media_type, media_id, languages, trigger="search": requests.append(
                            (media_id, list(languages))) or True)
    return requests


@pytest.mark.parametrize("kind", ["movies", "series"])
def test_scheduled_search_asks_the_flow_for_the_due_languages(
    monkeypatch, wanted_module, row_factory, jobs_queue_factory, wanted_search_job, flow_requests, kind
):
    now = time.time()
    day = 24 * 60 * 60
    row = row_factory(missing_languages=["en", "fr:forced"],
                      failed_attempts=[("en", now - 30 * day), ("en", now - 2 * day)])
    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory())
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)
    policy = {"delay": timedelta(days=21), "delta": timedelta(days=7),
              "initial_search_cutoff": now - 21 * day, "latest_search_cutoff": now - 7 * day}
    monkeypatch.setattr(wanted_module, "get_adaptive_search_policy", lambda: policy)

    wanted_search_job(job_id="job")

    key = row.radarrId if kind == "movies" else row.sonarrEpisodeId
    assert flow_requests == [(key, ["fr:forced"])]


@pytest.mark.skipif(not hasattr(sqlite3.Connection, "setlimit"), reason="requires SQLite connection limits")
@pytest.mark.parametrize("kind", ["movies", "series"])
def test_scheduled_search_bounds_detail_queries_for_legacy_sqlite(
    kind,
    monkeypatch,
    wanted_module,
    row_factory,
    jobs_queue_factory,
    transactional_connection,
    flow_requests,
):
    raw_connection = transactional_connection.connection.driver_connection
    previous_limit = raw_connection.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER)
    raw_connection.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 999)

    for media_id in range(1, 1001):
        overrides = {"radarrId": media_id} if kind == "movies" else {
            "sonarrEpisodeId": media_id,
            "episode": media_id,
        }
        row_factory(**overrides, missing_languages=["en"], failed_attempts=[])

    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory())
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)

    try:
        if kind == "movies":
            wanted_module._run_wanted_search_missing_subtitles_movies("job", {})
        else:
            wanted_module._run_wanted_search_missing_subtitles_series("job", {})
    finally:
        raw_connection.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, previous_limit)


@pytest.mark.parametrize("kind", ["movies", "series"])
def test_scheduled_search_filters_excluded_media_before_pagination(
    kind, monkeypatch, wanted_module, row_factory, jobs_queue_factory, wanted_search_job, flow_requests
):
    table = wanted_module.TableMovies if kind == "movies" else wanted_module.TableEpisodes
    batches = []
    for media_id in range(1, 302):
        overrides = {"radarrId": media_id} if kind == "movies" else {
            "sonarrEpisodeId": media_id,
            "episode": media_id,
        }
        row_factory(**overrides, missing_languages=["en"], failed_attempts=[], monitored=media_id == 301)

    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory())
    monkeypatch.setattr(wanted_module, "get_adaptive_search_policy", lambda: None)
    monkeypatch.setattr(wanted_state, "get_adaptive_search_policy", lambda: None)
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", lambda media_type: [table.monitored.is_(True)])

    original_iterator = wanted_module.iter_due_missing_languages_maps

    def capture_batches(*args, **kwargs):
        for batch in original_iterator(*args, **kwargs):
            batches.extend(batch)
            yield batch

    monkeypatch.setattr(wanted_module, "iter_due_missing_languages_maps", capture_batches)
    wanted_search_job(job_id="job")

    assert flow_requests == [(301, ["en"])]
    assert batches == [301]


@pytest.mark.parametrize("kind", ["movies", "series"])
def test_scheduled_search_keeps_each_attempt_time(
    kind, monkeypatch, wanted_module, row_factory, jobs_queue_factory, wanted_search_job, wanted_search_tables
):
    from datetime import datetime

    for media_id in range(1, 4):
        overrides = {"radarrId": media_id} if kind == "movies" else {
            "sonarrEpisodeId": media_id,
            "episode": media_id,
        }
        row_factory(**overrides, missing_languages=["en"], failed_attempts=[])

    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory())
    monkeypatch.setattr(wanted_module, "get_adaptive_search_policy", lambda: None)
    monkeypatch.setattr(wanted_state, "get_adaptive_search_policy", lambda: None)
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)
    clock = [1000.0]
    enqueued_at = []

    class Clock:
        timestamp = staticmethod(datetime.timestamp)

        @staticmethod
        def now():
            return datetime.fromtimestamp(clock[0])

    def enqueue(*args, **kwargs):
        clock[0] += 60
        enqueued_at.append(clock[0])
        return True

    monkeypatch.setattr(wanted_state, "datetime", Clock)
    monkeypatch.setattr(wanted_module.time, "time", lambda: clock[0])
    monkeypatch.setattr(pipeline, "enqueue_for_languages", enqueue)
    wanted_search_job(job_id="job")

    attempts = wanted_search_tables.failed_subtitle_attempts
    persisted = wanted_module.database.execute(
        select(attempts.c.latest_attempt_at).order_by(attempts.c.media_id)
    ).scalars().all()
    assert enqueued_at == [1060.0, 1120.0, 1180.0]
    assert persisted == enqueued_at


@pytest.mark.parametrize("kind", ["movies", "series"])
def test_wanted_search_marks_empty_run_complete(monkeypatch, wanted_module, jobs_queue_factory, kind):
    progress_updates = []

    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory(progress_updates=progress_updates))
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)

    if kind == "movies":
        wanted_module.wanted_search_missing_subtitles_movies(job_id="job")
    else:
        wanted_module.wanted_search_missing_subtitles_series(job_id="job")

    assert any(update.get("progress_value") == "max" for update in progress_updates)
    assert progress_updates[-1]["progress_message"] == "Search completed"


@pytest.mark.parametrize("kind", ["movies", "series"])
def test_wanted_search_completes_with_empty_list(monkeypatch, wanted_module, jobs_queue_factory, kind):
    names = []

    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory(names=names))
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)

    expected_name = (
        "Searched for missing movies subtitles"
        if kind == "movies"
        else "Searched for missing series subtitles"
    )
    if kind == "movies":
        wanted_module.wanted_search_missing_subtitles_movies(job_id="job")
    else:
        wanted_module.wanted_search_missing_subtitles_series(job_id="job")
    assert names == [expected_name]


@pytest.mark.parametrize("bad_value", [None, "1", "x", 1.5])
def test_wanted_series_scheduled_search_handles_noninteger_episode_numbers(
    monkeypatch, bad_value, wanted_module, jobs_queue_factory, row_factory, flow_requests
):
    progress = []
    row_factory(
        sonarrEpisodeId=101,
        sonarrSeriesId=3,
        title="Series",
        season=bad_value,
        episode=bad_value,
        episodeTitle="Pilot",
        monitored=True,
        missing_languages=["en"],
    )

    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory(progress_updates=progress))
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)

    wanted_module.wanted_search_missing_subtitles_series(job_id="job")

    assert flow_requests == [(101, ["en"])]
    assert any("progress_message" in update for update in progress)


@pytest.mark.parametrize("kind", ["movies", "series"])
def test_completed_failures_are_saved_when_later_search_raises(
    monkeypatch,
    wanted_module,
    wanted_search_job,
    row_factory,
    jobs_queue_factory,
    wanted_search_tables,
    transactional_session,
    kind,
):
    first = row_factory(missing_languages=["en"], failed_attempts=[])
    second = row_factory(
        **({"radarrId": 20} if kind == "movies" else {"sonarrEpisodeId": 20, "episode": 2}),
        missing_languages=["en"],
        failed_attempts=[],
    )
    id_attr = "radarrId" if kind == "movies" else "sonarrEpisodeId"
    media_type = "movie" if kind == "movies" else "series"
    media_table = wanted_module.TableMovies if kind == "movies" else wanted_module.TableEpisodes
    monkeypatch.setattr(
        wanted_state,
        "TableMovies" if kind == "movies" else "TableEpisodes",
        media_table,
    )
    calls = []

    def enqueue(_media_type, media_id, _languages, **_kwargs):
        calls.append(media_id)
        if media_id == getattr(second, id_attr):
            raise RuntimeError("later search failed")
        return True

    monkeypatch.setattr(pipeline, "enqueue_for_languages", enqueue)
    monkeypatch.setattr(wanted_module, "get_exclusion_clause", _no_exclusions)
    monkeypatch.setattr(wanted_module, "jobs_queue", jobs_queue_factory())

    with pytest.raises(RuntimeError, match="later search failed"):
        wanted_search_job(job_id="job")

    assert calls == [getattr(first, id_attr), getattr(second, id_attr)]
    media_id = getattr(first, id_attr)
    attempts = wanted_search_tables.failed_subtitle_attempts
    saved_languages = transactional_session.execute(
        select(attempts.c.language)
        .where(attempts.c.media_type == media_type)
        .where(attempts.c.media_id == media_id)
    ).scalars().all()
    assert saved_languages == ["en"]
    window = transactional_session.execute(
        select(attempts.c.initial_attempt_at, attempts.c.latest_attempt_at)
        .where(attempts.c.media_type == media_type)
        .where(attempts.c.media_id == media_id)
    ).one()
    assert window.initial_attempt_at == window.latest_attempt_at
