# coding=utf-8
"""What the subtitle flow publishes: generated and extracted files, no result, failed steps and audio engines."""
from types import SimpleNamespace

import pytest
import requests

from app.config import settings
from app.events import services
from subtitles import origin
from subtitles.tools import pipeline

from test_flow_engine import LABEL, FlowRun

pytestmark = pytest.mark.usefixtures("media_records")


@pytest.fixture
def flow(monkeypatch, tmp_path, media_records):
    run = FlowRun(monkeypatch, tmp_path)
    history = []
    monkeypatch.setattr("sonarr.history.history_log", lambda *a, **kw: history.append((a, kw)))
    monkeypatch.setattr("radarr.history.history_log_movie", lambda *a, **kw: history.append((a, kw)))
    monkeypatch.setattr("subtitles.wanted_state.record_failed_subtitle_attempts", lambda *_a: None)
    run.history = history
    return run


def run_flow(flow, targets=("es",), trigger="wanted"):
    done = len(flow.jobs)
    pipeline.enqueue_subtitle_pipeline("episode", 42, target_languages=list(targets), trigger=trigger)
    while done < len(flow.jobs):
        job = flow.jobs[done]
        done += 1
        try:
            flow.results.append(getattr(pipeline, job["func"])(**job["kwargs"], job_id=None))
        except Exception as error:
            flow.errors.append(error)


def of(emitted, name):
    return [event for event in emitted if event.name == name]


@pytest.mark.parametrize("trigger", ["wanted", "import"])
def test_no_result_is_published_once_with_every_target_left(flow, emitted, trigger):
    flow.configure(disabled=["audio"])

    run_flow(flow, ["es", "fr:forced"], trigger)

    [event] = of(emitted, "flow.no_result")
    assert event.extra == {"targets": ["es", "fr:forced"]}
    assert (event.language, event.episode_id, event.video_path) == (None, 42, flow.video)


def test_no_result_names_the_language_of_a_single_target(flow, emitted):
    flow.configure(disabled=["audio"])

    run_flow(flow, ["es:hi"])

    [event] = of(emitted, "flow.no_result")
    assert (event.language, event.hi, event.forced, event.extra) == ("es", True, False, {"targets": ["es:hi"]})


def test_a_found_subtitle_publishes_no_failure(flow, emitted):
    flow.online = {"es"}

    run_flow(flow)

    assert of(emitted, "flow.no_result") == [] and of(emitted, "step.failed") == []


def test_a_step_that_raised_is_published_once_with_its_reason(flow, emitted):
    flow.configure(disabled=["audio", "translate"])
    flow.broken = {"online": RuntimeError("boom at https://h/x?apikey=s3cret")}

    run_flow(flow, ["es", "fr"])

    [event] = of(emitted, "step.failed")
    assert event.extra == {"step": "search"}
    assert "boom" in event.message and "s3cret" not in event.message
    assert len(of(emitted, "flow.no_result")) == 1


def test_a_failed_translation_names_the_translator(flow, emitted):
    flow.configure(disabled=["audio"])
    flow.online = {"en"}
    error = RuntimeError("All translation providers failed")
    error.service = "gemini"
    flow.translation_error = error

    run_flow(flow)

    [event] = of(emitted, "step.failed")
    assert (event.service, event.extra) == ("gemini", {"step": "translate"})


def test_a_generated_subtitle_publishes_generated_and_is_recorded(flow, emitted, monkeypatch):
    flow.configure(disabled=["translate"])
    monkeypatch.setitem(settings.general, "use_m49_language_tag", False)

    run_flow(flow, ["ja"])

    [event] = of(emitted, "subtitle.generated")
    assert (event.service, event.language, event.video_path) == ("whisperai", "ja", flow.video)
    assert event.subtitle_path.endswith(".Whisper.ja.srt")
    [(args, _kwargs)] = flow.history
    action, series_id, episode_id, result = args
    assert (action, series_id, episode_id, result.provider, result.language_code) == (8, 7, 42, "whisperai", "ja")
    assert (result.path, result.subs_path) == (flow.video, event.subtitle_path)
    # No score: the upgrade task selects rows whose score can be beaten, and it must leave a transcription alone
    assert result.score is None
    assert result.message == "Japanese subtitles generated from audio by whisperai."


def test_a_reused_transcription_is_neither_published_nor_recorded_again(flow, emitted):
    flow.configure(disabled=["translate"])
    flow.write("Whisper.ja.srt")

    run_flow(flow, ["ja"])

    assert of(emitted, "subtitle.generated") == [] and flow.history == []


class Response:
    def raise_for_status(self):
        pass

    def json(self):
        return {"segments": [{"start": 0, "end": 1, "text": "hi"}], "language": "ja"}


