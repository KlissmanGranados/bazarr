# coding=utf-8
"""Plex, Jellyfin and the external webhook as destinations: each action makes the same server calls as before."""
import base64
import logging
import os
from io import BytesIO
from types import SimpleNamespace
from unittest import mock
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from subzero.language import Language

from app.config import settings
from app.database import TableEpisodes, TableMovies, TableShows
from app.events import Event, delivery, migration, repository
from utilities.path_mappings import path_mappings

SUBTITLE_EVENTS = ["subtitle.downloaded", "subtitle.upgraded", "subtitle.translated", "subtitle.generated",
                   "subtitle.extracted", "subtitle.uploaded", "subtitle.modified", "subtitle.deleted"]
WEBHOOK_EVENTS = ["subtitle.downloaded", "subtitle.upgraded", "subtitle.extracted", "subtitle.deleted"]
WEBHOOK_URL = "http://autopulse:2875/triggers/bazarr"
BASIC = "Basic " + base64.b64encode(b"user:secret").decode()


@pytest.fixture
def server(tmp_path, monkeypatch, memory_session):
    """Plex, Jellyfin and the webhook connected; every call that would reach them is recorded in ``calls``."""
    import app.database as app_database
    from jellyfin import operations as jellyfin_operations
    from plex import operations as plex_operations
    from utilities import autopulse_webhook
    # imported before anything is patched: the first import reloads the path mappings
    import api.subtitles.subtitles as api_module
    from subtitles import embedded, processing, upload
    from subtitles.tools import delete

    local = str(tmp_path)
    memory_session.add(TableShows(path="/remote/tv", sonarrSeriesId=7, title="Show", year="2020", imdbId="tt1",
                                  tvdbId=1))
    memory_session.commit()
    memory_session.add(TableEpisodes(sonarrEpisodeId=42, sonarrSeriesId=7, path="/remote/media/ep.mkv", season=1,
                                     episode=2, title="Pilot"))
    memory_session.add(TableMovies(radarrId=5, path="/remote/media/m.mkv", title="Film", year="2019", imdbId="tt2",
                                   tmdbId="2"))
    memory_session.commit()
    monkeypatch.setattr(app_database, "database", memory_session)
    monkeypatch.setattr(repository, "database", memory_session)
    monkeypatch.setattr(migration, "database", memory_session)
    monkeypatch.setattr(path_mappings, "path_mapping_series", [["/remote/media", local]])
    monkeypatch.setattr(path_mappings, "path_mapping_movies", [["/remote/media", local]])

    for key, value in (("use_plex", True), ("use_jellyfin", True), ("use_external_webhook", True),
                       ("external_webhook_url", WEBHOOK_URL), ("external_webhook_username", "user"),
                       ("external_webhook_password", "secret"), ("notifications_migrated", True),
                       ("media_servers_migrated", False), ("use_postprocessing", False), ("chmod_enabled", False),
                       ("subzero_mods", ""), ("utf8_encode", False), ("use_m49_language_tag", False),
                       ("single_language", False), ("subfolder", "current")):
        monkeypatch.setitem(settings.general, key, value)
    for key in ("update_movie_library", "update_series_library", "set_movie_added", "set_episode_added"):
        monkeypatch.setitem(settings.plex, key, True)
    for key in ("update_movie_library", "update_series_library"):
        monkeypatch.setitem(settings.jellyfin, key, True)
    monkeypatch.setitem(settings.flow, "sync_enabled", False)
    monkeypatch.setattr(migration, "write_config", lambda: None)

    calls = []

    def plex_refresh(imdb_id, is_movie, season=None, episode=None):
        calls.append(("plex.refresh", imdb_id, is_movie, season, episode))

    def jellyfin_refresh(imdb_id=None, is_movie=True, season=None, episode=None, tmdb_id=None, tvdb_id=None):
        calls.append(("jellyfin.refresh", imdb_id, is_movie, season, episode, tmdb_id, tvdb_id))

    def movie_added(metadata):
        calls.append(("plex.added", "movie", metadata.imdbId))

    def episode_added(metadata):
        calls.append(("plex.added", "episode", metadata.imdbId, metadata.season, metadata.episode))

    def get(url, **kwargs):
        parts = urlsplit(url)
        auth = kwargs.get("auth")
        header = kwargs["headers"].get("Authorization")
        if auth:
            pair = b":".join(part if isinstance(part, bytes) else part.encode("latin-1") for part in auth)
            header = "Basic " + base64.b64encode(pair).decode()
        calls.append(("webhook", f"{parts.scheme}://{parts.netloc}{parts.path}",
                      tuple(sorted((k, v[0]) for k, v in parse_qs(parts.query, keep_blank_values=True).items())),
                      header, kwargs["headers"]["User-Agent"]))
        return SimpleNamespace(status_code=200)

    replacements = {"plex_refresh_item": plex_refresh, "jellyfin_refresh_item": jellyfin_refresh,
                    "plex_set_movie_added_date_now": movie_added, "plex_set_episode_added_date_now": episode_added}
    modules = [plex_operations, jellyfin_operations, api_module, embedded, processing, upload, delete]
    for module in modules:
        for name, function in replacements.items():
            if hasattr(module, name):
                monkeypatch.setattr(module, name, function)
    monkeypatch.setattr(autopulse_webhook.requests, "get", get)
    monkeypatch.setenv("SZ_USER_AGENT", "test")

    video = str(tmp_path / "ep.mkv")
    movie = str(tmp_path / "m.mkv")
    for path in (video, movie):
        with open(path, "w") as handle:
            handle.write("x")

    return SimpleNamespace(calls=calls, tmp=tmp_path, video=video, movie=movie, db=memory_session)


