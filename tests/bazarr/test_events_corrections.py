# coding=utf-8
"""Regressions found reviewing the emitted events."""
import datetime as dt
import importlib
import shlex
import sys
import threading
import time
from io import BytesIO
from types import SimpleNamespace
from unittest import mock

import pytest
import requests
from subzero.language import Language

from app.config import settings
from app.events import Event, delivery, repository, services
from app.events.adapters import ADAPTERS
from test_events_emission import quiet_processing  # noqa: F401 (fixture)
from test_events_flow import engine, flow, of, run_flow  # noqa: F401 (fixtures)
from test_flow_engine import SRT
from utilities.post_processing import pp_replace


@pytest.fixture
def provider(monkeypatch):
    """One provider with the real throttling."""
    from app import get_providers as gp

    monkeypatch.setattr(gp, "set_throttled_providers", lambda data: None)
    monkeypatch.setattr(gp, "event_stream", lambda **kw: None)
    monkeypatch.setattr(gp.event_tracker, "track_throttling", lambda **kw: None)
    monkeypatch.setattr(gp, "_provider_names", lambda names: ["prov"])
    monkeypatch.setattr(gp, "tp", {})

    def outage():
        gp.provider_throttle("prov", gp.DownloadLimitExceeded("limit"))

    def expire():
        name, _until, desc = gp.tp["prov"]
        gp.tp["prov"] = (name, dt.datetime.now() - dt.timedelta(seconds=1), desc)
        assert gp.get_providers() == ["prov"]

    return SimpleNamespace(outage=outage, expire=expire)


@pytest.mark.parametrize("answered, discarded, announced", [(True, set(), 2), (True, {"prov"}, 1), (False, set(), 1)])
def test_a_provider_outage_ends_when_it_answers_without_an_error(provider, emitted, answered, discarded, announced):
    from subtitles import download

    provider.outage()
    provider.expire()
    assert services.unavailable() == []  # an expired wait neither announces nor ends the outage
    if answered:
        pool = SimpleNamespace(discarded_providers=discarded, initialized_providers={"prov": object()})
        download._mark_working_providers(pool, ["prov"])
    provider.outage()

    assert [e.name for e in emitted] == ["service.unavailable"] * announced


@pytest.mark.parametrize("case", ["episode_only_provider_for_a_movie", "video_already_has_the_language"])
def test_a_search_that_did_not_ask_the_provider_does_not_end_its_outage(emitted, case):
    from subliminal.video import Movie
    from subliminal_patch.core import SZProviderPool
    from subliminal_patch.core_persistent import download_best_subtitles
    from subtitles import download

    name, video, language = "tvsubtitles", Movie("/m/Film.2019.mkv", "Film", year=2019), Language("eng")
    if case == "video_already_has_the_language":
        name = "opensubtitlescom"
        video.subtitle_languages = {language}
    services.mark_unavailable("provider", name, "throttled")
    services.mark_expired("provider", name)
    pool = SZProviderPool(providers=[name], provider_configs={})

    download_best_subtitles({video}, {language}, pool)
    assert not pool.initialized_providers  # the pool creates a provider only when it queries it
    download._mark_working_providers(pool, [name], language)
    services.mark_unavailable("provider", name, "throttled")  # still down the next time it is asked

    assert services.in_outage("provider") == [name]
    assert [event.name for event in emitted] == ["service.unavailable"]


def test_a_provider_that_was_not_asked_for_the_language_has_not_answered(provider, emitted, monkeypatch):
    from subtitles import download

    class Registry(dict):
        def names(self):
            return list(self)

    monkeypatch.setattr(download, "provider_registry", Registry(prov=SimpleNamespace(languages={Language("eng")})))
    provider.outage()
    provider.expire()

    pool = SimpleNamespace(discarded_providers=set(), initialized_providers={"prov": object()})
    download._mark_working_providers(pool, ["prov"], Language("spa"))
    provider.outage()

    assert len(emitted) == 1


@pytest.mark.parametrize("kind, service", [("translator", "gemini"), ("audio", "groq")])
def test_translators_and_audio_engines_are_announced_again_after_they_answer(emitted, kind, service):
    services.mark_unavailable(kind, service, "down")
    services.mark_available(kind, service)
    services.mark_unavailable(kind, service, "down")

    assert len(emitted) == 2


