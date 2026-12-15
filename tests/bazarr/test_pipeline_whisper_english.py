# coding=utf-8

from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles.tools import pipeline


@pytest.fixture(autouse=True)
def _tracks_tagged_like_bazarr_says(monkeypatch):
    # These tests model files whose audio tracks are tagged with the language Bazarr reports, so the pipeline's
    # confirmation lets the hint through (tests/bazarr/test_pipeline_language_hint.py covers the other cases).
    monkeypatch.setattr(pipeline, '_file_audio_track_languages',
                        lambda _video, _ffprobe: ['ja', 'zh', 'en', 'es', 'ko', 'fr'])


class _FakeWhisperProvider:
    def __init__(self, **_kwargs):
        pass

    def initialize(self):
        pass

    def terminate(self):
        pass

    def encode_audio_stream(self, _path, _ffmpeg, audio_stream_language=None):
        return b'audio'


def _json_response(language='ja'):
    payload = {'text': 'Hello', 'language': language,
               'segments': [{'start': 1.0, 'end': 2.0, 'text': ' Hello '}]}
    return SimpleNamespace(text=str(payload), json=lambda: payload, raise_for_status=lambda: None)


@pytest.fixture
def whisper_requests(monkeypatch):
    import subliminal_patch.providers.whisperai as whisperai

    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setitem(settings.whisperai, 'engine', 'local')
    monkeypatch.setattr(whisperai, 'WhisperAIProvider', _FakeWhisperProvider)
    calls = []

    def fake_post(url, params=None, files=None, timeout=None):
        calls.append(dict(params))
        return _json_response('japanese')

    monkeypatch.setattr(pipeline.requests, 'post', fake_post)
    return calls


@pytest.mark.parametrize('audio, targets, language, output', [
    ('ja', ['es'], 'ja', 'ja'),   # never translated to English: written as spoken
    ('zh', ['en'], 'zh', 'zh'),
    ('en', ['es'], 'en', 'en'),
    ('es', ['es'], 'es', 'es'),
    (None, ['es'], None, 'ja'),   # unknown audio: no hint, the engine's detected language (a name) is used
])
def test_whisper_always_transcribes_in_the_audio_language(whisper_requests, audio, targets, language, output):
    text, code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mkv', preferred_audio_lang=audio, target_languages=targets
    )

    assert code == output
    assert text == '1\n00:00:01,000 --> 00:00:02,000\nHello\n'
    assert whisper_requests[0]['task'] == 'transcribe'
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


def test_whisper_stage_saves_japanese_for_japanese_audio_and_translates_to_target(monkeypatch, tmp_path):
    video, queued = _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E01.mkv', "['Japanese']")
    seen = []

    def fake_whisper(**kw):
        seen.append(kw)
        return '1\n00:00:01,000 --> 00:00:02,000\nKonnichiwa\n', 'ja'

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fake_whisper)

    res = pipeline.run_pipeline_whisper_stage('episode', 1, target_languages=['es'], job_id=2)

    japanese = tmp_path / 'Anime - S01E01.Whisper.ja.srt'
    assert japanese.is_file()
    assert not (tmp_path / 'Anime - S01E01.Whisper.en.srt').exists()
    assert seen[0]['preferred_audio_lang'] == 'ja'
    assert res['whisper_path'] == str(japanese)
    assert queued[0]['kwargs']['source_lang'] == 'ja'
    assert queued[0]['kwargs']['target_languages'] == ['es']


def test_whisper_stage_uses_the_language_detected_by_the_engine_when_the_track_is_untagged(monkeypatch, tmp_path):
    _video, queued = _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E03.mkv', None)
    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service',
                        lambda **_kw: ('1\n00:00:01,000 --> 00:00:02,000\nHola\n', 'ko'))

    pipeline.run_pipeline_whisper_stage('episode', 3, target_languages=['es'], job_id=2)

    assert (tmp_path / 'Anime - S01E03.Whisper.ko.srt').is_file()
    assert queued[0]['kwargs']['source_lang'] == 'ko'


def test_whisper_stage_fails_cleanly_when_the_language_cannot_be_determined(monkeypatch, tmp_path):
    _video, queued = _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S01E04.mkv', None)
    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service',
                        lambda **_kw: ('1\n00:00:01,000 --> 00:00:02,000\n...\n', None))

    res = pipeline.run_pipeline_whisper_stage('episode', 4, target_languages=['es'], job_id=2)

    assert res['status'] == 'whisper_unknown_language'
    assert list(tmp_path.glob('*.srt')) == []
    assert queued == []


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
    monkeypatch.setitem(settings.whisperai, 'engine', 'local')
    calls = []

    def fake_post(url, params=None, files=None, timeout=None):
        calls.append((url, dict(params)))
        return _json_response('ja')

    monkeypatch.setattr(pipeline.requests, 'post', fake_post)

    text, code = pipeline._transcribe_with_whisper_service(
        video_path='/x/Video.mkv', preferred_audio_lang='ja', target_languages=['es']
    )

    assert code == 'ja'
    assert text.startswith('1\n')
    assert calls == [('http://whisper:9000/asr', {
        'task': 'transcribe', 'output': 'json', 'encode': 'false', 'language': 'ja'})]
    # The audio track sent to Whisper is the one in the language Whisper is told to expect.
    assert encoded == [('/x/Video.mkv', 'jpn')]


@pytest.mark.parametrize('audio_language, expected', [
    ("['Japanese', 'English']", 'en'),             # dual audio: still transcribe the English track
    ("['Japanese', 'English', 'Spanish']", 'es'),  # a track already in the missing language wins
    ("['Japanese']", 'ja'),                        # single track: unchanged
])
def test_whisper_stage_prefers_a_target_or_english_audio_track(monkeypatch, tmp_path, audio_language, expected):
    _whisper_stage_setup(monkeypatch, tmp_path, 'Anime - S00E24.mkv', audio_language)
    seen = []

    def fake_whisper(**kw):
        seen.append(kw)
        return '1\n00:00:01,000 --> 00:00:02,000\nHello\n', expected

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fake_whisper)

    pipeline.run_pipeline_whisper_stage('episode', 24, target_languages=['es'], job_id=2)

    assert seen[0]['preferred_audio_lang'] == expected
