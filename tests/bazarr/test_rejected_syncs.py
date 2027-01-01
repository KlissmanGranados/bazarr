"""Rejected synchronizations are kept until they are settled, and can be retried, dismissed or blacklisted."""
import json
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

import subtitles.mass_download as mass_download
from api.episodes import episodes_subtitles
from api.movies import movies_subtitles
from api.subtitles import rejected as rejected_api
from api.subtitles import subtitles as subtitles_api
from app.database import (TableBlacklist, TableBlacklistMovie, TableEpisodesSubtitles, TableHistory,
                          TableHistoryMovie, TableMoviesSubtitles, TableRejectedSyncs)
from app.jobs_queue import JobCanceled, JobFailed
from radarr import blacklist as radarr_blacklist
from radarr import history as radarr_history
from sonarr import blacklist as sonarr_blacklist
from sonarr import history as sonarr_history
from subtitles import origin, rejected
from subtitles import sync as sync_module
from subtitles.tools import delete as delete_module

BASE = "/api/subtitles/rejected"
EPISODE, MOVIE = {"sonarr_series_id": 7, "sonarr_episode_id": 42}, {"radarr_id": 5}
OFFSET = [{"code": "offset", "value": 42.1, "limit": 30.0}]


@pytest.fixture
def db(media_records, monkeypatch):
    for module in (rejected, origin, sonarr_history, radarr_history, sonarr_blacklist, radarr_blacklist):
        monkeypatch.setattr(module, "database", media_records)
    return media_records


@pytest.fixture
def add(db, tmp_path):
    """Index a file of the episode or of the movie, with the history entry that brought it, and reject its sync."""
    def _add(name, media=EPISODE, action=1, provider="opensubtitles", subs_id="sub-1", reasons=None, on_disk=True):
        path = str(tmp_path / name)
        if on_disk:
            (tmp_path / name).write_text("1\n")
        is_episode = media is EPISODE
        ids = ({"sonarrEpisodeId": 42, "sonarrSeriesId": 7} if is_episode else {"radarrId": 5})
        db.add((TableEpisodesSubtitles if is_episode else TableMoviesSubtitles)(
            path=path, language="es", hi=False, forced=False, **ids))
        if action is not None:
            db.add((TableHistory if is_episode else TableHistoryMovie)(
                action=action, description="", language="es", provider=provider, subs_id=subs_id,
                subtitles_path=path, timestamp=datetime.now() - timedelta(days=1), **ids))
        db.commit()
        rejected.record_rejected_sync(path, "es", False, reasons or OFFSET, **media)
        return path

    return _add


@pytest.fixture
def searches(monkeypatch):
    found = []
    monkeypatch.setattr(mass_download, "episode_download_subtitles", lambda no: found.append(("episode", no)))
    monkeypatch.setattr(mass_download, "movies_download_subtitles", lambda no: found.append(("movie", no)))
    return found


@pytest.fixture
def deletion(db, monkeypatch):
    for name in ("store_subtitles", "store_subtitles_movie", "notify_sonarr", "notify_radarr"):
        monkeypatch.setattr(delete_module, name, lambda *args: None)


@pytest.fixture
def call(api_client, api_key, db):
    return lambda method, **kwargs: api_client.open(BASE, method=method, headers={"X-API-KEY": api_key}, **kwargs)


def ids():
    return [item["id"] for item in rejected.list_rejected_syncs()["data"]]


def test_lists_episodes_and_movies_with_reason_and_provider(add, call):
    episode = add("ep.es.srt")
    movie = add("m.es.srt", MOVIE, action=6, provider="gemini", subs_id=None)

    newest, oldest = call("GET").get_json()["data"]

    assert {key: oldest[key] for key in oldest if key not in ("id", "timestamp")} == {
        "type": "episode", "series_id": 7, "media_id": 42, "title": "Show", "season": 1, "episode": 2,
        "episode_title": "Pilot", "path": episode, "language": "es", "hi": False, "reasons": OFFSET,
        "provider": "opensubtitles"}
    assert (newest["type"], newest["media_id"], newest["title"], newest["path"]) == ("movie", 5, "Film", movie)
    assert newest["provider"] is None  # a translation has nothing to blacklist