@pytest.mark.parametrize("media_type", ["episode", "movie"])
def test_a_transcription_does_not_change_the_upgrade_selection(monkeypatch, emitted, memory_session, media_type):
    import radarr.history
    import sonarr.history
    from app.database import (TableEpisodes, TableHistory, TableHistoryMovie, TableMovies, TableShows, insert)
    from subtitles import upgrade
    from subtitles.tools import pipeline

    common = dict(action=1, video_path="/m/v.mkv", language="en", provider="opensubtitles", score=60,
                  score_out_of=120, timestamp=dt.datetime.now() - dt.timedelta(hours=1), description="d",
                  subtitles_path="/m/v.en.srt")
    if media_type == "movie":
        memory_session.execute(insert(TableMovies).values(radarrId=5, path="/m/v.mkv", title="Film", tmdbId=2,
                                                          tags="[]", monitored="True"))
        memory_session.execute(insert(TableHistoryMovie).values(radarrId=5, **common))
        select_upgradable, table = upgrade.get_upgradable_movies_subtitles, TableHistoryMovie
    else:
        memory_session.execute(insert(TableShows).values(sonarrSeriesId=7, path="/m", title="Show", tags="[]"))
        memory_session.execute(insert(TableEpisodes).values(sonarrEpisodeId=5, sonarrSeriesId=7, path="/m/v.mkv",
                                                            season=1, episode=1, title="Pilot", monitored="True"))
        memory_session.execute(insert(TableHistory).values(sonarrSeriesId=7, sonarrEpisodeId=5, **common))
        select_upgradable, table = upgrade.get_upgradable_episode_subtitles, TableHistory
    memory_session.commit()
    monkeypatch.setattr(upgrade, "database", memory_session)
    for module in (radarr.history, sonarr.history):
        monkeypatch.setattr(module, "database", memory_session)
        monkeypatch.setattr(module, "event_stream", lambda **kw: None)
    monkeypatch.setitem(settings.general, "upgrade_subs", True)
    monkeypatch.setitem(settings.general, "days_to_upgrade_subs", 7)

    before = select_upgradable()
    run = pipeline._FlowRun(media_type, 5, SimpleNamespace(sonarrSeriesId=7), "/m/v.mkv", [])
    pipeline._record_transcription(run, "/m/v.Whisper.en.srt", "en", "groq")

    assert sorted(row.action for row in memory_session.query(table).all()) == [1, 8]
    assert before and select_upgradable() == before


@pytest.mark.parametrize("action, engine_name", [(8, "groq"), (8, "antigravity"), (8, "whisperai"), (1, "whisperai")])
def test_the_origin_of_a_transcription(action, engine_name):
    from subtitles import origin

    assert action in origin._ORIGIN_ACTIONS
    entry = SimpleNamespace(action=action, provider=engine_name, score=None, score_out_of=None, description="")
    result = origin._from_history(entry)

    assert (result["kind"], result["engine"]) == ("generated", engine_name)


def sync_settings(monkeypatch, engine_name, debug):
    from subtitles import sync

    for key, value in (("use_subsync", True), ("engine", engine_name), ("debug", debug), ("lapse_url", ""),
                       ("lapse_path", "/bin/true"), ("use_subsync_threshold", False), ("force_audio", False),
                       ("use_original_language", False), ("auto_use_original_language", False)):
        monkeypatch.setitem(settings.subsync, key, value)
    monkeypatch.setattr(sync.jobs_queue, "update_job_name", lambda **kw: None)
    monkeypatch.setattr(sync.jobs_queue, "update_job_progress", lambda **kw: None)
    return sync


@pytest.mark.parametrize("engine_name", ["lapse", "ffsubsync"])
@pytest.mark.parametrize("debug", [False, True])
def test_modified_follows_whether_the_sync_rewrote_the_file(monkeypatch, emitted, tmp_path, engine_name, debug):
    from subtitles.tools import lapse, subsyncer

    sync = sync_settings(monkeypatch, engine_name, debug)
    srt = tmp_path / "a.en.srt"
    srt.write_text("old")

    def run_lapse(self, exe, source, srt_path, srtout, options, job_id):
        open(srtout, "w").write("new")
        return {"verdict": "solid", "offset_ms": 1000, "ratio": 1.0, "parts": 1}

    def run_ffsubsync(self, args):
        open(self.srtout, "w").write("new")
        return {"sync_was_successful": True, "offset_seconds": 1, "framerate_scale_factor": 1}

    monkeypatch.setattr(lapse.LapseSyncer, "_run_local", run_lapse)
    monkeypatch.setattr(lapse.LapseSyncer, "_log_history", staticmethod(lambda *a: None))
    monkeypatch.setattr(subsyncer.SubSyncer, "_run_in_subprocess", run_ffsubsync)
    monkeypatch.setattr(subsyncer, "get_binary", lambda _n: "/bin/true")
    monkeypatch.setattr(subsyncer, "history_log", lambda **kw: None)

    sync.sync_subtitles(video_path=str(tmp_path / "a.mkv"), srt_path=str(srt), srt_lang="en", forced=False, hi=False,
                        percent_score=0, sonarr_series_id=1, sonarr_episode_id=2, job_id=9)

    rewritten = engine_name == "lapse" or not debug
    assert (srt.read_text() == "new") is rewritten
    assert [e.name for e in emitted] == (["subtitle.modified"] if rewritten else [])


