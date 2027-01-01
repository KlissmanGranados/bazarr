# -*- coding: utf-8 -*-
"""Event catalog, payload, variables, destinations storage, migration and delivery."""
import importlib.util
import json
import logging
import os
import re
import threading

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.events import EVENTS, Event, deliver, emit, flush, repository
from app.events.adapters import ADAPTERS

EPISODE_PATH = "/media/TV/Show {tmdb-12345}/Season 01/Show S01E02.mkv"
SUBTITLE_PATH = "/media/TV/Show {tmdb-12345}/Season 01/Show S01E02.en.srt"


@pytest.fixture
def db(memory_session, monkeypatch):
    monkeypatch.setattr(repository, "database", memory_session)
    return memory_session


@pytest.fixture
def sent(monkeypatch):
    """Record what each destination receives instead of using the network."""
    calls = []
    for adapter in ADAPTERS.values():
        monkeypatch.setattr(adapter, "send", lambda config, event: calls.append((config["url"], event.name)))
    return calls


def make_event(name="subtitle.downloaded", **kwargs):
    values = dict(media_type="episode", series_id=7, episode_id=42, title="Show - S01E02", language="en",
                  video_path=EPISODE_PATH, subtitle_path=SUBTITLE_PATH, service="opensubtitles", score=91.5)
    values.update(kwargs)
    return Event(name, **values)


def add(name="hook", kind="webhook", url="http://hook.local/a", events=("subtitle.downloaded",), **kwargs):
    return repository.create_destination(kind=kind, name=name, config={"url": url}, events=list(events), **kwargs)


def test_catalog_ids_and_media_flags():
    assert list(EVENTS) == [
        "subtitle.downloaded", "subtitle.upgraded", "subtitle.translated", "subtitle.generated",
        "subtitle.extracted", "subtitle.uploaded", "subtitle.modified", "subtitle.deleted", "flow.no_result",
        "step.failed", "service.unavailable", "queue.finished", "import.nothing_missing"]
    for event_id, definition in EVENTS.items():
        assert definition.label and definition.description
        assert definition.media_server is event_id.startswith("subtitle.")
    assert [i for i, d in EVENTS.items() if not d.about_media] == ["service.unavailable", "queue.finished"]


def test_payload_has_stable_keys_and_full_paths():
    payload = make_event().payload()

    assert json.loads(json.dumps(payload)) == payload
    assert set(payload) == {"event", "time", "media_type", "title", "message", "series_id", "episode_id",
                            "radarr_id", "language", "hi", "forced", "directory", "video_path",
                            "subtitle_path", "service", "score", "manual", "extra"}
    assert payload["media_type"] == "episode"
    assert payload["directory"] == os.path.dirname(EPISODE_PATH)
    assert payload["video_path"] == EPISODE_PATH
    assert payload["subtitle_path"] == SUBTITLE_PATH


def test_payload_without_subtitle_keeps_null_subtitle_path():
    payload = make_event("flow.no_result", subtitle_path=None).payload()

    assert "subtitle_path" in payload and payload["subtitle_path"] is None


def test_variables_reuse_the_command_placeholder_names():
    from utilities.post_processing import pp_replace

    # an upload command gets the language with its modifier
    variables = make_event("subtitle.uploaded", hi=True, language_name="English", language_code3="eng").variables()
    names = ["directory", "episode", "episode_name", "subtitles", "subtitles_language",
             "subtitles_language_code2", "subtitles_language_code3", "subtitles_language_code2_dot",
             "subtitles_language_code3_dot", "episode_language", "episode_language_code2",
             "episode_language_code3", "score", "subtitle_id", "provider", "uploader", "release_info",
             "series_id", "episode_id"]

    assert set(names) | {"event", "media_type", "title", "message"} == set(variables)
    # the three path variables receive exactly what the command placeholders receive
    command = pp_replace("{{directory}} {{episode}} {{subtitles}}", EPISODE_PATH, SUBTITLE_PATH, *[None] * 13)
    assert command == [variables["directory"], variables["episode"], variables["subtitles"]]
    assert variables["episode_name"] == "Show S01E02"
    assert variables["subtitles_language"] == "English HI"
    assert variables["subtitles_language_code2"] == "en:hi"
    assert variables["subtitles_language_code2_dot"] == "en.hi"
    assert variables["subtitles_language_code3"] == "eng:hi"
    assert variables["provider"] == "opensubtitles"
    assert variables["episode_id"] == "42"
    assert variables["uploader"] == ""


def test_movie_episode_id_variable_is_the_radarr_id():
    event = make_event(media_type="movie", series_id=None, episode_id=None, radarr_id=5)

    assert event.variables()["episode_id"] == "5"
    assert event.variables()["series_id"] == ""


@pytest.mark.parametrize("name", list(EVENTS))
def test_every_event_has_a_default_message(name):
    assert make_event(name).payload()["message"].strip()


def test_given_message_wins_over_default():
    assert make_event(message="ready made").payload()["message"] == "ready made"


def test_create_list_update_delete(db):
    created = add()

    assert created["id"] and created["enabled"] is True
    assert created["config"] == {"url": "http://hook.local/a"}
    assert repository.list_destinations() == [created]
    updated = repository.update_destination(created["id"], {"name": "renamed", "enabled": False})
    assert (updated["name"], updated["enabled"], updated["events"]) == ("renamed", False, ["subtitle.downloaded"])
    assert repository.get_destination(created["id"]) == updated
    assert repository.delete_destination(created["id"]) is True
    assert repository.list_destinations() == []
    assert repository.delete_destination(created["id"]) is False
    assert repository.update_destination(created["id"], {"name": "x"}) is None