@pytest.fixture
def engine(monkeypatch):
    """The real transcription with the audio extraction and the engines replaced."""
    provider = SimpleNamespace(initialize=lambda: None, terminate=lambda: None,
                               encode_audio_stream=lambda *_a: b"\0" * 32000)
    monkeypatch.setattr("subliminal_patch.providers.whisperai.WhisperAIProvider", lambda **_kw: provider)
    monkeypatch.setattr("app.get_providers.get_providers_auth", lambda: {"whisperai": {"ffmpeg_path": "ffmpeg"}})
    monkeypatch.setitem(settings.whisperai, "endpoint", "http://whisper:9000")
    monkeypatch.setitem(settings.whisperai, "engines", ["groq", "local"])
    monkeypatch.setitem(settings.whisperai, "groq_api_key", "k")
    groq = SimpleNamespace(error=None)

    def transcribe(*_a):
        if groq.error:
            raise groq.error
        return [{"start": 0, "end": 1, "text": "hi"}], "ja"

    monkeypatch.setattr(pipeline.groq_transcriber, "transcribe", transcribe)
    groq.local_error = None

    def post(*_a, **_kw):
        if groq.local_error:
            raise groq.local_error
        return Response()

    monkeypatch.setattr(pipeline.requests, "post", post)
    return groq


@pytest.mark.parametrize("fails, service", [(False, "groq"), (True, "whisperai")])
def test_the_generated_service_is_the_engine_that_answered(flow, emitted, engine, monkeypatch, fails, service):
    flow.configure(disabled=["translate"])
    monkeypatch.setattr(pipeline, "_transcribe_with_whisper_service", _REAL_TRANSCRIBE)
    engine.error = requests.ConnectionError() if fails else None

    run_flow(flow, ["ja"])

    assert [e.service for e in of(emitted, "subtitle.generated")] == [service]
    assert flow.history[0][0][3].provider == service
    assert of(emitted, "step.failed") == []
    assert [e.service for e in of(emitted, "service.unavailable")] == (["groq"] if fails else [])


def test_an_unreachable_audio_engine_is_unavailable_and_fails_the_step(flow, emitted, engine, monkeypatch):
    flow.configure(disabled=["translate"])
    monkeypatch.setattr(pipeline, "_transcribe_with_whisper_service", _REAL_TRANSCRIBE)
    monkeypatch.setitem(settings.whisperai, "endpoint", "")
    engine.error = requests.ConnectionError()

    run_flow(flow, ["ja"])
    run_flow(flow, ["ja"])

    assert [(e.service, e.extra["kind"]) for e in of(emitted, "service.unavailable")] == [("groq", "audio")]
    assert [(e.service, e.extra["step"]) for e in of(emitted, "step.failed")] == [("groq", "audio")] * 2

    engine.error = None
    run_flow(flow, ["ja"])
    assert services.unavailable() == []


def test_an_unreachable_local_whisper_is_unavailable(flow, emitted, engine, monkeypatch):
    flow.configure(disabled=["translate"])
    monkeypatch.setattr(pipeline, "_transcribe_with_whisper_service", _REAL_TRANSCRIBE)
    monkeypatch.setitem(settings.whisperai, "engines", ["local"])
    engine.local_error = requests.ConnectionError()

    run_flow(flow, ["ja"])

    assert [e.service for e in of(emitted, "service.unavailable")] == ["whisperai"]
    assert [e.service for e in of(emitted, "step.failed")] == ["whisperai"]


_REAL_TRANSCRIBE = pipeline._transcribe_with_whisper_service
_REAL_EXTRACT = pipeline.extract_and_persist_embedded_subtitle


def test_a_track_extracted_by_the_flow_publishes_extracted(flow, emitted, monkeypatch):
    flow.embedded = {"es"}
    monkeypatch.setattr(pipeline, "extract_and_persist_embedded_subtitle", _REAL_EXTRACT)

    def extract(_video, _track, folder, code2, check_cancel=None):
        path = f"{folder}/{code2}.srt"
        with open(path, "w") as handle:
            handle.write("x")
        return path

    monkeypatch.setattr(pipeline, "extract_embedded_track", extract)

    run_flow(flow)

    [event] = of(emitted, "subtitle.extracted")
    assert (event.language, event.episode_id, event.video_path) == ("es", 42, flow.video)
    assert event.subtitle_path.endswith(".es.srt")


@pytest.mark.parametrize("engine_name", ["whisperai", "groq", "antigravity"])
def test_the_origin_of_a_transcription_names_its_engine(engine_name):
    entry = SimpleNamespace(action=8, provider=engine_name, score=None, score_out_of=None, description="")

    assert origin._from_history(entry) == {"kind": "generated", "provider": None, "score": None, "translator": None,
                                           "source_language": None, "engine": engine_name}
