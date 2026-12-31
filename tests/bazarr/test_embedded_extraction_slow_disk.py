# coding=utf-8
"""Extracting an embedded track reads the whole video, which takes many minutes on a remote mount."""

import os
import stat
import time

import pytest

from app.config import settings
from app.jobs_queue import JobCanceled
from subtitles.embedded import EmbeddedSubtitlesExtractionError
from subtitles.tools import pipeline
from subtitles.tools.translate import auto_translate

TRACK = auto_translate.EmbeddedSubtitleTrack(
    stream_index=5, codec_name='subrip', extension='.srt', ffmpeg_format='srt', language_code2='fr', hi=False,
    forced=False)


def _fake_ffmpeg(tmp_path, monkeypatch, body):
    path = tmp_path / 'ffmpeg'
    path.write_text(f'#!/bin/sh\nfor out; do :; done\n{body}\n')
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(auto_translate, 'get_binary', lambda _name: str(path))


@pytest.mark.parametrize('size, seconds', [
    (0, 300), (1_000_000_000, 300), (6_650_900_296, 1663), (200_000_000_000, 7200)])
def test_timeout_grows_with_the_video_size(monkeypatch, size, seconds):
    monkeypatch.setattr(auto_translate.os.path, 'getsize', lambda _path: size)
    assert auto_translate.extraction_timeout('/x/V.mkv') == pytest.approx(seconds, abs=1)


def test_extracts_the_track(tmp_path, monkeypatch):
    _fake_ffmpeg(tmp_path, monkeypatch, 'echo hola > "$out"')
    path = auto_translate.extract_embedded_track(str(tmp_path / 'V.mkv'), TRACK, str(tmp_path), 'fr')
    assert open(path).read() == 'hola\n'


def test_ffmpeg_error_is_reported(tmp_path, monkeypatch):
    _fake_ffmpeg(tmp_path, monkeypatch, 'echo broken >&2; exit 1')
    with pytest.raises(EmbeddedSubtitlesExtractionError, match='broken'):
        auto_translate.extract_embedded_track(str(tmp_path / 'V.mkv'), TRACK, str(tmp_path), 'fr')


def test_timeout_is_an_extraction_error_and_stops_ffmpeg(tmp_path, monkeypatch):
    _fake_ffmpeg(tmp_path, monkeypatch, f'echo $$ > {tmp_path}/pid; exec sleep 30')
    monkeypatch.setattr(auto_translate, 'extraction_timeout', lambda _path: 1)
    with pytest.raises(EmbeddedSubtitlesExtractionError, match='did not finish'):
        auto_translate.extract_embedded_track(str(tmp_path / 'V.mkv'), TRACK, str(tmp_path), 'fr')
    with pytest.raises(ProcessLookupError):
        os.kill(int((tmp_path / 'pid').read_text()), 0)


def test_cancel_stops_ffmpeg_at_once(tmp_path, monkeypatch):
    _fake_ffmpeg(tmp_path, monkeypatch, f'echo $$ > {tmp_path}/pid; exec sleep 30')

    def cancel():
        raise JobCanceled()

    started = time.monotonic()
    with pytest.raises(JobCanceled):
        auto_translate.extract_embedded_track(str(tmp_path / 'V.mkv'), TRACK, str(tmp_path), 'fr', check_cancel=cancel)
    assert time.monotonic() - started < 10
    with pytest.raises(ProcessLookupError):
        os.kill(int((tmp_path / 'pid').read_text()), 0)


@pytest.fixture
def stage(tmp_path, monkeypatch):
    video = tmp_path / 'V.mkv'
    video.write_bytes(b'x')
    queued = []
    monkeypatch.setitem(settings.flow, 'translate_enabled', True)
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    monkeypatch.setattr(pipeline, '_load_media_context', lambda *_a: (None, str(video), 'V'))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda *_a: [])
    monkeypatch.setattr(pipeline, '_configured_sources_for_target', lambda _t: ['fr'])
    monkeypatch.setattr(pipeline, 'find_embedded_source_track',
                        lambda _v, src, exclude_code2=None: TRACK if src == 'fr' else None)
    monkeypatch.setattr(pipeline, '_search_online_without_whisper', lambda **_kw: None)
    monkeypatch.setattr(pipeline, '_whisper_lane_available', lambda: True)
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 1)
    return queued


def test_search_goes_on_when_the_extraction_fails(stage, monkeypatch):
    # seen live: a 6.6 GB video on rclone hit the limit and the whole search job failed
    def fail(*_a, **_kw):
        raise EmbeddedSubtitlesExtractionError('ffmpeg did not finish')
    monkeypatch.setattr(pipeline, 'extract_embedded_track', fail)

    result = pipeline.run_pipeline_search_stage('episode', 1, target_languages=['es'])

    assert result['status'] == 'queued_whisper'
    assert [job['queue_lane'] for job in stage] == ['whisper']


def test_search_does_not_go_on_when_canceled(stage, monkeypatch):
    def cancel(*_a, **_kw):
        raise JobCanceled()
    monkeypatch.setattr(pipeline, 'extract_embedded_track', cancel)

    with pytest.raises(JobCanceled):
        pipeline.run_pipeline_search_stage('episode', 1, target_languages=['es'])
    assert stage == []


@pytest.mark.parametrize('codec, language, name', [
    ('subrip', 'fr', 'V.fr.srt'), ('ass', 'en', 'V.en.ass'), ('subrip', None, 'V.srt')])
def test_persisted_file_name_has_a_real_extension(tmp_path, monkeypatch, codec, language, name):
    # seen live: tracks probed from a real video were saved as "V.frsrt" and "V.enass"
    monkeypatch.setitem(pipeline.settings.general, 'subfolder', 'current')
    monkeypatch.setitem(pipeline.settings.general, 'use_m49_language_tag', False)
    _fake_ffmpeg(tmp_path, monkeypatch, 'echo hola > "$out"')
    extension, ffmpeg_format = auto_translate.COMPATIBLE_EMBEDDED_CODECS[codec]
    track = auto_translate.EmbeddedSubtitleTrack(
        stream_index=5, codec_name=codec, extension=extension, ffmpeg_format=ffmpeg_format, language_code2=language)

    path = pipeline.extract_and_persist_embedded_subtitle(str(tmp_path / 'V.mkv'), track)

    assert path == str(tmp_path / name)
    assert os.path.isfile(path)
