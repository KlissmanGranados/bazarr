# coding=utf-8
"""Corrections of the media server and external webhook destinations: paths, credentials and unchanged rules."""
import ast
import base64
import os
import threading
import time
from types import SimpleNamespace

import pytest
import requests
from dynaconf import Dynaconf
from sqlalchemy import create_engine
from sqlalchemy.orm import scoped_session, sessionmaker
from sqlalchemy.pool import NullPool

import test_media_server_destinations as shared
from app import config as app_config
from app.config import settings
from app.database import metadata
from app.events import Event, delivery, migration, repository
from test_media_server_destinations import server  # noqa: F401
from utilities.path_mappings import path_mappings

REAL_GET = requests.get
REAL_WRITE_CONFIG = app_config.write_config


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_a_deletion_sends_the_local_media_path_once_mapped(server, monkeypatch, emitted, media_type):  # noqa: F811
    from subtitles.tools import delete

    local = str(server.tmp / "mnt" / "tv")  # the local folder contains the Sonarr/Radarr one
    monkeypatch.setattr(path_mappings, "path_mapping_series", [["/tv", local]])
    monkeypatch.setattr(path_mappings, "path_mapping_movies", [["/tv", local]])
    shared.quiet(monkeypatch, delete, "store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie",
                 "event_stream", "notify_sonarr", "notify_radarr")
    os.makedirs(local)
    open(local + "/v.es.srt", "w").close()

    assert delete.delete_subtitles(media_type="series" if media_type == "episode" else "movie", language="es",
                                   forced=False, hi=False, media_path=local + "/v.mkv",
                                   subtitles_path="/tv/v.es.srt", sonarr_series_id=7, sonarr_episode_id=42,
                                   radarr_id=5) is True
    [event] = emitted
    assert (event.video_path, event.directory, event.subtitle_path) == (local + "/v.mkv", local, local + "/v.es.srt")
    shared.settle(emitted)

    [call] = [c for c in server.calls if c[0] == "webhook"]
    sent = dict(call[2])
    assert (sent["media_path"], sent["path"], sent["subtitle_path"]) == (local + "/v.mkv", local, "/tv/v.es.srt")


def wire(monkeypatch):
    """Let requests build the real request and record its Authorization header instead of sending it."""
    sent = []

    def send(adapter, request, **kwargs):
        sent.append(request.headers.get("Authorization"))
        response = requests.Response()
        response.status_code, response.request, response.url = 200, request, request.url
        return response

    monkeypatch.setattr(requests, "get", REAL_GET)
    monkeypatch.setattr(requests.adapters.HTTPAdapter, "send", send)
    return sent


def basic(credentials):
    return "Basic " + base64.b64encode(credentials).decode()


@pytest.mark.parametrize("username, password, expected", [
    ("user", "secret", b"user:secret"),  # the settings won over the credentials of the URL
    ("", "", b"inurl:pw"),
    ("us\u00e9r", "p\u00e4ss", "us\u00e9r:p\u00e4ss".encode("latin-1")),
    ("\u03c7\u03c1\u03ae\u03c3\u03c4\u03b7\u03c2", "\u043f\u0430\u0440\u043e\u043b\u044c",
     "\u03c7\u03c1\u03ae\u03c3\u03c4\u03b7\u03c2:\u043f\u0430\u0440\u043e\u043b\u044c".encode("utf-8")),
])
def test_the_migrated_webhook_authenticates_as_the_old_call(server, monkeypatch, emitted,  # noqa: F811
                                                            username, password, expected):
    sent = wire(monkeypatch)
    monkeypatch.setitem(settings.general, "external_webhook_url", "http://inurl:pw@autopulse:2875/triggers/bazarr")
    monkeypatch.setitem(settings.general, "external_webhook_username", username)
    monkeypatch.setitem(settings.general, "external_webhook_password", password)
    migration.migrate_media_server_destinations()

    delivery.deliver(Event("subtitle.deleted", media_type="movie", radarr_id=999, video_path=server.movie))

    assert sent == [basic(expected)]


@pytest.mark.parametrize("method, values", [
    ("oauth", {"token": "", "server_url": "http://plex.local:32400"}),
    ("oauth", {"token": "encrypted", "server_url": ""}),
    ("apikey", {"apikey": ""}),
])
def test_testing_plex_that_is_enabled_but_not_set_up_says_so(server, monkeypatch, api_client, api_key,  # noqa: F811
                                                            method, values):
    from plex import operations as plex_operations

    asked = []
    monkeypatch.setattr(plex_operations, "get_plex_server", lambda: asked.append("plex"))
    monkeypatch.setitem(settings.general, "use_plex", True)
    monkeypatch.setitem(settings.plex, "auth_method", method)
    for key, value in values.items():
        monkeypatch.setitem(settings.plex, key, value)

    response = shared.send_test(api_client, api_key, "plex")

    assert (response.status_code, response.get_json()) == (502, {"message": "Plex is not configured"})
    assert asked == []


