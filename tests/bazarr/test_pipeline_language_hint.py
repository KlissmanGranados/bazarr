# coding=utf-8
"""Whisper is only told the audio language when the file's own audio track confirms it."""
import json
from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles.tools import pipeline


class _FakeProvider:
    def __init__(self, **_kwargs):
        pass

    def initialize(self):
        pass

    def terminate(self):
        pass

    def encode_audio_stream(self, _path, _ffmpeg, audio_stream_language=None):
        return b'\0' * 32000


@pytest.fixture
def local_whisper(monkeypatch):
    import subliminal_patch.providers.whisperai as whisperai

    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setitem(settings.whisperai, 'engine', 'local')
    monkeypatch.setattr(whisperai, 'WhisperAIProvider', _FakeProvider)
    sent = []

    def fake_post(url, params=None, files=None, timeout=None):
        sent.append(dict(params))
        body = {'language': 'chinese', 'segments': [{'start': 0.0, 'end': 1.5, 'text': '你好'}]}
        return SimpleNamespace(json=lambda: body, raise_for_status=lambda: None)

    monkeypatch.setattr(pipeline.requests, 'post', fake_post)
    return sent


def _file_tracks(monkeypatch, codes):
    monkeypatch.setattr(pipeline, '_file_audio_track_languages', lambda _video, _ffprobe: codes)


@pytest.mark.parametrize('bazarr_says, file_says, hint, output', [
    ('en', [None], None, 'zh'),        # Full-Time Magister: Sonarr says English, the track is untagged
    ('en', ['zh'], None, 'zh'),        # the track contradicts Bazarr: trust neither, let Whisper detect
    ('en', None, None, 'zh'),          # the file could not be probed: do not trust Bazarr alone
    ('ja', ['ja'], 'ja', 'ja'),        # Ah! My Goddess: Bazarr and the track agree
    ('en', ['ja', 'en'], 'en', 'en'),  # dual audio with a confirmed English track
])
def test_whisper_gets_a_language_only_when_the_file_confirms_it(monkeypatch, local_whisper, bazarr_says, file_says,
                                                                 hint, output):
    _file_tracks(monkeypatch, file_says)

    text, code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mp4', preferred_audio_lang=bazarr_says, target_languages=['es'])

    assert local_whisper[0].get('language') == hint
    assert code == output
    assert text.startswith('1\n')


def test_groq_gets_no_language_when_the_file_does_not_confirm_it(monkeypatch, local_whisper):
    from subtitles.tools import groq_transcriber

    monkeypatch.setitem(settings.whisperai, 'engine', 'groq')
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', 'gsk_test')
    _file_tracks(monkeypatch, [None])
    calls = []

    def fake_groq(pcm, ffmpeg, key, model, language, timeout):
        calls.append(language)
        return [{'start': 0.0, 'end': 1.0, 'text': '你好'}], 'chinese'

    monkeypatch.setattr(groq_transcriber, 'transcribe', fake_groq)

    _text, code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mp4', preferred_audio_lang='en', target_languages=['es'])

    assert calls == [None]
    assert code == 'zh'


def test_file_audio_track_languages_reads_ffprobe_tags(monkeypatch):
    probe = {'streams': [
        {'index': 1, 'tags': {'language': 'jpn'}},
        {'index': 2, 'tags': {'language': 'und'}},
        {'index': 3, 'tags': {'language': 'chi'}},
        {'index': 4},
    ]}
    monkeypatch.setattr(pipeline.subprocess, 'run',
                        lambda *_a, **_kw: SimpleNamespace(stdout=json.dumps(probe).encode(), returncode=0))

    assert pipeline._file_audio_track_languages('/x/Video.mkv', '/usr/bin/ffprobe') == ['ja', None, 'zh', None]


def test_file_audio_track_languages_is_none_when_ffprobe_fails(monkeypatch):
    def boom(*_a, **_kw):
        raise OSError('ffprobe missing')

    monkeypatch.setattr(pipeline.subprocess, 'run', boom)

    assert pipeline._file_audio_track_languages('/x/Video.mkv', '/usr/bin/ffprobe') is None
