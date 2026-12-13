# coding=utf-8

import os
from types import SimpleNamespace

from app.config import settings
from subtitles.tools import pipeline
from subtitles.tools.translate.auto_translate import EmbeddedSubtitleTrack, trigger_auto_translate_on_import


def _setup_video(tmp_path, name='Anime - S01E01.mkv'):
    video = tmp_path / name
    video.write_bytes(b'fake-video')
    return str(video)


def test_pipeline_online_target_excludes_whisper_and_stops(monkeypatch, tmp_path):
    video = _setup_video(tmp_path)
    downloaded = tmp_path / 'Anime - S01E01.es.srt'

    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom', 'whisperai'])
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['auto:es'])

    metadata = SimpleNamespace(title='Anime', season=1, episode=1, path=video, missing_subtitles=[{'code2': 'es'}])
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, []))
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *a, **kw: None)

    seen_providers = []

    def fake_search_online(media_type, media_id, video_path, lang_code2, metadata, job_id=None):
        seen_providers.append(lang_code2)
        downloaded.write_text('1\n00:00:01,000 --> 00:00:02,000\nHola\n', encoding='utf-8')
        return str(downloaded)

    queued = []
    monkeypatch.setattr(pipeline, '_search_online_without_whisper', fake_search_online)
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 99)

    res = pipeline.run_pipeline_search_stage('episode', 101, target_languages=['es'], job_id=1)

    assert res['status'] == 'resolved'
    assert res['resolved'] == [str(downloaded)]
    assert seen_providers == ['es']
    assert queued == []


def test_pipeline_embedded_source_is_persisted_and_handed_to_translate(monkeypatch, tmp_path):
    video = _setup_video(tmp_path)
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['ja:es'])

    metadata = SimpleNamespace(title='Anime', season=1, episode=1, path=video, missing_subtitles=[{'code2': 'es'}])
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, []))
    monkeypatch.setattr(pipeline, '_search_online_without_whisper', lambda **_kw: None)
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)

    ja_track = EmbeddedSubtitleTrack(
        stream_index=2, codec_name='ass', extension='.ass', ffmpeg_format='ass', language_code2='ja'
    )

    def fake_find_embedded(_video, lang, exclude_code2=None):
        if lang == 'ja':
            return ja_track
        return None

    def fake_extract(_video, _track, tmpdir, _lang):
        out = os.path.join(tmpdir, 'extracted.ass')
        with open(out, 'w', encoding='utf-8') as fh:
            fh.write('[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Konnichiwa\n')
        return out

    queued = []
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', fake_find_embedded)
    monkeypatch.setattr(pipeline, 'extract_embedded_track', fake_extract)
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 12)

    res = pipeline.run_pipeline_search_stage('episode', 102, target_languages=['es'], job_id=5)

    persisted_ja = tmp_path / 'Anime - S01E01.ja.ass'
    assert res['status'] == 'queued_translate'
    assert persisted_ja.is_file()
    assert len(queued) == 1
    assert queued[0]['queue_lane'] == 'translate'
    assert queued[0]['media_key'] == ('episode', 102)
    assert queued[0]['allow_handoff_from_job_id'] == 5
    assert queued[0]['kwargs']['source_path'] == str(persisted_ja)
    assert queued[0]['kwargs']['source_lang'] == 'ja'
    assert queued[0]['kwargs']['target_languages'] == ['es']