def settle(emitted):
    """Migrate the connections and deliver what the action emitted, as the worker would."""
    migration.migrate_media_server_destinations()
    for event in list(emitted):
        delivery.deliver(event)
    emitted.clear()


# Expected calls, per media type

def refreshes(media_type):
    if media_type == "movie":
        return [("plex.refresh", "tt2", True, None, None), ("jellyfin.refresh", "tt2", True, None, None, "2", None)]
    return [("plex.refresh", "tt1", False, 1, 2), ("jellyfin.refresh", "tt1", False, 1, 2, None, 1)]


def added(media_type):
    return [("plex.added", "movie", "tt2") if media_type == "movie" else ("plex.added", "episode", "tt1", 1, 2)]


def webhook(action, language, media_type, subtitle_path, media_path):
    params = {"path": os.path.dirname(media_path), "action_type": action, "language": language,
              "media_type": media_type, "subtitle_path": subtitle_path, "media_path": media_path}
    return [("webhook", WEBHOOK_URL, tuple(sorted(params.items())), BASIC, "test")]


def same(calls, expected):
    assert sorted(calls, key=repr) == sorted(expected, key=repr)


# The actions

def quiet(monkeypatch, module, *names):
    for name in names:
        monkeypatch.setattr(module, name, lambda *a, **kw: None)


def process(server, monkeypatch, media_type, **kwargs):
    from subtitles import processing

    monkeypatch.setattr(processing, "database", server.db)
    quiet(monkeypatch, processing, "notify_sonarr", "notify_radarr", "event_stream")
    monkeypatch.setattr(processing, "event_tracker", mock.MagicMock())
    video = server.video if media_type == "episode" else server.movie
    subtitle = SimpleNamespace(provider_name="opensubtitlescom", uploader="bob", release_info="rel",
                               storage_path=os.path.splitext(video)[0] + ".es.srt", id="s1", score=180,
                               matches=set(), language=Language("spa"))
    return processing.process_subtitle(subtitle=subtitle, media_type="series" if media_type == "episode" else "movie",
                                       audio_language="English", path=video, max_score=360, **kwargs)