def test_pages_the_list_and_says_what_is_in_all_of_it(add, call):
    paths = [add(f"ep.{number}.es.srt") for number in range(5)]
    rejected.record_failed_job("Syncing with Sonarr", OSError("refused"))

    page = call("GET", query_string={"start": 1, "length": 2}).get_json()

    assert [item["path"] for item in page["data"]] == [paths[4], paths[3]]
    everything = call("GET").get_json()
    assert len(everything["data"]) == 6
    for answer in (page, everything):
        assert (answer["total"], answer["files"], answer["last_id"]) == (6, 5, max(ids()))


def test_the_page_is_cut_by_the_database(add, db):
    from sqlalchemy import event

    for number in range(5):
        add(f"ep.{number}.es.srt")
    statements = []
    event.listen(db.get_bind(), "before_cursor_execute", lambda *args: statements.append(args[2]))
    rejected.list_rejected_syncs(start=2, length=2)
    assert any("LIMIT" in statement and "OFFSET" in statement for statement in statements)


@pytest.mark.parametrize("error,detail", [
    (OSError("refused"), "refused"), (ValueError(), "ValueError"), (OSError("x" * 900), "x" * 500),
    (OSError("GET http://sonarr/api?apikey=0123456789abcdef0123 failed"), None),
    (OSError("POST https://google/v1?key=AIza456789abcdef failed"), "POST https://google/v1?key=xxxxxxxx failed"),
    (OSError("header Bearer 456789abcdef"), "header Bearer xxxxxxxx"),
    (OSError("http://me:456789abcdef@host/"), "http://xxxxxxxx@host/")])
def test_a_failed_job_is_listed_once_with_its_error(db, call, error, detail):
    for _ in range(2):
        rejected.record_failed_job("Syncing with Sonarr", error)

    (item,) = call("GET").get_json()["data"]

    assert (item["type"], item["title"], item["path"], item["language"]) == ("job", "Syncing with Sonarr", None, None)
    assert item["reasons"][0]["code"] == "job"
    assert "456789abcdef" not in item["reasons"][0]["detail"]
    if detail:
        assert item["reasons"][0]["detail"] == detail


def test_the_reason_of_a_rejected_sync_hides_secrets_too(add):
    add("a.es.srt", reasons=[{"code": "error", "detail": "http://h?apikey=0123456789abcdef0123"}, {"code": "unknown"}])
    reasons = rejected.list_rejected_syncs()["data"][0]["reasons"]
    assert "456789abcdef" not in reasons[0]["detail"]
    assert reasons[1] == {"code": "unknown"}


def test_counts_what_an_action_would_reach_now(add, call, api_client, api_key, monkeypatch):
    monkeypatch.setattr(rejected, "_QUERY_CHUNK", 2)
    for name in ("a", "b", "c"):
        add(f"{name}.es.srt")
    rejected.record_failed_job("Some work", OSError("x"))
    job, third, second, first = ids()

    def count(**query):
        return api_client.get(f"{BASE}/count", headers={"X-API-KEY": api_key}, query_string=query)

    assert count(up_to=job).get_json() == {"total": 4, "files": 3}
    assert count(up_to=third, **{"except[]": [first]}).get_json() == {"total": 2, "files": 2}
    rejected.dismiss_rejected_syncs([second])
    assert count(up_to=job).get_json() == {"total": 3, "files": 2}
    assert count(**{"id[]": [job, second, third]}).get_json() == {"total": 2, "files": 1}
    assert count().status_code == 400
    assert api_client.get(f"{BASE}/count?up_to=1").status_code == 401


@pytest.mark.parametrize("error,listed", [(ValueError("boom"), 1), (JobFailed("no"), 1),
                                          (JobFailed("no", recorded=True), 0), (JobCanceled(), 0), (None, 0)])
def test_the_queue_records_the_jobs_that_fail(db, monkeypatch, record_failure, error, listed):
    import sys

    from app import jobs_queue as queue_module

    def work(job_id=None):
        if error:
            raise error

    monkeypatch.setitem(sys.modules, "failing_work", SimpleNamespace(work=work))
    monkeypatch.setattr(queue_module, "database", SimpleNamespace(rollback=lambda: None, remove=lambda: None))
    monkeypatch.setattr(queue_module.JobsQueue, "_record_failure", staticmethod(record_failure))
    queue = queue_module.JobsQueue()
    job = queue_module.Job(1, "Some work", "failing_work", "work", args=[], kwargs={})
    queue.jobs_running_queue.append(job)
    queue._run_job(job, reserved=True)

    assert [item["title"] for item in rejected.list_rejected_syncs()["data"]] == ["Some work"] * listed


