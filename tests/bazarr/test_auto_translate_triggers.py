# coding=utf-8

import sys
from types import SimpleNamespace

from flask import Flask
import pytest

from app.config import settings
from app.database import TableEpisodes, TableMovies, TableShows, database, delete, insert


@pytest.fixture
def seed_media():
    series_id = 93001
    ep1_id = 93002
    ep2_id = 93003
    movie_id = 93010

    database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == series_id))
    database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == series_id))
    database.execute(delete(TableMovies).where(TableMovies.radarrId == movie_id))

    database.execute(
        insert(TableShows).values(
            sonarrSeriesId=series_id,
            title="Trigger Show",
            path="/tv/Trigger Show",
            tvdbId=930001,
            imdbId="tt9300001",
            year="2025",
            audio_language="['English']",
        )
    )
    database.execute(
        insert(TableEpisodes).values([
            {
                "sonarrEpisodeId": ep1_id,
                "sonarrSeriesId": series_id,
                "episode_file_id": 1001,
                "path": "/tv/Trigger Show/S01E01.mkv",
                "season": 1,
                "episode": 1,
                "title": "Ep 1",
                "monitored": "True",
                "sceneName": "S01E01",
                "audio_language": "['English']",
            },
            {
                "sonarrEpisodeId": ep2_id,
                "sonarrSeriesId": series_id,
                "episode_file_id": 1002,
                "path": "/tv/Trigger Show/S01E02.mkv",
                "season": 1,
                "episode": 2,
                "title": "Ep 2",
                "monitored": "True",
                "sceneName": "S01E02",
                "audio_language": "['English']",
            },
        ])
    )
    database.execute(
        insert(TableMovies).values(
            radarrId=movie_id,
            movie_file_id=2001,
            title="Trigger Movie",
            path="/movies/Trigger Movie (2025).mkv",
            tmdbId=930010,
            imdbId="tt9300010",
            year="2025",
            monitored="True",
            sceneName="Trigger.Movie.2025",
            audio_language="['English']",
        )
    )

    yield {"series_id": series_id, "ep1_id": ep1_id, "ep2_id": ep2_id, "movie_id": movie_id}

    database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == series_id))
    database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == series_id))
    database.execute(delete(TableMovies).where(TableMovies.radarrId == movie_id))


def _capture_flow_requests(monkeypatch):
    from subtitles.tools import pipeline

    monkeypatch.setitem(settings.flow, "translate_enabled", True)

    requests = []
    monkeypatch.setattr(pipeline, "enqueue_pipeline_for_missing",
                        lambda kind, ids, trigger="search", **options: requests.append(
                            ("missing", kind, list(ids), trigger)))
    monkeypatch.setattr(pipeline, "enqueue_for_languages",
                        lambda kind, media_id, languages, trigger="search", **options: requests.append(
                            ("languages", kind, media_id, list(languages), trigger, options)))
    return requests


def _build_api_client(monkeypatch):
    monkeypatch.setitem(sys.modules, "init", SimpleNamespace(startTime=0))
    from api import api_bp

    app = Flask(__name__)
    app.register_blueprint(api_bp)
    return app.test_client()


def test_sonarr_sync_episodes_queues_a_search_for_synced_episodes(monkeypatch, seed_media):
    from sonarr.sync import episodes as sonarr_episodes

    series_id = seed_media["series_id"]
    ep1_id = seed_media["ep1_id"]
    ep2_id = seed_media["ep2_id"]
    ep3_id = 93004

    database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrEpisodeId == ep3_id))

    try:
        # Stub Sonarr API: ep1 unchanged, ep2 changed file_id, ep3 brand new
        sonarr_payload = [
            {
                "id": ep1_id,
                "seriesId": series_id,
                "episodeFileId": 1001,
                "hasFile": True,
                "seasonNumber": 1,
                "episodeNumber": 1,
                "title": "Ep 1",
                "monitored": True,
                "episodeFile": {"id": 1001, "path": "/tv/Trigger Show/S01E01.mkv", "size": 50000000},
            },
            {
                "id": ep2_id,
                "seriesId": series_id,
                "episodeFileId": 1999,
                "hasFile": True,
                "seasonNumber": 1,
                "episodeNumber": 2,
                "title": "Ep 2",
                "monitored": True,
                "episodeFile": {"id": 1999, "path": "/tv/Trigger Show/S01E02.v2.mkv", "size": 50000000},
            },
            {
                "id": ep3_id,
                "seriesId": series_id,
                "episodeFileId": 1003,
                "hasFile": True,
                "seasonNumber": 1,
                "episodeNumber": 3,
                "title": "Ep 3",
                "monitored": True,
                "episodeFile": {"id": 1003, "path": "/tv/Trigger Show/S01E03.mkv", "size": 50000000},
            },
        ]

        monkeypatch.setattr(sonarr_episodes, "get_episodes_from_sonarr_api", lambda **_kw: sonarr_payload)
        monkeypatch.setattr(sonarr_episodes.get_sonarr_info, "is_legacy", lambda: True)
        monkeypatch.setattr(
            sonarr_episodes,
            "episodeParser",
            lambda ep, **_kw: {
                "sonarrEpisodeId": ep["id"],
                "sonarrSeriesId": series_id,
                "episode_file_id": ep["episodeFileId"],
                "path": ep["episodeFile"]["path"],
                "season": ep["seasonNumber"],
                "episode": ep["episodeNumber"],
                "title": ep["title"],
                "monitored": "True",
                "sceneName": ep["title"],
                "audio_language": "['English']",
                "file_size": ep["episodeFile"]["size"],
            },
        )
        monkeypatch.setattr(sonarr_episodes, "store_subtitles", lambda _id: None)
        monkeypatch.setattr(sonarr_episodes, "event_stream", lambda **_kw: None)

        monkeypatch.setattr(sonarr_episodes, "_is_there_missing_subtitles", lambda **_kw: True)
        monkeypatch.setattr(sonarr_episodes.os.path, "exists", lambda _p: True)
        searched = []
        monkeypatch.setattr(sonarr_episodes.jobs_queue, "feed_jobs_pending_queue",
                            lambda **kw: searched.append(kw["kwargs"]["no"]) or 1)

        sonarr_episodes.sync_episodes(series_id, is_signalr=True)

        assert {ep2_id, ep3_id} <= set(searched)
    finally:
        database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrEpisodeId == ep3_id))