@pytest.mark.parametrize("name, forced, hi", [("ep.en.hi.srt", "False", "True"), ("ep.en.forced.srt", "True", "False")])
def test_remove_hi_describes_the_file_it_wrote(monkeypatch, emitted, tmp_path, api_client, api_key, indexed_subtitles,
                                               name, forced, hi):
    from api.subtitles import subtitles as api

    video = tmp_path / "ep.mkv"
    video.write_bytes(b"0")
    srt = tmp_path / name
    srt.write_text("1\n00:00:01,000 --> 00:00:02,000\n[DOOR] Hello\n")
    indexed_subtitles(str(srt))
    import app.database as db
    db.database.execute(db.update(db.TableEpisodes).values(path=str(video)))
    monkeypatch.setattr(api, "database", db.database)
    monkeypatch.setattr(api, "postprocess_subtitles", lambda *a: None)

    response = api_client.patch("/api/subtitles", headers={"X-API-KEY": api_key}, data={
        "action": "remove_HI", "language": "en", "path": str(srt), "type": "episode", "id": 1,
        "forced": forced, "hi": hi})

    assert response.status_code == 204, response.data
    [event] = emitted
    assert event.subtitle_path == str(tmp_path / "ep.en.srt") and not srt.exists()
    assert (event.language, event.hi, event.forced) == ("en", False, False)
    assert event.payload()["message"] == "English subtitles modified."


def test_pending_events_are_delivered_within_a_bounded_time(monkeypatch):
    release, delivered = threading.Event(), []

    def deliver(event):
        release.wait(5)
        delivered.append(event.name)

    monkeypatch.undo()  # the real queue and worker
    monkeypatch.setattr(delivery, "deliver", deliver)
    monkeypatch.setattr(delivery, "database", mock.MagicMock())
    delivery.emit(Event("queue.finished"))

    started = time.monotonic()
    assert delivery.flush(timeout=0.2) is False
    assert time.monotonic() - started < 2 and delivered == []
    release.set()
    assert delivery.flush(timeout=5) is True
    assert delivered == ["queue.finished"]


@pytest.mark.parametrize("action", ["shutdown", "restart"])
def test_shutdown_and_restart_deliver_pending_events_before_closing(monkeypatch, action):
    monkeypatch.setattr("app.wsgi_server.create_web_server", lambda *a, **kw: mock.MagicMock())
    monkeypatch.delitem(sys.modules, "app.server", raising=False)
    server = importlib.import_module("app.server")
    calls = []
    monkeypatch.setattr(server, "flush_events", lambda timeout: calls.append(("flush", timeout)))
    monkeypatch.setattr(server, "close_database", lambda: calls.append(("close",)))
    for name in ("stop_bazarr", "restart_bazarr"):
        monkeypatch.setattr(server, name, lambda *a: calls.append(("exit",)))

    getattr(server.webserver, action)()

    assert calls == [("flush", 10), ("close",), ("exit",)]
    sys.modules.pop("app.server", None)


@pytest.mark.parametrize("text", [
    "sent Authorization: Basic dXNlcjpwYXNz", "{'Authorization': 'Basic dXNlcjpwYXNz', 'a': 1}",
    "Proxy-Authorization: Digest username=\"u\", response=\"dXNlcjpwYXNz\"", "X-Api-Key: dXNlcjpwYXNz",
    "Cookie: a=1; session=dXNlcjpwYXNz", "authorization=Token dXNlcjpwYXNz"])
def test_scrub_hides_the_whole_value_of_an_authorization_header(text):
    assert "dXNlcjpwYXNz" not in services.scrub(text)


PLACEHOLDERS = ["directory", "episode", "episode_name", "subtitles", "subtitles_language",
                "subtitles_language_code2", "subtitles_language_code3", "subtitles_language_code2_dot",
                "subtitles_language_code3_dot", "episode_language", "episode_language_code2",
                "episode_language_code3", "score", "subtitle_id", "provider", "uploader", "release_info",
                "series_id", "episode_id"]