def test_acting_on_all_leaves_out_what_was_unchecked_and_what_failed_later(add, call, tmp_path):
    for name in ("a", "b", "c"):
        add(f"{name}.es.srt")
    rejected.record_failed_job("Some work", OSError("x"))
    last_id, kept = call("GET").get_json()["last_id"], ids()[2]
    add("later.es.srt")
    later = ids()[0]

    assert call("PATCH", data={"action": "dismiss", "up_to": last_id, "except[]": [kept]}).status_code == 204

    assert ids() == [later, kept]


@pytest.mark.parametrize("action", ["retry", "delete"])
def test_acting_on_all_goes_beyond_the_page_and_skips_the_jobs(add, call, deletion, searches, monkeypatch, tmp_path,
                                                              action):
    monkeypatch.setattr(rejected, "_QUERY_CHUNK", 2)
    done = []
    monkeypatch.setattr(rejected_api, "sync_subtitles", lambda **kwargs: done.append(kwargs["srt_path"]))
    monkeypatch.setattr(rejected_api, "delete_rejected_subtitles",
                        lambda chosen, blacklist: rejected.delete_rejected_subtitles(chosen, blacklist, job_id=1))
    paths = [add(f"{number}.es.srt") for number in range(5)]
    rejected.record_failed_job("Some work", OSError("x"))

    assert call("PATCH", data={"action": action, "up_to": max(ids())}).status_code == 204

    if action == "retry":
        assert sorted(done) == paths
    else:
        assert list(tmp_path.iterdir()) == []
        assert [item["type"] for item in rejected.list_rejected_syncs()["data"]] == ["job"]


def test_requires_authentication(api_client):
    assert api_client.get(BASE).status_code == 401
    assert api_client.patch(BASE, data={"action": "delete", "id[]": [1]}).status_code == 401


def test_a_new_rejection_of_the_file_replaces_the_earlier_one(add, db):
    path = add("ep.es.srt")
    rejected.record_rejected_sync(path, "es", False, [{"code": "unknown"}], **EPISODE)

    assert [item["reasons"] for item in rejected.list_rejected_syncs()["data"]] == [[{"code": "unknown"}]]
    assert len(db.execute(select(TableRejectedSyncs.id)).all()) == 1


def test_keeps_more_than_the_job_queue_does(add):
    for number in range(25):
        add(f"ep.{number}.es.srt")
    assert len(ids()) == 25


def test_a_file_that_is_not_indexed_anymore_is_left_out(add, db):
    add("ep.es.srt")
    db.query(TableEpisodesSubtitles).delete()
    assert ids() == []


@pytest.mark.parametrize("media", [EPISODE, MOVIE])
@pytest.mark.parametrize("action", [0, 1, 5])
def test_later_history_of_the_file_settles_it(add, media, action):
    path, other = add("a.es.srt", media), add("b.es.srt", media)
    result = SimpleNamespace(message="", path="/v.mkv", language_code="es", provider=None, score=None, subs_id=None,
                             subs_path=path, matched=None, not_matched=None)
    if media is EPISODE:
        sonarr_history.history_log(action, 7, 42, result)
    else:
        radarr_history.history_log_movie(action, 5, result)

    assert [item["path"] for item in rejected.list_rejected_syncs()["data"]] == [other]


@pytest.mark.parametrize("media", [EPISODE, MOVIE])
@pytest.mark.parametrize("action,settled", [("shift_offset(h=0,m=0,s=42,ms=0)", True),
                                            ("change_FPS(from=25,to=23.976)", True), ("common", False)])
def test_correcting_the_timing_by_hand_settles_it(add, api_client, api_key, db, monkeypatch, media, action, settled):
    monkeypatch.setattr(subtitles_api, "database", db)
    monkeypatch.setattr(subtitles_api, "subtitles_apply_mods", lambda **kwargs: kwargs["subtitle_path"])
    monkeypatch.setattr(subtitles_api, "postprocess_subtitles", lambda *args: None)
    path = add("x.es.srt", media)
    is_episode = media is EPISODE

    response = api_client.patch("/api/subtitles", query_string={"action": action}, headers={"X-API-KEY": api_key},
                                data={"language": "es", "path": path, "type": "episode" if is_episode else "movie",
                                      "id": 42 if is_episode else 5})

    assert response.status_code == 204
    assert (ids() == []) is settled