@pytest.mark.parametrize("media_type", ["episode", "movie"])
@pytest.mark.parametrize("upgrade", [False, True])
def test_a_flow_download_and_upgrade_make_the_same_calls(server, monkeypatch, emitted, media_type, upgrade):
    from subtitles.tools import pipeline

    for target in ("subtitles.indexer.series.store_subtitles", "subtitles.indexer.movies.store_subtitles_movie",
                   "sonarr.history.history_log", "radarr.history.history_log_movie", "app.database.database.commit",
                   "app.event_handler.event_stream"):
        monkeypatch.setattr(target, lambda *a, **kw: None)
    result = process(server, monkeypatch, media_type, is_upgrade=upgrade)
    pipeline._index_media_subtitles(media_type, 42 if media_type == "episode" else 5, result,
                                    **({"upgrade": {"upgraded_from_id": 1}} if upgrade else {}))
    settle(emitted)

    video = server.video if media_type == "episode" else server.movie
    same(server.calls, refreshes(media_type) + added(media_type) +
         webhook("add", "Spanish", "series" if media_type == "episode" else "movie",
                 os.path.splitext(video)[0] + ".es.srt", video))


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_a_manual_pick_makes_the_same_calls(server, monkeypatch, emitted, media_type):
    from subtitles import manual

    monkeypatch.setattr(manual, "database", server.db)
    monkeypatch.setattr(manual, "manual_download_subtitle",
                        lambda *a, **kw: process(server, monkeypatch, media_type, is_manual=True))
    monkeypatch.setattr(manual, "get_audio_profile_languages", lambda *_a: [])
    monkeypatch.setattr(manual, "resolve_audio_language", lambda *a, **kw: None)
    monkeypatch.setattr(manual, "get_profile_id", lambda **_kw: 1)
    monkeypatch.setattr(manual.jobs_queue, "update_job_name", lambda **_kw: None)
    quiet(monkeypatch, manual, "store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie")
    args = dict(hi="False", forced="False", use_original_format="False", selected_provider="p", subtitle="s",
                job_id=1)

    if media_type == "episode":
        manual.episode_manually_download_specific_subtitle(7, 42, **args)
    else:
        manual.movie_manually_download_specific_subtitle(5, **args)
    settle(emitted)

    video = server.video if media_type == "episode" else server.movie
    same(server.calls, refreshes(media_type) + added(media_type) +
         webhook("add", "Spanish", "series" if media_type == "episode" else "movie",
                 os.path.splitext(video)[0] + ".es.srt", video))


def upload_subtitle(server, monkeypatch, media_type):
    from subtitles import upload

    video = server.video if media_type == "episode" else server.movie
    metadata = SimpleNamespace(profileId=None, sonarrSeriesId=7, sonarrEpisodeId=42, radarrId=5,
                               imdbId="tt1" if media_type == "episode" else "tt2", season=1, episode=2, tvdbId=1,
                               tmdbId="2", audio_language=None)
    monkeypatch.setattr(upload, "database", mock.MagicMock(**{"execute.return_value.first.return_value": metadata}))
    quiet(monkeypatch, upload, "store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie",
          "event_stream", "set_chmod", "notify_sonarr", "notify_radarr", "sync_subtitles")
    monkeypatch.setattr(upload, "get_profiles_list", lambda profile_id: {})
    monkeypatch.setattr(upload, "get_audio_profile_languages", lambda *_a: [])
    monkeypatch.setattr(upload, "save_subtitles",
                        lambda *a, **kw: [SimpleNamespace(storage_path=str(server.tmp / "v.es.srt"))])
    upload.manual_upload_subtitle(
        path=video, language="es", forced=False, hi=False, media_type="series" if media_type == "episode" else "movie",
        subtitle=BytesIO(b"1\n00:00:00,000 --> 00:00:01,000\nHi\n"), audio_language=None,
        sonarrSeriesId=7 if media_type == "episode" else None,
        sonarrEpisodeId=42 if media_type == "episode" else None,
        radarrId=5 if media_type == "movie" else None, filename="v.srt", job_id=1)


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_an_upload_refreshes_and_dates_the_item_and_calls_no_webhook(server, monkeypatch, emitted, media_type):
    upload_subtitle(server, monkeypatch, media_type)
    settle(emitted)

    same(server.calls, refreshes(media_type) + added(media_type))