def test_sonarr_sync_one_episode_searches_on_insert_and_file_change_only(monkeypatch, seed_media):
    from sonarr.sync import episodes as sonarr_episodes

    ep1_id = seed_media["ep1_id"]
    series_id = seed_media["series_id"]

    monkeypatch.setattr(sonarr_episodes, "store_subtitles", lambda _id: None)
    monkeypatch.setattr(sonarr_episodes, "event_stream", lambda **_kw: None)
    monkeypatch.setattr(sonarr_episodes.get_sonarr_info, "is_legacy", lambda: True)

    triggered = []
    monkeypatch.setattr(sonarr_episodes, "_is_there_missing_subtitles", lambda **_kw: True)
    monkeypatch.setattr(sonarr_episodes.os.path, "exists", lambda _p: True)
    monkeypatch.setattr(sonarr_episodes.jobs_queue, "feed_jobs_pending_queue",
                        lambda **kw: triggered.append(("episode", kw["kwargs"]["no"], kw["is_signalr"])) or 1)

    # 1. Existing episode with unchanged path/file_id -> should NOT trigger
    monkeypatch.setattr(
        sonarr_episodes,
        "get_episodes_from_sonarr_api",
        lambda **_kw: {"hasFile": True, "episodeFileId": 1001},
    )
    monkeypatch.setattr(
        sonarr_episodes,
        "episodeParser",
        lambda _ep: {
            "sonarrEpisodeId": ep1_id,
            "sonarrSeriesId": series_id,
            "episode_file_id": 1001,
            "path": "/tv/Trigger Show/S01E01.mkv",
            "season": 1,
            "episode": 1,
            "title": "Ep 1",
            "monitored": "True",
        },
    )
    sonarr_episodes.sync_one_episode(ep1_id, is_signalr=True)
    assert triggered == []

    # 2. Existing episode with changed file_id -> MUST trigger
    monkeypatch.setattr(
        sonarr_episodes,
        "episodeParser",
        lambda _ep: {
            "sonarrEpisodeId": ep1_id,
            "sonarrSeriesId": series_id,
            "episode_file_id": 1099,
            "path": "/tv/Trigger Show/S01E01.REPACK.mkv",
            "season": 1,
            "episode": 1,
            "title": "Ep 1",
            "monitored": "True",
        },
    )
    sonarr_episodes.sync_one_episode(ep1_id, is_signalr=True)
    assert triggered == [("episode", ep1_id, True)]

    # 3. Brand-new episode insert path (existing_episode is None) -> MUST trigger
    new_ep_id = 93005
    database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrEpisodeId == new_ep_id))
    triggered.clear()
    try:
        monkeypatch.setattr(
            sonarr_episodes,
            "episodeParser",
            lambda _ep: {
                "sonarrEpisodeId": new_ep_id,
                "sonarrSeriesId": series_id,
                "episode_file_id": 1100,
                "path": "/tv/Trigger Show/S01E04.mkv",
                "season": 1,
                "episode": 4,
                "title": "Ep 4",
                "monitored": "True",
            },
        )
        sonarr_episodes.sync_one_episode(new_ep_id, is_signalr=True)
        assert triggered == [("episode", new_ep_id, True)]
    finally:
        database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrEpisodeId == new_ep_id))