def test_an_id_never_names_another_file_later(add, call, deletion, searches, tmp_path):
    add("a.es.srt")
    chosen = ids()
    rejected.dismiss_rejected_syncs(chosen)  # settled while the confirmation was open
    add("b.es.srt")

    rejected.delete_rejected_subtitles(chosen, blacklist=True, job_id=1)

    assert (tmp_path / "b.es.srt").exists()
    assert len(ids()) == 1


def test_dismiss_only_forgets_the_chosen_ones(add, call, tmp_path):
    add("a.es.srt")
    other = add("b.es.srt")
    chosen = ids()[1]

    assert call("PATCH", data={"action": "dismiss", "id[]": [chosen]}).status_code == 204

    assert [item["path"] for item in rejected.list_rejected_syncs()["data"]] == [other]
    assert (tmp_path / "a.es.srt").exists()


@pytest.mark.parametrize("data", [{"action": "delete"}, {"action": "nope", "id[]": [1]}, {"id[]": [1]},
                                  {"action": "delete", "id[]": [1], "up_to": 5},
                                  {"action": "delete", "except[]": [1]}, {"action": "delete", "up_to": 0},
                                  {"action": "delete", "up_to": 2 ** 70}, {"action": "delete", "id[]": [2 ** 70]}])
def test_rejects_invalid_requests(call, data):
    assert call("PATCH", data=data).status_code == 400


def test_retry_queues_a_sync_with_the_current_settings(add, call, monkeypatch):
    queued = []
    monkeypatch.setattr(rejected_api, "sync_subtitles", lambda **kwargs: queued.append(kwargs))
    monkeypatch.setitem(rejected_api.settings.subsync, "max_offset_seconds", 120)
    path = add("m.es.srt", MOVIE)

    assert call("PATCH", data={"action": "retry", "id[]": ids()}).status_code == 204

    assert len(queued) == 1
    assert {key: queued[0][key] for key in ("srt_path", "radarr_id", "max_offset_seconds", "force_sync")} == {
        "srt_path": path, "radarr_id": 5, "max_offset_seconds": "120", "force_sync": True}
    assert len(ids()) == 1  # it stays until the new sync says something


@pytest.mark.parametrize("extra,expected", [({}, False), ({"blacklist": "false"}, False), ({"blacklist": "true"}, True)])
def test_delete_runs_as_a_job_and_blacklists_only_when_asked(add, call, monkeypatch, tmp_path, extra, expected):
    queued = []
    monkeypatch.setattr(rejected_api, "delete_rejected_subtitles", lambda *args, **kwargs: queued.append((args, kwargs)))
    add("ep.es.srt")

    assert call("PATCH", data={"action": "delete", "id[]": ids(), **extra}).status_code == 204

    assert queued == [((ids(),), {"blacklist": expected})]
    assert (tmp_path / "ep.es.srt").exists()


def test_deleting_queues_the_work(add, monkeypatch, tmp_path):
    jobs = []
    monkeypatch.setattr(rejected.jobs_queue, "add_job_from_function", lambda *args, **kwargs: jobs.append(args))
    add("ep.es.srt")

    rejected.delete_rejected_subtitles(ids(), blacklist=True)

    assert len(jobs) == 1
    assert (tmp_path / "ep.es.srt").exists()


def test_delete_without_blacklisting_only_deletes(add, db, deletion, searches, tmp_path):
    add("ep.es.srt")

    rejected.delete_rejected_subtitles(ids(), job_id=1)

    assert list(tmp_path.iterdir()) == []
    assert db.execute(select(TableBlacklist.id)).all() == []
    assert searches == []


