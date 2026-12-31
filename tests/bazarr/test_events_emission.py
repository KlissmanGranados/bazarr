# coding=utf-8
"""Each thing that happens to a subtitle publishes its event, once, with the paths the commands receive."""
import os
import shlex
from types import SimpleNamespace
from unittest import mock

import pytest
from subzero.language import Language

from app.config import settings
from app.events import services

pytestmark = pytest.mark.usefixtures("media_records")

LABEL = "Show (2020) - S01E02 - Pilot"


def names(emitted):
    return [event.name for event in emitted]


@pytest.fixture
def quiet_processing(monkeypatch, tmp_path, media_records):
    """process_subtitle with the post-processing command on and nothing else reaching outside."""
    from subtitles import processing

    video = str(tmp_path / "ep.mkv")
    subtitle_path = str(tmp_path / "ep.es.srt")
    commands = []
    monkeypatch.setattr(processing, "database", media_records)
    monkeypatch.setattr(processing.path_mappings, "path_replace_reverse", lambda p: "/tv/show/ep.mkv" if p == video else p)
    for key, value in (("use_postprocessing", True), ("use_postprocessing_threshold", False),
                       ("postprocessing_cmd", '"cmd" "{{directory}}" "{{episode}}" "{{subtitles}}"'),
                       ("use_plex", False), ("use_jellyfin", False), ("chmod_enabled", False)):
        monkeypatch.setitem(settings.general, key, value)
    monkeypatch.setitem(settings.subsync, "use_subsync", False)
    monkeypatch.setattr(processing, "postprocessing", lambda args, path: commands.append(args))
    for name in ("notify_sonarr", "notify_radarr", "call_external_webhook", "event_stream"):
        monkeypatch.setattr(processing, name, lambda *a, **kw: None)
    monkeypatch.setattr(processing, "event_tracker", mock.MagicMock())

    subtitle = SimpleNamespace(provider_name="opensubtitlescom", uploader="bob", release_info="rel",
                               storage_path=subtitle_path, id="s1", score=180, matches=set(),
                               language=Language("spa"))

    def process(**kwargs):
        values = dict(subtitle=subtitle, media_type="series", audio_language="English", path=video, max_score=360)
        values.update(kwargs)
        return processing.process_subtitle(**values)

    return SimpleNamespace(process=process, video=video, subtitle_path=subtitle_path, commands=commands)


@pytest.mark.parametrize("upgrade", [False, True])
def test_a_flow_download_publishes_one_event_with_the_paths_of_the_command(quiet_processing, monkeypatch, emitted,
                                                                           upgrade):
    from subtitles.tools import pipeline

    monkeypatch.setattr("subtitles.indexer.series.store_subtitles", lambda *_a: None)
    history = []
    monkeypatch.setattr("sonarr.history.history_log",
                        lambda *a, **kw: history.append((len(emitted), a[0])))
    result = quiet_processing.process(is_upgrade=upgrade)
    assert emitted == []  # not before the history is written

    pipeline._index_media_subtitles("episode", 42, result,
                                    **({"upgrade": {"upgraded_from_id": 1}} if upgrade else {}))

    [event] = emitted
    assert history == [(0, 3 if upgrade else 1)]
    assert event.name == ("subtitle.upgraded" if upgrade else "subtitle.downloaded")
    [command] = quiet_processing.commands
    assert [event.directory, event.video_path, event.subtitle_path] == command[1:]
    assert (event.video_path, event.subtitle_path) == (quiet_processing.video, quiet_processing.subtitle_path)
    assert (event.media_type, event.series_id, event.episode_id, event.title) == ("episode", 7, 42, LABEL)
    assert (event.language, event.hi, event.forced, event.service, event.score, event.manual) == \
        ("es", False, False, "opensubtitlescom", 50.0, False)
    action = "upgraded" if upgrade else "downloaded"
    assert event.message == f"{LABEL} : Spanish subtitles {action} from opensubtitlescom with a score of 50.0%."
    variables = event.variables()
    assert (variables["subtitles_language"], variables["uploader"], variables["release_info"],
            variables["subtitle_id"], variables["episode_language_code2"]) == ("Spanish", "bob", "rel", "s1", "en")


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_a_manual_pick_publishes_a_manual_download(monkeypatch, emitted, media_type):
    from subtitles import manual

    result = SimpleNamespace(message="Spanish subtitles manually downloaded.",
                             event_fields={"video_path": "/v/a.mkv", "subtitle_path": "/v/a.es.srt"})
    monkeypatch.setattr(manual, "database", mock.MagicMock())
    monkeypatch.setattr(manual, "manual_download_subtitle", lambda *a, **kw: result)
    monkeypatch.setattr(manual, "get_audio_profile_languages", lambda *_a: [])
    monkeypatch.setattr(manual, "resolve_audio_language", lambda *a, **kw: None)
    monkeypatch.setattr(manual, "get_profile_id", lambda **_kw: 1)
    monkeypatch.setattr(manual.jobs_queue, "update_job_name", lambda **_kw: None)
    for name in ("store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie"):
        monkeypatch.setattr(manual, name, lambda *a, **kw: None)
    monkeypatch.setattr(manual, "format_episode_part", str)
    for name in ("path_replace", "path_replace_movie"):
        monkeypatch.setattr(manual.path_mappings, name, lambda p: p)

    args = dict(hi="False", forced="False", use_original_format="False", selected_provider="p", subtitle="s",
                job_id=1)
    if media_type == "episode":
        manual.episode_manually_download_specific_subtitle(7, 42, **args)
    else:
        manual.movie_manually_download_specific_subtitle(5, **args)

    [event] = emitted
    assert (event.name, event.manual, event.media_type) == ("subtitle.downloaded", True, media_type)
    assert (event.video_path, event.subtitle_path) == ("/v/a.mkv", "/v/a.es.srt")
    title = LABEL if media_type == "episode" else "Film (2019)"
    assert event.message == f"{title} : Spanish subtitles manually downloaded."