@pytest.mark.parametrize("kind, setting, label", [("plex", "use_plex", "Plex"),
                                                  ("jellyfin", "use_jellyfin", "Jellyfin")])
def test_testing_a_server_that_is_not_connected_fails(server, monkeypatch, api_client, api_key,  # noqa: F811
                                                      kind, setting, label):
    from jellyfin import operations as jellyfin_operations
    from plex import operations as plex_operations

    asked = []
    monkeypatch.setattr(plex_operations, "get_plex_server", lambda: asked.append("plex"))
    monkeypatch.setattr(jellyfin_operations, "jellyfin_server_info", lambda: asked.append("jellyfin"))
    monkeypatch.setitem(settings.jellyfin, "url", "http://jelly.local:8096")
    monkeypatch.setitem(settings.jellyfin, "apikey", "k3y")
    monkeypatch.setitem(settings.general, setting, False)

    response = shared.send_test(api_client, api_key, kind)

    assert (response.status_code, response.get_json()) == (502, {"message": f"{label} is not connected"})
    assert asked == []


def test_a_deleted_destination_stays_deleted_after_a_restart(server, monkeypatch, tmp_path):  # noqa: F811
    config_file = str(tmp_path / "config.yaml")
    open(config_file, "w").close()
    monkeypatch.setattr(app_config, "config_yaml_file", config_file)
    monkeypatch.setattr(migration, "write_config", REAL_WRITE_CONFIG)
    migration.migrate_media_server_destinations()
    repository.delete_destination(shared.destinations()["plex"]["id"])

    # a restart knows only what is in the file
    stored = Dynaconf(settings_file=config_file, core_loaders=["YAML"]).as_dict()
    marker = stored.get("GENERAL", {}).get("media_servers_migrated", False)
    monkeypatch.setitem(settings.general, "media_servers_migrated", marker)
    migration.migrate_media_server_destinations()

    assert marker is True
    assert sorted(shared.destinations()) == ["jellyfin", "webhook"]


def test_the_start_runs_the_media_server_migration_once():
    with open(os.path.join(os.path.dirname(app_config.__file__), "..", "main.py")) as handle:
        body = ast.parse(handle.read()).body

    imported = [alias.name for node in body if isinstance(node, ast.ImportFrom)
                and node.module == "app.events.migration" for alias in node.names]
    called = [node.value.func.id for node in body if isinstance(node, ast.Expr)
              and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name)]
    assert "migrate_media_server_destinations" in imported
    assert called.count("migrate_media_server_destinations") == 1
    assert callable(migration.migrate_media_server_destinations)


@pytest.mark.parametrize("name", shared.SUBTITLE_EVENTS)
@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_only_new_downloads_and_uploads_set_the_added_date(server, emitted, media_type, name):  # noqa: F811
    migration.migrate_media_server_destinations()

    delivery.deliver(Event(name, media_type=media_type, episode_id=42 if media_type == "episode" else None,
                           radarr_id=5 if media_type == "movie" else None, language="es", video_path=server.video))

    dated = name in ("subtitle.downloaded", "subtitle.upgraded", "subtitle.uploaded")
    assert [c for c in server.calls if c[0] == "plex.added"] == (shared.added(media_type) if dated else [])


@pytest.mark.parametrize("kind", ["plex", "jellyfin"])
def test_simultaneous_creations_of_a_server_kind_give_one_destination(monkeypatch, tmp_path, kind):
    engine = create_engine(f"sqlite:///{tmp_path / 'db.sqlite'}", poolclass=NullPool, isolation_level="AUTOCOMMIT")
    metadata.create_all(engine)
    session = scoped_session(sessionmaker(bind=engine))
    monkeypatch.setattr(repository, "database", session)
    listed = repository.list_destinations

    def slow_list():
        found = listed()
        time.sleep(0.02)  # widens the gap between the check and the insert
        return found

    monkeypatch.setattr(repository, "list_destinations", slow_list)
    barrier = threading.Barrier(16)
    outcomes = []

    def create():
        barrier.wait()
        try:
            repository.create_destination(kind, "n", {}, [])
            outcomes.append("created")
        except repository.DestinationExists:
            outcomes.append("refused")
        finally:
            session.remove()

    threads = [threading.Thread(target=create) for _ in range(16)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)

    assert sorted(outcomes) == ["created"] + ["refused"] * 15
    assert len(listed()) == 1
    session.remove()
    engine.dispose()