def extract(server, monkeypatch, media_type):
    from subtitles import embedded

    data = SimpleNamespace(
        embedded_track_id=2, language="es", forced=False, hi=False, sonarrEpisodeId=42, sonarrSeriesId=7, radarrId=5,
        path="/remote/media/ep.mkv" if media_type == "episode" else "/remote/media/m.mkv", seriesTitle="Show",
        title="T", year="2020", imdbId="tt1" if media_type == "episode" else "tt2", tvdbId=1, tmdbId="2", season=1,
        episode=2, audio_language=None)
    monkeypatch.setattr(embedded, "database",
                        mock.MagicMock(**{"execute.return_value.first.return_value": data}))
    stream = SimpleNamespace(index=2, codec_name="subrip", type="text", copy_args=lambda path: [path])
    monkeypatch.setattr(embedded, "FFprobeVideoContainer",
                        mock.MagicMock(**{"return_value.get_subtitles.return_value": [stream]}))
    monkeypatch.setattr(embedded, "get_binary", lambda name: name)

    def run(command, **kwargs):
        with open(command[-1], "w") as handle:
            handle.write("x")

    monkeypatch.setattr(embedded.subprocess, "run", run)
    monkeypatch.setattr(embedded.jobs_queue, "update_job_name", lambda **_kw: None)
    quiet(monkeypatch, embedded, "set_chmod", "store_subtitles", "store_subtitles_movie", "event_stream",
          "history_log", "history_log_movie", "notify_sonarr", "notify_radarr")
    return embedded.extract_embedded_subtitle(1, media_type, job_id=1)


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_an_extraction_makes_the_same_calls(server, monkeypatch, emitted, media_type):
    path = extract(server, monkeypatch, media_type)
    settle(emitted)

    video = server.video if media_type == "episode" else server.movie
    same(server.calls, refreshes(media_type) + webhook("add", "es", media_type, path, video))


def api_patch(server, monkeypatch, api_client, api_key, media_type, action):
    from api.subtitles import subtitles as api
    from subtitles import sync

    path = server.tmp / "v.es.srt"
    path.write_text("x")
    monkeypatch.setattr(api, "database", server.db)
    monkeypatch.setattr(api, "is_indexed_subtitle_path", lambda *_a: True)
    monkeypatch.setattr(api, "subtitles_apply_mods", lambda **_kw: str(path))
    quiet(monkeypatch, api, "store_subtitles", "store_subtitles_movie", "event_stream")
    syncer = SimpleNamespace(sync=lambda **_kw: None, sync_result={"sync_was_successful": True}, rewritten=True)
    monkeypatch.setattr(sync, "_create_subsyncer", lambda: syncer)
    monkeypatch.setattr(sync.jobs_queue, "update_job_progress", lambda **_kw: None)
    monkeypatch.setattr(sync.jobs_queue, "update_job_name", lambda **_kw: None)
    monkeypatch.setattr(api, "sync_subtitles", lambda **kw: sync.sync_subtitles(job_id=1, **kw))
    monkeypatch.setitem(settings.subsync, "use_subsync_threshold", False)
    monkeypatch.setitem(settings.subsync, "use_subsync_movie_threshold", False)

    response = api_client.patch("/api/subtitles", headers={"X-API-KEY": api_key}, query_string={
        "action": action, "language": "es", "path": str(path), "type": media_type,
        "id": 42 if media_type == "episode" else 5})
    assert response.status_code == 204


@pytest.mark.parametrize("media_type", ["episode", "movie"])
@pytest.mark.parametrize("action", ["common", "sync"])
def test_a_mod_and_a_manual_sync_refresh_once(server, monkeypatch, emitted, api_client, api_key, media_type, action):
    api_patch(server, monkeypatch, api_client, api_key, media_type, action)
    settle(emitted)

    same(server.calls, refreshes(media_type))