@pytest.mark.parametrize("media", [EPISODE, MOVIE])
@pytest.mark.parametrize("extra,listed", [({}, 0), ({"blacklist": "false"}, 0), ({"blacklist": "true"}, 1)])
def test_deleting_any_subtitle_blacklists_it_only_when_asked(add, db, deletion, searches, api_client, api_key,
                                                             monkeypatch, tmp_path, media, extra, listed):
    is_episode = media is EPISODE
    monkeypatch.setattr(episodes_subtitles if is_episode else movies_subtitles, "database", db)
    path = add("x.es.srt", media)
    where = "/api/episodes/subtitles?seriesid=7&episodeid=42" if is_episode else "/api/movies/subtitles?radarrid=5"

    response = api_client.delete(where, headers={"X-API-KEY": api_key},
                                 data={"language": "es", "forced": "false", "hi": "false", "path": path, **extra})

    assert response.status_code == 204
    assert list(tmp_path.iterdir()) == []
    table = TableBlacklist if is_episode else TableBlacklistMovie
    assert db.execute(select(table.provider, table.subs_id)).all() == [("opensubtitles", "sub-1")] * listed
    assert searches == [("episode", 42) if is_episode else ("movie", 5)] * listed
    assert ids() == []


@pytest.mark.parametrize("media,where", [(EPISODE, "episodes"), (MOVIE, "movies")])
def test_an_entry_can_be_taken_off_the_blacklist(db, api_client, api_key, media, where):
    for subs_id in ("wrong", "right"):
        if media is EPISODE:
            sonarr_blacklist.blacklist_log(7, 42, "opensubtitles", subs_id, "es")
        else:
            radarr_blacklist.blacklist_log_movie(5, "opensubtitles", subs_id, "es")

    response = api_client.delete(f"/api/{where}/blacklist", headers={"X-API-KEY": api_key},
                                 data={"provider": "opensubtitles", "subs_id": "wrong"})

    assert response.status_code in (200, 204)  # the movies endpoint answers 200
    left = sonarr_blacklist.get_blacklist() if media is EPISODE else radarr_blacklist.get_blacklist_movie()
    assert left == [("opensubtitles", "right")]


def test_delete_blacklists_what_a_provider_delivered_and_searches_once_per_media(add, db, deletion, searches, tmp_path):
    add("a.es.srt", subs_id="a")
    add("b.es.srt", subs_id="b")
    add("m.es.srt", MOVIE, subs_id="m")
    kept = add("kept.es.srt", subs_id="kept")
    chosen = [item["id"] for item in rejected.list_rejected_syncs()["data"] if item["path"] != kept]

    rejected.delete_rejected_subtitles(chosen, blacklist=True, job_id=1)

    assert sorted(file.name for file in tmp_path.iterdir()) == ["kept.es.srt"]
    assert sorted(db.execute(select(TableBlacklist.provider, TableBlacklist.subs_id, TableBlacklist.language,
                                    TableBlacklist.sonarr_episode_id)).all()) == [
        ("opensubtitles", "a", "es", 42), ("opensubtitles", "b", "es", 42)]
    assert db.execute(select(TableBlacklistMovie.provider, TableBlacklistMovie.subs_id,
                             TableBlacklistMovie.radarr_id)).all() == [("opensubtitles", "m", 5)]
    assert sorted(searches) == [("episode", 42), ("movie", 5)]
    assert [item["path"] for item in rejected.list_rejected_syncs()["data"]] == [kept]


@pytest.mark.parametrize("action,provider,subs_id", [
    (6, "gemini", None), (8, "whisperai", "x"), (1, "whisperai", "x"), (1, "embeddedsubtitles", "x"),
    (4, "manual", None), (None, None, None)])
def test_delete_without_a_provider_subtitle_only_deletes(add, db, deletion, searches, tmp_path, action, provider,
                                                         subs_id):
    add("ep.es.srt", action=action, provider=provider, subs_id=subs_id)

    rejected.delete_rejected_subtitles(ids(), blacklist=True, job_id=1)

    assert list(tmp_path.iterdir()) == []
    assert db.execute(select(TableBlacklist.id)).all() == []
    assert searches == []
    assert ids() == []


def test_a_file_that_cannot_be_deleted_is_not_blacklisted(add, db, deletion, searches, caplog):
    add("ep.es.srt", on_disk=False)

    rejected.delete_rejected_subtitles(ids(), blacklist=True, job_id=1)

    assert db.execute(select(TableBlacklist.id)).all() == []
    assert searches == []
    assert len(ids()) == 1


def test_a_failed_search_does_not_stop_the_others(add, deletion, searches, monkeypatch):
    def unreadable(no):
        raise OSError("video not found")

    monkeypatch.setattr(mass_download, "episode_download_subtitles", unreadable)
    add("m.es.srt", MOVIE)
    add("ep.es.srt")

    rejected.delete_rejected_subtitles(ids(), blacklist=True, job_id=1)

    assert searches == [("movie", 5)]