def test_radarr_sync_movies_runs_the_flow_on_add_and_file_change(monkeypatch, seed_media):
    from radarr.sync import movies as radarr_movies

    movie_id = seed_media["movie_id"]
    new_movie_id = 93011
    database.execute(delete(TableMovies).where(TableMovies.radarrId == new_movie_id))

    try:
        monkeypatch.setattr(radarr_movies, "store_subtitles_movie", lambda _id: None)
        monkeypatch.setattr(radarr_movies, "event_stream", lambda **_kw: None)

        triggered = []
        monkeypatch.setattr(radarr_movies, "_run_flow_on_import", lambda radarr_id: triggered.append(radarr_id))

        # add_movie triggers
        radarr_movies.add_movie(
            {
                "radarrId": new_movie_id,
                "movie_file_id": 2002,
                "title": "New Movie",
                "path": "/movies/New Movie (2025).mkv",
                "tmdbId": 930011,
                "imdbId": "tt9300011",
                "year": "2025",
                "monitored": "True",
            }
        )
        assert new_movie_id in triggered

        # update_movie with unchanged file/path does NOT trigger
        triggered.clear()
        radarr_movies.update_movie(
            {
                "radarrId": movie_id,
                "movie_file_id": 2001,
                "path": "/movies/Trigger Movie (2025).mkv",
                "title": "Trigger Movie Updated Title",
            }
        )
        assert triggered == []

        # update_movie with changed movie_file_id triggers
        radarr_movies.update_movie(
            {
                "radarrId": movie_id,
                "movie_file_id": 2099,
                "path": "/movies/Trigger Movie (2025).REPACK.mkv",
            }
        )
        assert triggered == [movie_id]
    finally:
        database.execute(delete(TableMovies).where(TableMovies.radarrId == new_movie_id))


def test_api_auto_translate_endpoint_validation_and_dispatch(monkeypatch, seed_media):
    client = _build_api_client(monkeypatch)
    headers = {"X-API-KEY": settings.auth.apikey}

    dispatched = _capture_flow_requests(monkeypatch)
    monkeypatch.setitem(settings.translator, "auto_translate_manual_enabled", True)
    monkeypatch.setitem(settings.translator, "auto_translate_pairs", ["en:es"])

    # Episode -> 204, missing languages
    res = client.post("/api/subtitles/auto-translate", data={"type": "episode", "id": seed_media["ep1_id"]}, headers=headers)
    assert res.status_code == 204
    assert dispatched == [("missing", "episode", [seed_media["ep1_id"]], "manual")]

    # Movie -> 204
    dispatched.clear()
    res = client.post("/api/subtitles/auto-translate", data={"type": "movie", "id": seed_media["movie_id"]}, headers=headers)
    assert res.status_code == 204
    assert dispatched == [("missing", "movie", [seed_media["movie_id"]], "manual")]

    # Series with a named pair -> 204 (queues both episodes for the named target)
    dispatched.clear()
    res = client.post(
        "/api/subtitles/auto-translate",
        data={
            "type": "series",
            "id": seed_media["series_id"],
            "source_language": "fr",
            "target_language": "es",
            "original_format": "False",
        },
        headers=headers,
    )
    assert res.status_code == 204
    options = {"source_language": "fr", "original_format": False}
    assert dispatched == [("languages", "episode", episode_id, ["es"], "manual", options)
                          for episode_id in (seed_media["ep1_id"], seed_media["ep2_id"])]

    # Half-specified pair -> 400
    res = client.post(
        "/api/subtitles/auto-translate",
        data={"type": "episode", "id": seed_media["ep1_id"], "source_language": "en"},
        headers=headers,
    )
    assert res.status_code == 400

    # Invalid media type -> 400
    res = client.post(
        "/api/subtitles/auto-translate",
        data={"type": "season", "id": 1},
        headers=headers,
    )
    assert res.status_code == 400

    # Missing media -> 404
    res = client.post(
        "/api/subtitles/auto-translate",
        data={"type": "episode", "id": 99999999},
        headers=headers,
    )
    assert res.status_code == 404

    # Empty pairs -> 400
    monkeypatch.setitem(settings.translator, "auto_translate_pairs", [])
    res = client.post(
        "/api/subtitles/auto-translate",
        data={"type": "movie", "id": seed_media["movie_id"]},
        headers=headers,
    )
    assert res.status_code == 400

    # Manual disabled -> 409
    monkeypatch.setitem(settings.translator, "auto_translate_manual_enabled", False)
    res = client.post(
        "/api/subtitles/auto-translate",
        data={"type": "movie", "id": seed_media["movie_id"]},
        headers=headers,
    )
    assert res.status_code == 409


def test_api_auto_translate_accepts_auto_source_override(monkeypatch, seed_media):
    client = _build_api_client(monkeypatch)
    headers = {"X-API-KEY": settings.auth.apikey}

    dispatched = _capture_flow_requests(monkeypatch)
    monkeypatch.setitem(settings.translator, "auto_translate_manual_enabled", True)

    res_ok = client.post(
        "/api/subtitles/auto-translate",
        data={
            "type": "movie",
            "id": seed_media["movie_id"],
            "source_language": "auto",
            "target_language": "es",
        },
        headers=headers,
    )
    assert res_ok.status_code == 204
    assert dispatched == [("languages", "movie", seed_media["movie_id"], ["es"], "manual",
                           {"source_language": "auto"})]

    res_bad = client.post(
        "/api/subtitles/auto-translate",
        data={
            "type": "movie",
            "id": seed_media["movie_id"],
            "source_language": "en",
            "target_language": "auto",
        },
        headers=headers,
    )
    assert res_bad.status_code == 400
