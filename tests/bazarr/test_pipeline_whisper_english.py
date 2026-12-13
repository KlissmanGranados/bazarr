# coding=utf-8

from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles.tools import pipeline


class _FakeWhisperProvider:
    def __init__(self, **_kwargs):
        pass

    def initialize(self):
        pass

    def terminate(self):
        pass

    def detect_language(self, _path):
        pytest.fail('language detection is not needed to translate into English')

    def encode_audio_stream(self, _path, _ffmpeg, audio_stream_language=None):
        return b'audio'


@pytest.fixture
def whisper_requests(monkeypatch):
    import subliminal_patch.providers.whisperai as whisperai

    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setattr(whisperai, 'WhisperAIProvider', _FakeWhisperProvider)
    calls = []

    def fake_post(url, params=None, files=None, timeout=None):
        calls.append(dict(params))
        return SimpleNamespace(text='1\n00:00:01,000 --> 00:00:02,000\nHello\n', raise_for_status=lambda: None)

    monkeypatch.setattr(pipeline.requests, 'post', fake_post)
    return calls


@pytest.mark.parametrize('audio, targets, task, language, output', [
    ('ja', ['es'], 'translate', 'ja', 'en'),   # any non-English audio is written in English
    ('zh', ['en'], 'translate', 'zh', 'en'),
    ('en', ['es'], 'transcribe', 'en', 'en'),  # English audio is already English
    ('es', ['es'], 'transcribe', 'es', 'es'),  # audio already in a missing language: final subtitle in one pass
    (None, ['es'], 'translate', None, 'en'),   # unknown audio: translate without an extra detection call
])
def test_whisper_writes_english_unless_audio_is_english_or_a_target(whisper_requests, audio, targets, task, language,
                                                                     output):
    text, code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mkv', preferred_audio_lang=audio, target_languages=targets
    )

    assert code == output
    assert text.startswith('1\n')
    assert whisper_requests[0]['task'] == task
    assert whisper_requests[0].get('language') == language


def _whisper_stage_setup(monkeypatch, tmp_path, name, audio_language):
    video = tmp_path / name
    video.write_bytes(b'x')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    metadata = SimpleNamespace(title='Anime', season=1, episode=1, path=str(video), audio_language=audio_language)
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(video), name))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 5)
    return video, queued


def test_whisper_stage_saves_english_for_japanese_audio_and_translates_to_target(monkeypatch, tmp_path):
    video, queued = _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E01.mkv', "['Japanese']")
    seen = []

    def fake_whisper(**kw):
        seen.append(kw)
        return '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'en'

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fake_whisper)

    res = pipeline.run_pipeline_whisper_stage('episode', 1, target_languages=['es'], job_id=2)

    english = tmp_path / 'Anime - S01E01.Whisper.en.srt'
    assert english.is_file()
    assert not (tmp_path / 'Anime - S01E01.Whisper.ja.srt').exists()
    assert seen[0]['preferred_audio_lang'] == 'ja'
    assert seen[0]['target_languages'] == ['es']
    assert res['whisper_path'] == str(english)
    assert queued[0]['kwargs']['source_lang'] == 'en'
    assert queued[0]['kwargs']['target_languages'] == ['es']


def test_whisper_stage_reuses_existing_english_whisper_file(monkeypatch, tmp_path):
    video, queued = _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E02.mkv', "['Japanese']")
    english = tmp_path / 'Anime - S01E02.Whisper.en.srt'
    english.write_text('ORIGINAL', encoding='utf-8')
    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service',
                        lambda **_kw: pytest.fail('existing English transcription must be reused'))

    res = pipeline.run_pipeline_whisper_stage('episode', 2, target_languages=['es'], job_id=2)

    assert res['whisper_path'] == str(english)
    assert english.read_text(encoding='utf-8') == 'ORIGINAL'
    assert queued[0]['kwargs']['source_lang'] == 'en'


def test_whisper_service_builds_the_real_provider_from_bazarr_settings(monkeypatch):
    # Regression: the pipeline built WhisperAIProvider without loglevel/pass_video_name and crashed in production.
    import app.get_providers as get_providers_module
    import subliminal_patch.providers.whisperai as whisperai

    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setattr(get_providers_module, '_FFMPEG_BINARY', '/usr/bin/ffmpeg')
    monkeypatch.setattr(get_providers_module, '_FFPROBE_BINARY', '/usr/bin/ffprobe')
    encoded = []
    monkeypatch.setattr(whisperai.WhisperAIProvider, 'encode_audio_stream',
                        lambda self, path, _ffmpeg, audio_stream_language=None: encoded.append(
                            (path, audio_stream_language)) or b'audio')
    calls = []

    def fake_post(url, params=None, files=None, timeout=None):
        calls.append((url, dict(params)))
        return SimpleNamespace(text='1\n00:00:01,000 --> 00:00:02,000\nHello\n', raise_for_status=lambda: None)

    monkeypatch.setattr(pipeline.requests, 'post', fake_post)

    text, code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mkv', preferred_audio_lang='ja', target_languages=['es']
    )

    assert code == 'en'
    assert text.startswith('1\n')
    assert calls == [('http://whisper:9000/asr', {
        'task': 'translate', 'output': 'srt', 'encode': 'false', 'language': 'ja'})]
    # The audio track sent to Whisper is the one in the language Whisper is told to expect.
    assert encoded == [('/x/Video.mkv', 'jpn')]


@pytest.mark.parametrize('audio_language, expected', [
    ("['Japanese', 'English']", 'en'),             # dual audio: transcribe the English dub instead of translating
    ("['Japanese', 'English', 'Spanish']", 'es'),  # a track already in the missing language wins
    ("['Japanese']", 'ja'),                        # single track: unchanged
])
def test_whisper_stage_prefers_a_target_or_english_audio_track(monkeypatch, tmp_path, audio_language, expected):
    _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S00E24.mkv', audio_language)
    seen = []

    def fake_whisper(**kw):
        seen.append(kw)
        return '1\n00:00:01,000 --> 00:00:02,000\nHello\n', 'en'

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fake_whisper)

    pipeline.run_pipeline_whisper_stage('episode', 24, target_languages=['es'], job_id=2)

    assert seen[0]['preferred_audio_lang'] == expected