@pytest.mark.parametrize("media_type", ["series", "movie"])
def test_an_upload_publishes_a_manual_upload_and_marks_its_sync(monkeypatch, emitted, tmp_path, media_type):
    from io import BytesIO
    from subtitles import upload

    syncs, commands = [], []
    video = str(tmp_path / "v.mkv")
    metadata = SimpleNamespace(profileId=None, sonarrSeriesId=7, sonarrEpisodeId=42, radarrId=5, imdbId="tt",
                               season=1, episode=2, tvdbId=1, tmdbId=2, audio_language=None)
    monkeypatch.setattr(upload, "database", mock.MagicMock(
        **{"execute.return_value.first.return_value": metadata}))
    for name in ("store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie", "event_stream",
                 "set_chmod", "notify_sonarr", "notify_radarr"):
        monkeypatch.setattr(upload, name, lambda *a, **kw: None)
    monkeypatch.setattr(upload, "get_profiles_list", lambda profile_id: {})
    monkeypatch.setattr(upload, "get_audio_profile_languages", lambda *_a: [])
    monkeypatch.setattr(upload, "save_subtitles",
                        lambda *a, **kw: [SimpleNamespace(storage_path=str(tmp_path / "v.es.srt"))])
    monkeypatch.setattr(upload, "sync_subtitles", lambda **kw: syncs.append(kw))
    monkeypatch.setattr(upload, "postprocessing", lambda args, path: commands.append(args))
    for key, value in (("use_postprocessing", True), ("use_plex", False), ("use_jellyfin", False),
                       ("postprocessing_cmd", '"cmd" "{{directory}}" "{{episode}}" "{{subtitles}}"'),
                       ("subzero_mods", ""), ("utf8_encode", False), ("chmod_enabled", False)):
        monkeypatch.setitem(settings.general, key, value)

    upload.manual_upload_subtitle(path=video, language="es", forced=False, hi=True, media_type=media_type,
                                  subtitle=BytesIO(b"1\n00:00:00,000 --> 00:00:01,000\nHi\n"), audio_language=None,
                                  sonarrSeriesId=7 if media_type == "series" else None,
                                  sonarrEpisodeId=42 if media_type == "series" else None,
                                  radarrId=5 if media_type == "movie" else None, filename="v.srt", job_id=1)

    [event] = emitted
    assert (event.name, event.manual, event.language, event.hi, event.service) == \
        ("subtitle.uploaded", True, "es", True, "manual")
    assert [event.directory, event.video_path, event.subtitle_path] == commands[0][1:]
    title = LABEL if media_type == "series" else "Film (2019)"
    assert event.message == f"{title} : Spanish HI Subtitles manually uploaded."
    assert [sync["manual"] for sync in syncs] == [True]


def test_processing_a_manual_pick_marks_its_sync_as_manual(quiet_processing, monkeypatch):
    from subtitles import processing

    syncs = []
    monkeypatch.setitem(settings.subsync, "use_subsync", True)
    monkeypatch.setattr(processing, "_defaul_sync_checker", lambda _s: True)
    monkeypatch.setattr("subtitles.sync.sync_subtitles", lambda **kw: syncs.append(kw))

    quiet_processing.process(is_manual=True)
    quiet_processing.process()

    assert [sync.get("manual", False) for sync in syncs] == [True, False]


@pytest.mark.parametrize("success, debug, expected", [(True, False, ["subtitle.modified"]), (False, False, []),
                                                      (True, True, [])])
