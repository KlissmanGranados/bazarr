# coding=utf-8
"""Whisper jobs report an estimated percentage and a canceled job produces nothing."""
import time
from types import SimpleNamespace

import pytest

from app.config import settings
from app.jobs_queue import JobCanceled
from subtitles.tools import pipeline

AUDIO_SECONDS = 60
PCM_BYTES_PER_SECOND = 32000  # Whisper audio is 16 kHz mono 16-bit PCM


@pytest.fixture(autouse=True)
def _translate_on(monkeypatch):
    # without the Translate step, audio only serves a target in its own language
    monkeypatch.setitem(settings.flow, 'translate_enabled', True)


class _FakeWhisperProvider:
    def __init__(self, **_kwargs):
        pass

    def initialize(self):
        pass

    def terminate(self):
        pass

    def encode_audio_stream(self, _path, _ffmpeg, audio_stream_language=None):
        return b'\0' * (AUDIO_SECONDS * PCM_BYTES_PER_SECOND)


@pytest.fixture
def progress(monkeypatch):
    import subliminal_patch.providers.whisperai as whisperai

    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setitem(settings.whisperai, 'engines', ['local'])
    monkeypatch.setattr(whisperai, 'WhisperAIProvider', _FakeWhisperProvider)
    monkeypatch.setattr(pipeline, '_WHISPER_PROGRESS_INTERVAL', 0.01)
    updates = []
    monkeypatch.setattr(pipeline.jobs_queue, 'update_job_progress',
                        lambda job_id=None, progress_value=None, progress_max=None, progress_message='':
                        updates.append((progress_value, progress_max, progress_message)) or True)
    monkeypatch.setattr(pipeline.jobs_queue, 'raise_if_cancel_requested', lambda _job_id: None)
    return updates


def test_whisper_job_reports_an_increasing_percentage_while_transcribing(monkeypatch, progress):
    def slow_post(url, params=None, files=None, timeout=None):
        time.sleep(0.1)
        payload = {'language': 'en', 'segments': [{'start': 1, 'end': 2, 'text': 'Hi'}]}
        return SimpleNamespace(json=lambda: payload, raise_for_status=lambda: None)

    monkeypatch.setattr(pipeline.requests, 'post', slow_post)

    text, _code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mkv', preferred_audio_lang='en', job_id=9, target_languages=['es'])

    assert text.startswith('1\n')
    assert all(update[1] == 100 for update in progress)
    values = [update[0] for update in progress]
    transcribing = [v for v, _m, msg in progress if 'Transcribing' in msg]
    assert len(transcribing) >= 2, progress
    assert transcribing == sorted(transcribing)
    assert all(0 < v < 100 for v in transcribing)
    assert values[-1] >= max(transcribing)
    assert any('1:00 of audio' in msg for _v, _m, msg in progress)


def test_whisper_progress_estimate_never_reaches_100_before_the_answer():
    assert pipeline._whisper_progress_percent(elapsed=0, audio_seconds=600, speed=0.3) == 5
    middle = pipeline._whisper_progress_percent(elapsed=90, audio_seconds=600, speed=0.3)
    assert 5 < middle < 95
    assert pipeline._whisper_progress_percent(elapsed=10_000, audio_seconds=600, speed=0.3) == 94
    assert pipeline._whisper_progress_percent(elapsed=30, audio_seconds=None, speed=0.3) == 5


def _whisper_stage_setup(monkeypatch, tmp_path, name):
    video = tmp_path / name
    video.write_bytes(b'x')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    metadata = SimpleNamespace(title='Anime', season=1, episode=1, path=str(video), audio_language="['Japanese']")
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(video), name))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 5)
    return video, queued


def test_canceled_while_whisper_runs_writes_nothing_and_queues_nothing(monkeypatch, tmp_path):
    _video, queued = _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E15.mkv')
    canceled = {'value': False}

    def fake_whisper(**_kw):
        canceled['value'] = True  # the user cancels while Whisper is still transcribing
        return '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'en'

    def raise_if_canceled(_job_id):
        if canceled['value']:
            raise JobCanceled()

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fake_whisper)
    monkeypatch.setattr(pipeline.jobs_queue, 'raise_if_cancel_requested', raise_if_canceled)

    with pytest.raises(JobCanceled):
        pipeline.run_pipeline_whisper_stage('episode', 15, target_languages=['es'], job_id=2)

    assert not (tmp_path / 'Anime - S01E15.Whisper.en.srt').exists()
    assert queued == []


def test_whisper_job_ends_at_100_percent_once_the_subtitle_is_saved(monkeypatch, tmp_path):
    _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E16.mkv')
    updates = []
    monkeypatch.setattr(pipeline.jobs_queue, 'update_job_progress',
                        lambda job_id=None, progress_value=None, progress_max=None, progress_message='':
                        updates.append((progress_value, progress_max)) or True)
    monkeypatch.setattr(pipeline.jobs_queue, 'raise_if_cancel_requested', lambda _job_id: None)
    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service',
                        lambda **_kw: ('1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'en'))

    pipeline.run_pipeline_whisper_stage('episode', 16, target_languages=['es'], job_id=2)

    assert (tmp_path / 'Anime - S01E16.Whisper.en.srt').is_file()
    assert updates[-1] == (100, 100)
