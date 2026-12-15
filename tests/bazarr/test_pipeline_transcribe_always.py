# coding=utf-8
"""Groq engine selection, fallback to local Whisper, the lane gate and key hygiene in the pipeline."""
import logging
from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles.tools import groq_transcriber, pipeline


@pytest.fixture(autouse=True)
def _tracks_tagged_like_bazarr_says(monkeypatch):
    # These tests model files whose audio tracks are tagged with the language Bazarr reports, so the pipeline's
    # confirmation lets the hint through (tests/bazarr/test_pipeline_language_hint.py covers the other cases).
    monkeypatch.setattr(pipeline, '_file_audio_track_languages',
                        lambda _video, _ffprobe: ['ja', 'zh', 'en', 'es', 'ko', 'fr'])

KEY = 'gsk_super_secret_key'
SEGMENTS = [{'start': 1.0, 'end': 2.0, 'text': 'Konnichiwa'}]
SRT = '1\n00:00:01,000 --> 00:00:02,000\nKonnichiwa\n'


class _FakeProvider:
    def __init__(self, **_kwargs):
        pass

    def initialize(self):
        pass

    def terminate(self):
        pass

    def encode_audio_stream(self, _path, _ffmpeg, audio_stream_language=None):
        return b'audio'


@pytest.fixture
def engine(monkeypatch):
    import subliminal_patch.providers.whisperai as whisperai

    monkeypatch.setattr(whisperai, 'WhisperAIProvider', _FakeProvider)
    monkeypatch.setitem(settings.whisperai, 'engine', 'groq')
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', KEY)
    monkeypatch.setitem(settings.whisperai, 'groq_model', 'whisper-large-v3-turbo')
    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    state = SimpleNamespace(groq=[], local=[], groq_result=(SEGMENTS, 'japanese'))

    def fake_groq(audio, ffmpeg, key, model, language, timeout):
        state.groq.append((key, model, language))
        if isinstance(state.groq_result, Exception):
            raise state.groq_result
        return state.groq_result

    def fake_post(url, params=None, files=None, timeout=None):
        state.local.append(dict(params))
        payload = {'language': 'ja', 'segments': SEGMENTS}
        return SimpleNamespace(json=lambda: payload, raise_for_status=lambda: None)

    monkeypatch.setattr(groq_transcriber, 'transcribe', fake_groq)
    monkeypatch.setattr(pipeline.requests, 'post', fake_post)
    return state


def test_groq_selected_with_key_builds_the_srt_from_segments(engine):
    text, code = pipeline._transcribe_with_whisper_service('/x/V.mkv', 'ja', target_languages=['es'])

    assert (text, code) == (SRT, 'ja')
    assert engine.groq == [(KEY, 'whisper-large-v3-turbo', 'ja')]
    assert engine.local == []


def test_groq_detected_language_name_is_normalized_when_the_track_is_untagged(engine):
    text, code = pipeline._transcribe_with_whisper_service('/x/V.mkv', None, target_languages=['es'])

    assert code == 'ja'
    assert engine.groq[0][2] is None


@pytest.mark.parametrize('failure', [
    groq_transcriber.GroqError('Groq answered HTTP 429'),
    groq_transcriber.GroqAudioTooLarge('compressed audio is 26.0 MB'),
    pipeline.requests.ConnectionError('boom'),
])
def test_groq_failure_falls_back_to_local_whisper(engine, failure, caplog):
    engine.groq_result = failure

    with caplog.at_level(logging.INFO):
        text, code = pipeline._transcribe_with_whisper_service('/x/V.mkv', 'ja', target_languages=['es'])

    assert (text, code) == (SRT, 'ja')
    assert engine.local[0]['task'] == 'transcribe'
    assert 'falling back to local Whisper' in caplog.text
    assert KEY not in caplog.text


def test_groq_failure_without_a_local_endpoint_fails_cleanly(engine, monkeypatch, caplog):
    monkeypatch.setitem(settings.whisperai, 'endpoint', '')
    engine.groq_result = groq_transcriber.GroqError('Groq answered HTTP 429')

    with caplog.at_level(logging.DEBUG):
        assert pipeline._transcribe_with_whisper_service('/x/V.mkv', 'ja') == (None, None)

    assert engine.local == []
    assert KEY not in caplog.text


def test_groq_engine_without_key_uses_local(engine, monkeypatch):
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', '')

    text, _code = pipeline._transcribe_with_whisper_service('/x/V.mkv', 'ja')

    assert text == SRT and engine.groq == [] and len(engine.local) == 1


def test_groq_job_reports_the_same_progress_stages(engine, monkeypatch):
    updates = []
    monkeypatch.setattr(pipeline.jobs_queue, 'update_job_progress',
                        lambda job_id=None, progress_value=None, progress_max=None, progress_message='':
                        updates.append(progress_message) or True)
    monkeypatch.setattr(pipeline.jobs_queue, 'raise_if_cancel_requested', lambda _id: None)

    pipeline._transcribe_with_whisper_service('/x/V.mkv', 'ja', job_id=4)

    assert updates[0] == 'Extracting audio'
    assert any(m.startswith('Transcribing') for m in updates)
    assert updates[-1] == 'Saving the Whisper subtitle'


@pytest.mark.parametrize('engine_name, key, endpoint, expected', [
    ('groq', KEY, '', True),
    ('groq', '', '', False),
    ('local', KEY, '', False),
    ('local', '', 'http://whisper:9000', True),
    ('groq', '', 'http://whisper:9000', True),
])
def test_lane_gate(monkeypatch, engine_name, key, endpoint, expected):
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', True)
    monkeypatch.setitem(settings.whisperai, 'engine', engine_name)
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', key)
    monkeypatch.setitem(settings.whisperai, 'endpoint', endpoint)

    assert pipeline._whisper_lane_available() is expected


def test_lane_gate_needs_the_switch(monkeypatch):
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', False)
    monkeypatch.setitem(settings.whisperai, 'engine', 'groq')
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', KEY)

    assert pipeline._whisper_lane_available() is False


def test_config_defaults():
    assert settings.whisperai.engine == 'local'
    assert settings.whisperai.groq_model == 'whisper-large-v3-turbo'
    assert settings.whisperai.groq_api_key == ''