def assert_variables_match_the_command(event, command_args):
    """``command_args`` are what the command got for every placeholder, written as name=value."""
    values = dict(arg.split("=", 1) for arg in command_args)
    # an upload of a movie hands the command the text "None" for the series it does not have; the variable stays empty
    if event.media_type == "movie" and values["series_id"] == "None":
        values["series_id"] = ""
    assert {name: event.variables()[name] for name in PLACEHOLDERS} == values


def command_template():
    return " ".join(["cmd"] + [f'"{name}={{{{{name}}}}}"' for name in PLACEHOLDERS])


@pytest.fixture
def every_placeholder(monkeypatch):
    """Make pp_replace give name=value for each placeholder, empty ones included."""

    def replace(command, *values):
        args = []
        for name in PLACEHOLDERS:
            found = pp_replace(f'"{{{{{name}}}}}"', *values)
            args.append(f"{name}={found[0] if found else ''}")
        return args

    return replace


@pytest.mark.parametrize("media_type", ["series", "movie"])
def test_upload_variables_have_the_command_values(monkeypatch, emitted, media_records, every_placeholder, tmp_path,
                                                  media_type):
    from subtitles import upload

    commands = []
    metadata = SimpleNamespace(profileId=None, sonarrSeriesId=7, sonarrEpisodeId=42, radarrId=5, imdbId="tt",
                               season=1, episode=2, tvdbId=1, tmdbId=2, audio_language=None)
    monkeypatch.setattr(upload, "database", mock.MagicMock(**{"execute.return_value.first.return_value": metadata}))
    for name in ("store_subtitles", "store_subtitles_movie", "history_log", "history_log_movie", "event_stream",
                 "set_chmod", "notify_sonarr", "notify_radarr", "sync_subtitles"):
        monkeypatch.setattr(upload, name, lambda *a, **kw: None)
    monkeypatch.setattr(upload, "get_profiles_list", lambda profile_id: {})
    monkeypatch.setattr(upload, "get_audio_profile_languages", lambda *_a: [])
    monkeypatch.setattr(upload, "save_subtitles",
                        lambda *a, **kw: [SimpleNamespace(storage_path=str(tmp_path / "v.es.srt"))])
    monkeypatch.setattr(upload, "pp_replace", every_placeholder)
    monkeypatch.setattr(upload, "postprocessing", lambda args, path: commands.append(args))
    for key, value in (("use_postprocessing", True), ("use_plex", False), ("use_jellyfin", False),
                       ("subzero_mods", ""), ("utf8_encode", False), ("chmod_enabled", False)):
        monkeypatch.setitem(settings.general, key, value)

    upload.manual_upload_subtitle(path=str(tmp_path / "v.mkv"), language="es", forced=False, hi=True,
                                  media_type=media_type, subtitle=BytesIO(SRT.encode()), audio_language=None,
                                  sonarrSeriesId=7 if media_type == "series" else None,
                                  sonarrEpisodeId=42 if media_type == "series" else None,
                                  radarrId=5 if media_type == "movie" else None, filename="v.srt", job_id=1)

    assert_variables_match_the_command(emitted[0], commands[0])


@pytest.mark.parametrize("language", [Language("spa"), Language("spa", hi=True), Language("spa", forced=True)])
def test_download_variables_have_the_command_values(quiet_processing, monkeypatch, emitted, every_placeholder,
                                                    language):
    from subtitles import processing
    from subtitles.tools import pipeline

    monkeypatch.setattr("subtitles.indexer.series.store_subtitles", lambda *_a: None)
    monkeypatch.setattr("sonarr.history.history_log", lambda *a, **kw: None)
    monkeypatch.setattr(processing, "pp_replace", every_placeholder)
    subtitle = SimpleNamespace(provider_name="opensubtitlescom", uploader="bob", release_info="rel",
                               storage_path=quiet_processing.subtitle_path, id="s1", score=180, matches=set(),
                               language=language)

    result = quiet_processing.process(subtitle=subtitle)
    pipeline._index_media_subtitles("episode", 42, result)

    assert_variables_match_the_command(emitted[0], quiet_processing.commands[0])