@pytest.mark.parametrize("media_type", ["episode", "movie"])
@pytest.mark.parametrize("hi, language", [(False, "es"), (True, "es:hi")])
def test_a_deletion_makes_the_same_calls(server, monkeypatch, emitted, media_type, hi, language):
    from subtitles.tools import delete

    monkeypatch.setattr(delete, "database", server.db, raising=False)  # read by the direct copies only
    quiet(monkeypatch, delete, "store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie",
          "event_stream", "notify_sonarr", "notify_radarr")
    (server.tmp / "v.es.srt").write_text("x")
    video = server.video if media_type == "episode" else server.movie

    # as the API calls it: the local video path and the Sonarr/Radarr subtitle path
    assert delete.delete_subtitles(media_type="series" if media_type == "episode" else "movie", language="es",
                                   forced=False, hi=hi, media_path=video, subtitles_path="/remote/media/v.es.srt",
                                   sonarr_series_id=7, sonarr_episode_id=42, radarr_id=5) is True
    settle(emitted)

    same(server.calls, refreshes(media_type) +
         webhook("delete", language, "series" if media_type == "episode" else "movie", "/remote/media/v.es.srt",
                 video))


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_a_transcription_refreshes_once_and_calls_no_webhook(server, monkeypatch, emitted, media_type):
    from api.subtitles import subtitles as api
    from subtitles.tools import pipeline

    quiet(monkeypatch, api, "store_subtitles", "store_subtitles_movie", "event_stream")
    for target in ("sonarr.history.history_log", "radarr.history.history_log_movie"):
        monkeypatch.setattr(target, lambda *a, **kw: None)
    video = server.video if media_type == "episode" else server.movie
    path = server.tmp / "v.Whisper.es.srt"
    path.write_text("x")
    media_id = 42 if media_type == "episode" else 5
    metadata = SimpleNamespace(sonarrSeriesId=7, imdbId="tt1" if media_type == "episode" else "tt2", season=1,
                               episode=2, tvdbId=1, tmdbId="2")
    run = SimpleNamespace(media_type=media_type, media_id=media_id, video_path=video, metadata=metadata)

    pipeline._notify_postprocess(str(path), media_type, metadata, media_id)
    pipeline._record_transcription(run, str(path), "es", "groq")
    settle(emitted)

    same(server.calls, refreshes(media_type))


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_an_extraction_by_the_flow_refreshes_once_and_calls_no_webhook(server, monkeypatch, emitted, media_type):
    from api.subtitles import subtitles as api
    from subtitles.tools import pipeline

    def extract_track(video, track, directory, language, **kwargs):
        path = os.path.join(directory, "track.srt")
        with open(path, "w") as handle:
            handle.write("x")
        return path

    quiet(monkeypatch, api, "store_subtitles", "store_subtitles_movie", "event_stream")
    monkeypatch.setattr(pipeline, "extract_embedded_track", extract_track)
    monkeypatch.setattr(pipeline, "_report_whisper_progress", lambda *a: None)
    video = server.video if media_type == "episode" else server.movie
    media_id = 42 if media_type == "episode" else 5
    metadata = SimpleNamespace(sonarrSeriesId=7, imdbId="tt1" if media_type == "episode" else "tt2", season=1,
                               episode=2, tvdbId=1, tmdbId="2")
    track = SimpleNamespace(language_code2="es", extension="srt", hi=False)

    path = pipeline.extract_and_persist_embedded_subtitle(video, track, media=(media_type, media_id))
    pipeline._notify_postprocess(path, media_type, metadata, media_id)
    settle(emitted)

    same(server.calls, refreshes(media_type))


@pytest.mark.parametrize("name", SUBTITLE_EVENTS)
@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_each_subtitle_event_refreshes_each_server_once(server, emitted, media_type, name):
    migration.migrate_media_server_destinations()

    delivery.deliver(Event(name, media_type=media_type, episode_id=42 if media_type == "episode" else None,
                           radarr_id=5 if media_type == "movie" else None, language="es",
                           video_path=server.video, subtitle_path=server.video + ".srt"))

    refreshed = [c for c in server.calls if c[0].endswith("refresh")]
    same(refreshed, refreshes(media_type))


@pytest.mark.parametrize("media_type", ["episode", "movie"])
@pytest.mark.parametrize("setting, gone", [("added", "plex.added"), ("update", "plex.refresh")])
def test_the_server_options_still_decide_what_is_called(server, monkeypatch, emitted, media_type, setting, gone):
    kind = "movie" if media_type == "movie" else "series"
    key = f"update_{kind}_library" if setting == "update" else \
        "set_movie_added" if media_type == "movie" else "set_episode_added"
    monkeypatch.setitem(settings.plex, key, False)
    if setting == "update":
        monkeypatch.setitem(settings.jellyfin, key, False)

    upload_subtitle(server, monkeypatch, media_type)
    settle(emitted)

    expected = [c for c in refreshes(media_type) + added(media_type)
                if c[0] != gone and not (setting == "update" and c[0] == "jellyfin.refresh")]
    same(server.calls, expected)