@pytest.mark.parametrize("values", [
    {"kind": "nope", "config": {"url": "http://a"}},
    {"kind": "webhook", "config": {}},
    {"kind": "webhook", "config": {"url": "ftp://a"}},
    {"kind": "webhook", "config": {"url": "http://a", "method": "TRACE"}},
    {"kind": "webhook", "config": {"url": "http://a", "headers": ["x"]}},
    {"kind": "webhook", "config": {"url": "http://a", "body": 1}},
    {"kind": "apprise", "config": {"url": " "}},
    {"kind": "autoscan", "config": {}},
    {"kind": "autoscan", "config": {"url": "http://a", "password": 1}},
    {"kind": "webhook", "config": {"url": "http://a"}, "events": ["subtitle.nope"]},
    {"kind": "autoscan", "config": {"url": "http://a"}, "events": ["queue.finished"]},
    {"kind": "webhook", "config": {"url": "http://a"}, "name": " "},
    {"kind": "webhook", "config": {"url": "http://a"}, "enabled": "yes"},
])
def test_invalid_destination_is_not_stored(db, values):
    values = {"name": "n", "events": ["subtitle.downloaded"], **values}

    with pytest.raises(ValueError):
        repository.create_destination(**values)
    assert repository.list_destinations() == []


def test_invalid_update_keeps_the_stored_row(db):
    created = add(kind="autoscan")

    with pytest.raises(ValueError):
        repository.update_destination(created["id"], {"events": ["queue.finished"]})
    assert repository.get_destination(created["id"]) == created


def test_migration_creates_an_empty_table_and_is_the_only_head():
    path = os.path.join(os.path.dirname(__file__), "..", "..", "migrations", "versions")
    revisions = {}  # revision -> (down revision, file); read as text, some old migrations need Alembic to import
    for filename in os.listdir(path):
        if filename.endswith(".py"):
            with open(os.path.join(path, filename), encoding="utf-8") as handle:
                source = handle.read()
            revision, down = (re.search(rf"^{name} = (.+)$", source, re.M)[1].strip("'\"")
                              for name in ("revision", "down_revision"))
            revisions[revision] = (down, os.path.join(path, filename))
    heads = set(revisions) - {down for down, _ in revisions.values()}
    assert len(heads) == 1
    spec = importlib.util.spec_from_file_location("events_migration", revisions["d4a8f6c2e915"][1])
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    engine = sa.create_engine("sqlite://")
    with engine.connect() as connection, Operations.context(MigrationContext.configure(connection)):
        migration.upgrade()
        migration.upgrade()  # init_db may already have created the table
        columns = {c["name"] for c in sa.inspect(connection).get_columns("table_destinations")}
        assert connection.execute(sa.text("select count(*) from table_destinations")).scalar() == 0
    from app.database import TableDestinations
    assert columns == {c.name for c in TableDestinations.__table__.columns}


def test_only_enabled_subscribed_applicable_destinations_receive(db, sent):
    add("yes", url="http://yes")
    add("disabled", url="http://disabled", enabled=False)
    add("other event", url="http://other", events=["subtitle.deleted"])
    add("scan", kind="autoscan", url="http://scan")
    add("scan without directory", kind="autoscan", url="http://nodir")

    deliver(make_event())
    assert sorted(url for url, _ in sent) == ["http://nodir", "http://scan", "http://yes"]

    sent.clear()
    deliver(make_event(video_path=None, subtitle_path=None))
    assert [url for url, _ in sent] == ["http://yes"]


def test_stored_row_subscribed_to_a_non_applicable_event_is_skipped(db, sent):
    created = add("scan", kind="autoscan", url="http://scan")
    db.execute(sa.text("update table_destinations set events = '[\"flow.no_result\"]' where id = :id"),
               {"id": created["id"]})

    deliver(make_event("flow.no_result"))

    assert sent == []


@pytest.mark.parametrize("error, described", [
    (RuntimeError("boom token=s3cret"), "RuntimeError while sending to bad:80"),
    (TimeoutError("s3cret"), "Timed out waiting for bad:80")])
def test_failing_destination_is_logged_without_secrets_and_others_still_receive(db, monkeypatch, caplog, error,
                                                                              described):
    received = []

    def send(config, event):
        if "bad" in config["url"]:
            raise error
        received.append(config["url"])

    monkeypatch.setattr(ADAPTERS["webhook"], "send", send)
    add("broken", url="http://user:s3cret@bad/hook?token=s3cret")
    add("good", url="http://good")

    with caplog.at_level(logging.DEBUG):
        deliver(make_event())

    assert received == ["http://good"]
    assert "broken" in caplog.text and described in caplog.text
    assert "s3cret" not in caplog.text


def test_deliver_never_raises_when_storage_fails(monkeypatch):
    monkeypatch.setattr(repository, "list_destinations", lambda: 1 / 0)

    deliver(make_event())


def test_emit_returns_before_delivery_and_worker_delivers(db, monkeypatch):
    release, received = threading.Event(), []

    def send(config, event):
        assert release.wait(5)
        received.append((event.name, threading.current_thread() is threading.main_thread()))

    monkeypatch.setattr(ADAPTERS["webhook"], "send", send)
    stored = repository.list_destinations
    add()
    rows = stored()
    # the in-memory session is not thread safe, so the worker reads a snapshot
    monkeypatch.setattr(repository, "list_destinations", lambda: rows)

    emit(make_event())
    assert received == []
    release.set()
    flush()

    assert received == [("subtitle.downloaded", False)]
