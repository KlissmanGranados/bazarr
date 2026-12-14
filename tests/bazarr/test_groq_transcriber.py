# coding=utf-8
from types import SimpleNamespace

import pytest

from subtitles.tools import groq_transcriber as groq


def _ffmpeg_ok(size=1000):
    return lambda cmd, **kw: SimpleNamespace(returncode=0, stdout=b'O' * size, stderr=b'')


def test_compress_uses_opus_mono_32k(monkeypatch):
    seen = {}

    def run(cmd, **kw):
        seen['cmd'], seen['input'] = cmd, kw['input']
        return SimpleNamespace(returncode=0, stdout=b'OggS', stderr=b'')

    monkeypatch.setattr(groq.subprocess, 'run', run)

    assert groq.compress_audio_to_opus(b'pcm', '/usr/bin/ffmpeg') == b'OggS'
    cmd = seen['cmd']
    assert cmd[0] == '/usr/bin/ffmpeg' and seen['input'] == b'pcm'
    assert cmd[cmd.index('-c:a') + 1] == 'libopus' and cmd[cmd.index('-b:a') + 1] == '32k'
    assert cmd[cmd.index('-ac') + 1] == '1' and cmd[cmd.index('-f', cmd.index('-i')) + 1] == 'ogg'


def test_compress_refuses_over_25_mb(monkeypatch):
    monkeypatch.setattr(groq.subprocess, 'run', _ffmpeg_ok(25 * 1024 * 1024 + 1))

    with pytest.raises(groq.GroqAudioTooLarge):
        groq.compress_audio_to_opus(b'pcm', 'ffmpeg')


def test_transcribe_posts_the_multipart_request_and_returns_segments(monkeypatch):
    monkeypatch.setattr(groq.subprocess, 'run', _ffmpeg_ok())
    sent = {}

    def post(url, headers=None, files=None, data=None, timeout=None):
        sent.update(url=url, headers=headers, files=files, data=data, timeout=timeout)
        return SimpleNamespace(status_code=200, json=lambda: {
            'language': 'japanese', 'segments': [{'start': 0, 'end': 1, 'text': 'x'}]})

    monkeypatch.setattr(groq.requests, 'post', post)

    segments, language = groq.transcribe(b'pcm', 'ffmpeg', 'gsk_secret', 'whisper-large-v3', 'ja', timeout=77)

    assert sent['url'] == 'https://api.groq.com/openai/v1/audio/transcriptions'
    assert sent['headers'] == {'Authorization': 'Bearer gsk_secret'}
    assert sent['data'] == {'model': 'whisper-large-v3', 'response_format': 'verbose_json', 'temperature': '0',
                            'language': 'ja'}
    assert sent['files']['file'][2] == 'audio/ogg' and sent['files']['file'][1] == b'O' * 1000
    assert sent['timeout'] == 77
    assert language == 'japanese' and segments[0]['text'] == 'x'


def test_transcribe_omits_language_when_unknown_and_raises_on_http_error(monkeypatch):
    monkeypatch.setattr(groq.subprocess, 'run', _ffmpeg_ok())
    seen = []
    monkeypatch.setattr(groq.requests, 'post', lambda *a, **kw: seen.append(kw['data']) or SimpleNamespace(
        status_code=429, json=lambda: {}))

    with pytest.raises(groq.GroqError, match='429'):
        groq.transcribe(b'pcm', 'ffmpeg', 'k', 'm', None)
    assert 'language' not in seen[0]


def test_segments_to_srt_skips_empty_and_formats_timestamps():
    srt = groq.segments_to_srt([
        {'start': 0.5, 'end': 3723.25, 'text': '  Hi  '},
        {'start': 4, 'end': 5, 'text': '   '},
        {'start': 6, 'end': 7.0, 'text': 'Bye'},
    ])

    assert srt == '1\n00:00:00,500 --> 01:02:03,250\nHi\n\n2\n00:00:06,000 --> 00:00:07,000\nBye\n'