@pytest.mark.parametrize("off", ["disabled", "disconnected"])
def test_a_disabled_or_disconnected_destination_calls_nothing(server, monkeypatch, emitted, off):
    migration.migrate_media_server_destinations()
    for destination in repository.list_destinations():
        if off == "disabled":
            repository.update_destination(destination["id"], {"enabled": False})
    if off == "disconnected":
        monkeypatch.setitem(settings.general, "use_plex", False)
        monkeypatch.setitem(settings.general, "use_jellyfin", False)

    delivery.deliver(Event("subtitle.uploaded", media_type="movie", radarr_id=5, language="es",
                           video_path=server.movie, subtitle_path=server.movie + ".srt"))

    assert [c for c in server.calls if off == "disabled" or c[0] != "webhook"] == []


def test_a_media_record_that_is_gone_calls_no_server(server, emitted):
    migration.migrate_media_server_destinations()

    delivery.deliver(Event("subtitle.deleted", media_type="movie", radarr_id=999, language="es",
                           video_path=server.movie))

    assert [c for c in server.calls if c[0] != "webhook"] == []


@pytest.mark.parametrize("status, logged", [(200, False), (503, True)])
def test_a_failed_webhook_is_logged_without_credentials(server, monkeypatch, caplog, emitted, status, logged):
    from utilities import autopulse_webhook

    migration.migrate_media_server_destinations()
    monkeypatch.setattr(autopulse_webhook.requests, "get", lambda url, **kw: SimpleNamespace(status_code=status))

    with caplog.at_level(logging.ERROR):
        delivery.deliver(Event("subtitle.deleted", media_type="movie", radarr_id=999, video_path=server.movie))

    assert ("autopulse:2875 answered HTTP 503" in caplog.text) is logged
    assert "secret" not in caplog.text and BASIC not in caplog.text


def test_the_migrated_webhook_retries_a_connection_failure_as_before(server, monkeypatch, emitted):
    from utilities import autopulse_webhook

    attempts = []
    monkeypatch.setattr("time.sleep", lambda _s: None)

    def get(url, **kwargs):
        attempts.append(url)
        raise requests.ConnectionError("down")

    monkeypatch.setattr(autopulse_webhook.requests, "get", get)
    migration.migrate_media_server_destinations()

    delivery.deliver(Event("subtitle.deleted", media_type="movie", radarr_id=999, video_path=server.movie))

    assert len(attempts) == 3


def test_the_migrated_webhook_sends_empty_values_for_what_an_event_does_not_have(server, emitted):
    migration.migrate_media_server_destinations()

    delivery.deliver(Event("subtitle.downloaded"))

    [call] = [c for c in server.calls if c[0] == "webhook"]
    assert dict(call[2]) == {"path": "", "action_type": "add", "language": "", "media_type": "series",
                             "subtitle_path": "", "media_path": ""}


@pytest.mark.parametrize("status", [200, 400, 401, 500])
def test_testing_the_migrated_webhook_reports_each_answer(server, monkeypatch, api_client, api_key, status):
    from utilities import autopulse_webhook

    migration.migrate_media_server_destinations()
    urls = []
    monkeypatch.setattr(autopulse_webhook.requests, "get",
                        lambda url, **kw: urls.append(url) or SimpleNamespace(status_code=status))
    config = destinations()["webhook"]["config"]

    response = post(api_client, api_key, {"kind": "webhook", "config": config}, "/api/system/destinations/test")

    assert len(urls) == 1 and urls[0].startswith(WEBHOOK_URL + "?path=")
    assert response.status_code == (204 if status == 200 else 502)
    if status != 200:
        assert response.get_json()["message"] == f"autopulse:2875 answered HTTP {status}"