def test_a_sync_that_rewrote_the_file_publishes_modified(monkeypatch, emitted, success, debug, expected):
    from subtitles import sync

    syncer = SimpleNamespace(sync=lambda **_kw: None, sync_result={"sync_was_successful": success})
    monkeypatch.setattr(sync, "_create_subsyncer", lambda: syncer)
    monkeypatch.setattr(sync.jobs_queue, "update_job_progress", lambda **_kw: None)
    monkeypatch.setattr(sync.jobs_queue, "update_job_name", lambda **_kw: None)
    monkeypatch.setitem(settings.subsync, "debug", debug)
    monkeypatch.setitem(settings.subsync, "use_subsync_threshold", False)

    sync.sync_subtitles("/v/a.mkv", "/v/a.es.srt", "es:hi", False, True, 0, sonarr_series_id=7,
                        sonarr_episode_id=42, job_id=1, force_sync=True, manual=True)

    assert names(emitted) == expected
    if expected:
        [event] = emitted
        assert (event.episode_id, event.language, event.hi, event.manual) == (42, "es", True, True)
        assert (event.video_path, event.subtitle_path) == ("/v/a.mkv", "/v/a.es.srt")


def test_a_mod_publishes_modified(monkeypatch, emitted, tmp_path, api_client, api_key, media_records):
    from api.subtitles import subtitles as api

    path = tmp_path / "v.es.srt"
    path.write_text("x")
    monkeypatch.setattr(api, "database", media_records)
    monkeypatch.setattr(api, "is_indexed_subtitle_path", lambda *_a: True)
    monkeypatch.setattr(api, "subtitles_apply_mods", lambda **_kw: str(path))
    monkeypatch.setattr(api, "postprocess_subtitles", lambda *_a: None)

    response = api_client.patch("/api/subtitles", headers={"X-API-KEY": api_key}, query_string={
        "action": "common", "language": "es", "path": str(path), "type": "movie", "id": 5})

    assert response.status_code == 204
    [event] = emitted
    assert (event.name, event.radarr_id, event.subtitle_path, event.language) == ("subtitle.modified", 5, str(path), "es")
    assert (event.video_path, event.extra) == ("/movies/m.mkv", {"action": "common"})


@pytest.mark.parametrize("media_type", ["series", "movie"])
def test_deleting_a_file_publishes_deleted(monkeypatch, emitted, tmp_path, media_records, media_type):
    from subtitles.tools import delete

    path = tmp_path / "v.es.srt"
    path.write_text("x")
    monkeypatch.setattr(delete, "database", media_records)
    for name in ("store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie", "event_stream",
                 "notify_sonarr", "notify_radarr", "call_external_webhook"):
        monkeypatch.setattr(delete, name, lambda *a, **kw: None)
    for key in ("use_plex", "use_jellyfin"):
        monkeypatch.setitem(settings.general, key, False)
    args = dict(media_type=media_type, language="es", forced=True, hi=False, media_path="/v/a.mkv",
                subtitles_path=str(path), sonarr_series_id=7, sonarr_episode_id=42, radarr_id=5)

    assert delete.delete_subtitles(**args) is True
    assert delete.delete_subtitles(**args) is False  # already gone: nothing happened

    [event] = emitted
    assert (event.name, event.language, event.forced, event.manual) == ("subtitle.deleted", "es", True, False)
    assert (event.video_path, event.subtitle_path) == ("/v/a.mkv", str(path))
    assert event.episode_id == (42 if media_type == "series" else None)


@pytest.fixture
def translation(monkeypatch, tmp_path):
    from subtitles.tools.translate import main

    video, source = tmp_path / "v.mkv", tmp_path / "v.en.srt"
    video.write_bytes(b"x")
    source.write_text("x")
    failures = {}

    def create(candidate, **kwargs):
        def translate(job_id=None):
            if candidate in failures:
                raise failures[candidate]
            return kwargs["dest_srt_file"]
        return SimpleNamespace(translate=translate)

    monkeypatch.setattr(main.TranslatorFactory, "create_translator", create)
    monkeypatch.setattr(main, "run_post_translation_hook", lambda **_kw: None)
    monkeypatch.setattr(main.jobs_queue, "update_job_name", lambda **_kw: None)
    monkeypatch.setattr(main, "resolve_translator_chain", lambda *a: ["gemini", "lingarr"])

    def run():
        return main.translate_subtitles_file(str(video), str(source), "en", "es", False, False, "episode", 7, 42,
                                             None, None, job_id=1)

    return SimpleNamespace(run=run, failures=failures, video=str(video))


def test_a_translation_publishes_translated_once(translation, emitted):
    dest = translation.run()

    [event] = emitted
    assert (event.name, event.service, event.language, event.episode_id) == ("subtitle.translated", "gemini", "es", 42)
    assert (event.video_path, event.subtitle_path) == (translation.video, dest)