class Engine:
    sync_result = {"sync_was_successful": False}
    error = None
    rejections = OFFSET

    def sync(self, **kwargs):
        pass


def _sync(**kwargs):
    return sync_module.sync_subtitles(video_path="/tv/show/ep.mkv", srt_path="/tv/show/ep.es.srt", srt_lang="es:hi",
                                      forced=False, hi=False, percent_score=0, job_id=3, force_sync=True, **EPISODE,
                                      **kwargs)


@pytest.fixture
def engine(db, monkeypatch):
    instance = Engine()
    monkeypatch.setattr(sync_module, "_create_subsyncer", lambda: instance)
    return instance


def _recorded(db):
    return [(row.path, row.language, row.hi, json.loads(row.reasons)) for row in db.query(TableRejectedSyncs)]


def test_a_flow_sync_records_the_rejection_and_goes_on(engine, db, monkeypatch):
    monkeypatch.setattr(sync_module.jobs_queue, "get_job",
                        lambda job_id: SimpleNamespace(func="run_pipeline_sync_stage"))

    assert _sync() is False
    assert _recorded(db) == [("/tv/show/ep.es.srt", "es", True, OFFSET)]


def test_a_sync_job_that_is_rejected_does_not_end_as_completed(engine, db, monkeypatch):
    monkeypatch.setattr(sync_module.jobs_queue, "get_job", lambda job_id: SimpleNamespace(func="sync_subtitles"))
    called = []

    with pytest.raises(JobFailed):
        _sync(callback=lambda: called.append(True))

    assert called == [True]
    assert len(_recorded(db)) == 1


@pytest.mark.parametrize("error,rejections,expected", [
    (RuntimeError("FFmpeg not found"), [], [{"code": "error", "detail": "FFmpeg not found"}]),
    (None, [], [{"code": "unknown"}])])
def test_records_what_failed(engine, db, error, rejections, expected):
    engine.error, engine.rejections = error, rejections
    _sync()
    assert _recorded(db)[0][3] == expected


def test_a_successful_sync_records_nothing(engine, db):
    engine.sync_result = {"sync_was_successful": True}
    assert _sync() is True
    assert _recorded(db) == []


def test_worker_reports_the_measures_ffsubsync_rejects():
    from ffsubsync import ffsubsync as module
    from subtitles.tools.subsync_worker import _collect_rejections

    fake = SimpleNamespace(assess_alignment_quality=module.assess_alignment_quality)
    rejections = _collect_rejections(fake)
    limits = {"min_score": 0.0, "max_offset_seconds": 30.0, "max_framerate_deviation": 0.1}

    assert fake.assess_alignment_quality(10, -5, 1.0, **limits) == []
    assert rejections == []
    assert len(fake.assess_alignment_quality(-1, -42.123, 1.25, **limits)) == 3
    assert rejections == [{"code": "score", "value": -1.0, "limit": 0.0},
                          {"code": "offset", "value": -42.123, "limit": 30.0},
                          {"code": "framerate", "value": 0.25, "limit": 0.1}]


def test_migration_matches_the_model():
    import importlib.util
    import os

    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    versions = os.path.join(os.path.dirname(__file__), "..", "..", "migrations", "versions")
    with sa.create_engine("sqlite://").connect() as connection, \
            Operations.context(MigrationContext.configure(connection)):
        for name in ("a7c3e9d15b82", "f4d1b7e9a362"):
            spec = importlib.util.spec_from_file_location(name, os.path.join(versions, f"{name}_.py"))
            migration = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(migration)
            migration.upgrade()
            migration.upgrade()  # init_db may already have done it from the model
        created = connection.execute(sa.text("select sql from sqlite_master where name = 'table_rejected_syncs'"))
        assert "AUTOINCREMENT" in created.scalar()
        inspector = sa.inspect(connection)
        columns = {(c["name"], c["nullable"]) for c in inspector.get_columns("table_rejected_syncs")}
        keys = {(k["constrained_columns"][0], k["options"].get("ondelete"))
                for k in inspector.get_foreign_keys("table_rejected_syncs")}
    assert columns == {(c.name, c.nullable) for c in TableRejectedSyncs.__table__.columns}
    assert keys == {(k.parent.name, k.ondelete) for k in TableRejectedSyncs.__table__.foreign_keys}