def test_a_webhook_with_the_media_in_the_query_must_use_get(server, api_client, api_key):
    body = {"kind": "webhook", "name": "w", "events": [],
            "config": {"url": "http://h", "method": "POST", "media_query": True}}

    assert post(api_client, api_key, body).status_code == 400
    assert repository.list_destinations() == []


def test_the_external_webhook_test_endpoint_is_gone(api_client, api_key):
    assert post(api_client, api_key, {}, "/api/system/webhooks/test").status_code == 404


# Migration

def destinations():
    return {d["kind"]: d for d in repository.list_destinations()}


def test_migration_creates_connected_servers_and_the_enabled_webhook(server):
    migration.migrate_media_server_destinations()

    found = destinations()
    assert sorted(found) == ["jellyfin", "plex", "webhook"]
    for kind, name in (("plex", "Plex"), ("jellyfin", "Jellyfin")):
        assert (found[kind]["name"], found[kind]["enabled"], found[kind]["config"], found[kind]["events"]) == \
            (name, True, {}, SUBTITLE_EVENTS)
    assert found["webhook"]["events"] == WEBHOOK_EVENTS
    assert found["webhook"]["config"] == {"url": WEBHOOK_URL, "method": "GET", "media_query": True,
                                          "headers": {"Authorization": BASIC}}
    assert settings.general.media_servers_migrated is True
    # the legacy settings are only read
    assert (settings.general.use_external_webhook, settings.general.external_webhook_password) == (True, "secret")


@pytest.mark.parametrize("key, value, missing", [
    ("use_plex", False, "plex"),
    ("use_jellyfin", False, "jellyfin"),
    ("use_external_webhook", False, "webhook"),
    ("external_webhook_url", "  ", "webhook"),
    ("external_webhook_url", "autopulse:2875", "webhook"),
])
def test_migration_skips_what_is_not_connected_and_configured(server, monkeypatch, key, value, missing):
    monkeypatch.setitem(settings.general, key, value)

    migration.migrate_media_server_destinations()

    assert sorted(destinations()) == sorted({"plex", "jellyfin", "webhook"} - {missing})


@pytest.mark.parametrize("username, password", [("user", ""), ("", "secret")])
def test_migration_sends_no_credentials_without_both(server, monkeypatch, username, password):
    monkeypatch.setitem(settings.general, "external_webhook_username", username)
    monkeypatch.setitem(settings.general, "external_webhook_password", password)

    migration.migrate_media_server_destinations()

    assert "headers" not in destinations()["webhook"]["config"]


def test_migration_runs_once_and_a_deleted_destination_stays_deleted(server):
    migration.migrate_media_server_destinations()
    repository.delete_destination(destinations()["plex"]["id"])

    migration.migrate_media_server_destinations()

    assert sorted(destinations()) == ["jellyfin", "webhook"]


def test_migration_interrupted_before_the_marker_does_not_duplicate(server, monkeypatch):
    migration.migrate_media_server_destinations()
    monkeypatch.setitem(settings.general, "media_servers_migrated", False)

    migration.migrate_media_server_destinations()

    assert sorted(d["kind"] for d in repository.list_destinations()) == ["jellyfin", "plex", "webhook"]


def test_the_media_server_marker_is_not_writable_from_the_settings_page():
    from app.config import save_settings

    with mock.patch("app.config.write_config"), mock.patch.object(settings.general, "media_servers_migrated", True):
        save_settings([("settings-general-media_servers_migrated", ["false"])])

        assert settings.general.media_servers_migrated is True


# API

def post(api_client, api_key, body, path="/api/system/destinations"):
    return api_client.post(path, headers={"X-API-KEY": api_key}, json=body)


@pytest.mark.parametrize("kind", ["plex", "jellyfin"])
def test_only_one_destination_of_each_server_kind(server, api_client, api_key, kind):
    body = {"kind": kind, "name": "Mine", "config": {}, "events": ["subtitle.downloaded"]}
    first = post(api_client, api_key, body)
    second = post(api_client, api_key, body)

    assert (first.status_code, second.status_code) == (201, 409)
    assert second.get_json()["message"]
    assert [d["kind"] for d in repository.list_destinations()] == [kind]
    # editing the one there is stays possible
    edited = api_client.patch("/api/system/destinations", headers={"X-API-KEY": api_key},
                              query_string={"id": first.get_json()["id"]}, json={"enabled": False})
    assert edited.status_code == 200