def test_an_unreachable_translator_is_unavailable_until_it_works(translation, emitted):
    import requests

    translation.failures["gemini"] = requests.ConnectionError("https://h/x?key=s3cret")

    translation.run()
    translation.run()

    assert names(emitted) == ["service.unavailable", "subtitle.translated", "subtitle.translated"]
    assert (emitted[0].service, emitted[0].extra["kind"]) == ("gemini", "translator")
    assert "s3cret" not in emitted[0].message
    assert emitted[1].service == "lingarr"
    translation.failures.clear()
    translation.run()
    assert services.unavailable() == []


def test_a_translator_that_answers_badly_is_not_unavailable(translation, emitted):
    translation.failures["gemini"] = RuntimeError("bad output")

    translation.run()

    assert names(emitted) == ["subtitle.translated"]


def test_extracting_a_track_publishes_extracted(monkeypatch, emitted, tmp_path, media_records):
    from subtitles import embedded

    video = tmp_path / "v.mkv"
    video.write_bytes(b"x")
    data = SimpleNamespace(embedded_track_id=2, language="es", forced=False, hi=True, sonarrEpisodeId=42,
                           sonarrSeriesId=7, path=str(video), seriesTitle="Show", season=1, episode=2,
                           title="Pilot", imdbId="tt", tvdbId=1, tmdbId=2, radarrId=5, year="2019")
    monkeypatch.setattr(embedded, "database", mock.MagicMock(**{"execute.return_value.first.return_value": data}))
    stream = SimpleNamespace(index=2, codec_name="subrip", type="text", copy_args=lambda path: [path])
    monkeypatch.setattr(embedded, "FFprobeVideoContainer",
                        lambda _p: SimpleNamespace(get_subtitles=lambda: [stream]))
    monkeypatch.setattr(embedded, "get_binary", lambda _n: "/bin/true")
    monkeypatch.setattr(embedded.subprocess, "run", lambda command, **_kw: open(command[-1], "w").close())
    for name in ("set_chmod", "store_subtitles", "store_subtitles_movie", "event_stream", "history_log",
                 "history_log_movie", "notify_sonarr", "notify_radarr"):
        monkeypatch.setattr(embedded, name, lambda *a, **kw: None)
    monkeypatch.setattr(embedded.jobs_queue, "update_job_name", lambda **_kw: None)
    for key in ("use_plex", "use_jellyfin"):
        monkeypatch.setitem(settings.general, key, False)

    path = embedded.extract_embedded_subtitle(subtitles_id=1, media_type="episode", job_id=1)

    [event] = emitted
    assert (event.name, event.language, event.hi, event.manual) == ("subtitle.extracted", "es", True, False)
    assert (event.video_path, event.subtitle_path) == (str(video), path)
    assert event.message == f"{LABEL} : Spanish HI subtitles extracted from embedded track 2."


@pytest.mark.parametrize("media_type", ["episode", "movie"])
@pytest.mark.parametrize("signalr", [True, False])
def test_nothing_missing_on_import_does_not_need_the_legacy_option(monkeypatch, emitted, tmp_path, media_type,
                                                                   signalr):
    from radarr.sync import movies
    from sonarr.sync import episodes

    monkeypatch.setitem(settings.general, "notify_if_nothing_is_missing_for_signalr_event", False)
    video = tmp_path / "v.mkv"
    video.write_bytes(b"x")
    module = episodes if media_type == "episode" else movies

    module._publish_nothing_missing(42 if media_type == "episode" else 5, str(video), signalr)

    assert names(emitted) == (["import.nothing_missing"] if signalr else [])
    if signalr:
        title = LABEL if media_type == "episode" else "Film (2019)"
        assert emitted[0].message == f"{title} : There are no missing subtitles in this {media_type}."
        assert emitted[0].video_path == str(video)


def test_a_throttled_provider_is_unavailable_until_a_download_works(quiet_processing, monkeypatch, emitted):
    from subliminal.exceptions import ServiceUnavailable
    from app import get_providers

    monkeypatch.setattr(get_providers, "tp", {})
    monkeypatch.setattr(get_providers, "set_throttled_providers", lambda _d: None)
    monkeypatch.setattr(get_providers, "update_throttled_provider", lambda: None)
    monkeypatch.setattr(get_providers, "event_tracker", mock.MagicMock())
    monkeypatch.setattr(get_providers, "throttled_count", lambda _n: True)

    get_providers.provider_throttle("opensubtitlescom", ServiceUnavailable("https://h/?apikey=s3cret"))
    get_providers.provider_throttle("opensubtitlescom", ServiceUnavailable())

    [event] = emitted
    assert (event.name, event.service) == ("service.unavailable", "opensubtitlescom")
    assert event.message == "opensubtitlescom is unavailable: ServiceUnavailable, throttled for 20 minutes."

    quiet_processing.process()
    assert services.unavailable() == []