def test_pipeline_falls_back_to_whisper_persists_whisper_file_and_translates_arbitrary_lang(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, name='Donghua - S01E03.mkv')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['auto:es'])

    metadata = SimpleNamespace(
        title='Donghua', season=1, episode=3, path=video, audio_language="['Chinese']", sonarrSeriesId=7
    )
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, []))
    monkeypatch.setattr(pipeline, '_search_online_without_whisper', lambda **_kw: None)
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *a, **kw: None)
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)

    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 21)

    # Stage 1-3d queues whisper lane
    search_res = pipeline.run_pipeline_search_stage('episode', 103, target_languages=['es'], job_id=10)
    assert search_res['status'] == 'queued_whisper'
    assert queued[0]['queue_lane'] == 'whisper'
    assert queued[0]['allow_handoff_from_job_id'] == 10

    # Stage 3d transcribes in native language (zh), persists Video.Whisper.zh.srt, and queues translate (zh -> es)
    queued.clear()
    monkeypatch.setattr(
        pipeline,
        '_transcribe_with_whisper_service',
        lambda **_kw: ('1\n00:00:01,000 --> 00:00:02,000\nNi hao\n', 'zh'),
    )
    whisper_res = pipeline.run_pipeline_whisper_stage('episode', 103, target_languages=['es'], job_id=21)
    expected_whisper = tmp_path / 'Donghua - S01E03.Whisper.zh.srt'
    assert whisper_res['status'] == 'queued_translate'
    assert whisper_res['whisper_path'] == str(expected_whisper)
    assert expected_whisper.is_file()
    assert len(queued) == 1
    assert queued[0]['queue_lane'] == 'translate'
    assert queued[0]['kwargs']['source_path'] == str(expected_whisper)
    assert queued[0]['kwargs']['source_lang'] == 'zh'
    assert queued[0]['kwargs']['target_languages'] == ['es']

    # Stage 4 translates Video.Whisper.zh.srt -> Video.Translated.es.srt while preserving Video.Whisper.zh.srt
    translated_dest = tmp_path / 'Donghua - S01E03.Translated.es.srt'

    def fake_translate(**kw):
        assert kw['source_srt_file'] == str(expected_whisper)
        assert kw['from_lang'] == 'zh'
        assert kw['to_lang'] == 'es'
        translated_dest.write_text('1\n00:00:01,000 --> 00:00:02,000\nHola\n', encoding='utf-8')
        return str(translated_dest)

    monkeypatch.setattr(pipeline, 'translate_subtitles_file', fake_translate)
    tr_res = pipeline.run_pipeline_translate_stage(
        media_type='episode',
        media_id=103,
        source_path=str(expected_whisper),
        source_lang='zh',
        target_languages=['es'],
        job_id=22,
    )
    assert tr_res['status'] == 'completed'
    assert tr_res['produced'] == [str(translated_dest)]
    assert expected_whisper.is_file()
    assert translated_dest.is_file()

    # Future run for another target (pt) reuses persisted Video.Whisper.zh.srt without re-running Whisper!
    queued.clear()
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['auto:pt'])
    reuse_res = pipeline.run_pipeline_search_stage('episode', 103, target_languages=['pt'], job_id=30)
    assert reuse_res['status'] == 'queued_translate'
    assert queued[0]['queue_lane'] == 'translate'
    assert queued[0]['kwargs']['source_path'] == str(expected_whisper)


def test_pipeline_whisper_native_matches_target_skips_translate(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, name='Pelicula (2026).mkv')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')

    metadata = SimpleNamespace(title='Pelicula', path=video, audio_language="['Spanish']")
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, []))
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
    monkeypatch.setattr(
        pipeline,
        '_transcribe_with_whisper_service',
        lambda **_kw: ('1\n00:00:01,000 --> 00:00:02,000\nHola directo\n', 'es'),
    )
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 99)

    res = pipeline.run_pipeline_whisper_stage('movie', 55, target_languages=['es'], job_id=40)
    expected_whisper = tmp_path / 'Pelicula (2026).Whisper.es.srt'
    assert res['status'] == 'resolved_by_whisper'
    assert expected_whisper.is_file()
    assert queued == []


def test_trigger_auto_translate_on_import_routes_to_pipeline_when_enabled(monkeypatch):
    monkeypatch.setitem(settings.translator, 'auto_translate_on_import', True)
    monkeypatch.setitem(settings.translator, 'use_subtitle_pipeline', True)
    queued = []
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (None, '', []))
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 77)

    assert trigger_auto_translate_on_import('episode', 999, is_signalr=True) is True
    assert len(queued) == 1
    assert queued[0]['module'] == 'subtitles.tools.pipeline'
    assert queued[0]['func'] == 'run_pipeline_search_stage'
    assert queued[0]['queue_lane'] == 'search'
    assert queued[0]['media_key'] == ('episode', 999)