def test_another_destination_cannot_be_turned_into_a_second_server(server, api_client, api_key):
    post(api_client, api_key, {"kind": "plex", "name": "Mine", "config": {}, "events": []})
    other = post(api_client, api_key, {"kind": "apprise", "name": "A", "config": {"url": "json://h"}, "events": []})

    changed = api_client.patch("/api/system/destinations", headers={"X-API-KEY": api_key},
                               query_string={"id": other.get_json()["id"]}, json={"kind": "plex", "config": {}})

    assert changed.status_code == 409


@pytest.mark.parametrize("kind", ["plex", "jellyfin"])
@pytest.mark.parametrize("config, events", [({"url": "http://x"}, []), ({}, ["queue.finished"])])
def test_a_server_kind_takes_no_config_and_only_subtitle_events(server, api_client, api_key, kind, config, events):
    response = post(api_client, api_key, {"kind": kind, "name": "n", "config": config, "events": events})

    assert response.status_code == 400
    assert repository.list_destinations() == []


def test_the_events_list_has_the_server_kinds(server, api_client, api_key):
    response = api_client.get("/api/system/destinations/events", headers={"X-API-KEY": api_key})

    kinds = {k["kind"]: k["events"] for k in response.get_json()["kinds"]}
    assert kinds["plex"] == kinds["jellyfin"] == SUBTITLE_EVENTS


def send_test(api_client, api_key, kind):
    return post(api_client, api_key, {"kind": kind, "config": {}}, "/api/system/destinations/test")


@pytest.mark.parametrize("error, text", [
    (None, None),
    (requests.ConnectionError("down"), "Cannot connect to plex.local:32400"),
])
def test_testing_plex_connects_with_the_saved_connection(server, monkeypatch, api_client, api_key, error, text):
    from plex import operations

    connections = []

    def connect():
        connections.append(True)
        if error:
            raise error

    monkeypatch.setattr(operations, "get_plex_server", connect)
    monkeypatch.setitem(settings.plex, "auth_method", "oauth")
    monkeypatch.setitem(settings.plex, "token", "encrypted")
    monkeypatch.setitem(settings.plex, "server_url", "http://plex.local:32400")

    response = send_test(api_client, api_key, "plex")

    assert connections == [True]
    assert response.status_code == (502 if error else 204)
    if error:
        assert response.get_json()["message"] == text
    assert [c for c in server.calls] == []


@pytest.mark.parametrize("error, text", [
    (None, None),
    (requests.ConnectionError("down"), "Cannot connect to jelly.local:8096"),
])
def test_testing_jellyfin_connects_with_the_saved_connection(server, monkeypatch, api_client, api_key, error, text):
    from jellyfin import operations

    asked = []

    class Client:
        def __init__(self, url, apikey):
            asked.append((url, apikey))

        def get_system_info(self):
            if error:
                raise error
            return {"ServerName": "s", "Version": "1"}

    monkeypatch.setattr(operations, "JellyfinClient", Client)
    monkeypatch.setitem(settings.jellyfin, "url", "http://jelly.local:8096")
    monkeypatch.setitem(settings.jellyfin, "apikey", "k3y")

    response = send_test(api_client, api_key, "jellyfin")

    assert asked == [("http://jelly.local:8096", "k3y")]
    assert response.status_code == (502 if error else 204)
    if error:
        assert response.get_json()["message"] == text
    assert server.calls == []
    # the settings screen keeps its own answer
    assert operations.jellyfin_test_connection()["success"] is (error is None)


def test_testing_jellyfin_without_a_saved_connection_says_so(server, monkeypatch, api_client, api_key):
    monkeypatch.setitem(settings.jellyfin, "url", "")

    response = send_test(api_client, api_key, "jellyfin")

    assert response.status_code == 502
    assert response.get_json() == {"message": "Jellyfin is not configured"}