@pytest.fixture
def translate(monkeypatch, tmp_path):
    """translate_subtitles_file with a real Lingarr service whose HTTP call is replaced."""
    from subtitles.tools.translate import main
    from subtitles.tools.translate.services import lingarr_translator

    video, source = tmp_path / "v.mkv", tmp_path / "v.en.srt"
    video.write_bytes(b"x")
    monkeypatch.setattr(main, "resolve_translator_chain", lambda *a: ["lingarr"])
    monkeypatch.setattr(main.jobs_queue, "update_job_name", lambda **kw: None)
    monkeypatch.setattr(lingarr_translator.jobs_queue, "update_job_progress", lambda **kw: None)
    monkeypatch.setattr(lingarr_translator.LingarrTranslatorService, "_translate_content",
                        lambda self, lines, job_id=None: [{"position": i, "line": "hola"} for i in range(len(lines))])
    monkeypatch.setattr(lingarr_translator, "history_log", lambda **kw: None)

    def run(content, hi=False):
        source.write_text(content)
        return main.translate_subtitles_file(str(video), str(source), "en", "es", False, hi, "episode", 7, 42, None,
                                             None, job_id=1)

    return SimpleNamespace(run=run, video=str(video), main=main)


NO_LINES = "[Script Info]\n\n[V4+ Styles]\n\n[Events]\n"


@pytest.mark.parametrize("content, published", [(SRT, ["subtitle.translated"]), (NO_LINES, [])])
def test_translated_is_published_only_when_a_file_was_written(translate, emitted, content, published):
    translate.run(content)

    assert [e.name for e in emitted] == published


def test_translation_variables_have_the_command_values(translate, emitted, monkeypatch, every_placeholder,
                                                       media_records):
    from subtitles.tools.translate.core import post_translation

    commands = []
    monkeypatch.setattr(post_translation, "resolve_post_translation_command", lambda: "cmd")
    monkeypatch.setattr(post_translation, "pp_replace", every_placeholder)
    monkeypatch.setattr(post_translation, "postprocessing", lambda args, path, env=None: commands.append(args))
    monkeypatch.setattr(post_translation, "set_chmod", lambda **kw: None)

    translate.run(SRT, hi=True)

    assert_variables_match_the_command(emitted[0], commands[0])


def test_queue_finished_is_sent_when_every_job_is_cancelled(emitted, monkeypatch):
    from app.jobs_queue import JobCanceled, JobsQueue

    def cancelled(job_id=None):
        raise JobCanceled

    monkeypatch.setitem(globals(), "cancelled", cancelled)
    monkeypatch.setattr("app.jobs_queue.event_stream", lambda **kw: None)
    queue = JobsQueue()
    queue.feed_jobs_pending_queue("running", __name__, "cancelled", queue_lane="search")
    pending = queue.feed_jobs_pending_queue("pending", __name__, "cancelled", kwargs={"x": 1}, queue_lane="search")

    queue._run_job(job_instance=queue._reserve_next_runnable_job(), reserved=True)
    assert emitted == []
    queue.remove_job_from_pending_queue(pending)

    assert [(e.name, e.extra) for e in emitted] == [("queue.finished", {"finished": 0, "failed": 0, "cancelled": 2})]


@pytest.mark.parametrize("found", [True, False])
def test_the_translate_step_fails_only_without_a_subtitle(flow, emitted, monkeypatch, found):  # noqa: F811
    from subtitles.tools import pipeline

    flow.configure(disabled=["existing", "audio"])
    flow.online = {"en"} if found else set()
    flow.embedded = {"en"}

    def broken_extraction(*_a, **_kw):
        pipeline._report_step_error(RuntimeError("cannot extract"))

    monkeypatch.setattr(pipeline, "extract_and_persist_embedded_subtitle", broken_extraction)

    run_flow(flow)

    assert len(of(emitted, "step.failed")) == (0 if found else 1)


def test_a_step_that_failed_after_writing_the_subtitle_is_not_reported(flow, emitted, monkeypatch):  # noqa: F811
    from subtitles.tools import pipeline

    flow.configure(disabled=["audio"])
    flow.online = {"en"}

    def translate_then_fail(**kwargs):
        flow._translate(**kwargs)
        raise RuntimeError("after the file")

    monkeypatch.setattr(pipeline, "translate_subtitles_file", translate_then_fail)

    run_flow(flow)

    assert of(emitted, "step.failed") == []


def test_a_step_is_reported_once_per_run_across_jobs(flow, emitted, monkeypatch):  # noqa: F811
    from subtitles.tools import pipeline

    flow.configure()
    flow.transcription = (SRT, "ja")
    flow.translation_error = RuntimeError("translator down")
    real = pipeline._resolve_translation_source

    def fail_first(run, targets):
        monkeypatch.setattr(pipeline, "_resolve_translation_source", real)
        raise RuntimeError("cannot resolve")

    monkeypatch.setattr(pipeline, "_resolve_translation_source", fail_first)

    run_flow(flow)

    assert [e.extra["step"] for e in of(emitted, "step.failed")] == ["translate"]
    assert any(job["func"] == "run_pipeline_translate_stage" for job in flow.jobs)
