# coding=utf-8

import os
from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles.tools import pipeline
from subtitles.tools.translate.auto_translate import EmbeddedSubtitleTrack, trigger_auto_translate_on_import


@pytest.fixture(autouse=True)
def _every_flow_step(monkeypatch):
    for step in ('existing', 'search', 'translate', 'audio'):
        monkeypatch.setitem(settings.flow, f'{step}_enabled', True)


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

    def fake_extract(_video, _track, tmpdir, _lang, check_cancel=None):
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
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', True)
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


def _real_generate_subtitles_params():
    import inspect
    from subtitles import download

    wrapped = next(
        cell.cell_contents
        for cell in download.generate_subtitles.__closure__
        if callable(cell.cell_contents) and getattr(cell.cell_contents, '__name__', '') == 'generate_subtitles'
    )
    return inspect.signature(wrapped)


def test_search_online_calls_generate_subtitles_with_its_real_signature(monkeypatch, tmp_path):
    from subtitles import download

    video = _setup_video(tmp_path)
    downloaded = tmp_path / 'Anime - S01E01.es.srt'
    downloaded.write_text('1\n00:00:01,000 --> 00:00:02,000\nHola\n', encoding='utf-8')
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom', 'whisperai'])

    signature = _real_generate_subtitles_params()
    calls = []

    def fake_generate(*args, **kwargs):
        calls.append(signature.bind(*args, **kwargs).arguments)
        # Like Bazarr's ProcessSubtitlesResult: path is the video, subs_path the downloaded subtitle.
        yield SimpleNamespace(path=video, subs_path=str(downloaded))

    indexed = []
    monkeypatch.setattr(download, 'generate_subtitles', fake_generate)
    monkeypatch.setattr(
        pipeline,
        '_load_search_fields',
        lambda _t, _id: {'profile_id': 3, 'scene_name': None, 'audio_language': 'Japanese', 'title': 'Anime'},
    )
    monkeypatch.setattr(pipeline, '_index_media_subtitles', lambda t, i, r: indexed.append((t, i, r.subs_path)))

    metadata = SimpleNamespace(title='Anime', season=1, episode=1, path=video)
    found = pipeline._search_online_without_whisper(
        media_type='episode', media_id=101, video_path=video, lang_code2='es', metadata=metadata, job_id=4
    )

    assert found == str(downloaded)
    assert len(calls) == 1
    bound = calls[0]
    assert bound['profile_id'] == 3
    assert bound['media_type'] == 'series'
    assert bound['exclude_providers'] == ['whisperai']
    assert bound['fallback_allowed'] is False
    assert bound['job_id'] == 4
    assert indexed == [('episode', 101, str(downloaded))]


def _fake_online_download(monkeypatch, *results):
    from subtitles import download

    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setattr(download, 'generate_subtitles', lambda *_a, **_kw: iter(results))
    monkeypatch.setattr(
        pipeline,
        '_load_search_fields',
        lambda _t, _id: {'profile_id': 1, 'scene_name': None, 'audio_language': 'English', 'title': 'Black Jack'},
    )
    indexed = []
    monkeypatch.setattr(pipeline, '_index_media_subtitles', lambda t, i, r: indexed.append(r))
    return indexed


def _download_result(video, subtitle):
    from subtitles.processing import ProcessSubtitlesResult

    return ProcessSubtitlesResult(
        message='en subtitles downloaded from opensubtitlescom', reversed_path=video,
        downloaded_language_code2='en', downloaded_provider='opensubtitlescom', score=90.0, forced=False,
        subtitle_id='1', reversed_subtitles_path=subtitle, hearing_impaired=False,
    )


def test_online_source_returns_the_downloaded_subtitle_not_the_video(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, 'Black Jack - S00E01.mkv')
    subtitle = tmp_path / 'Black Jack - S00E01.en.srt'
    subtitle.write_text('1\n00:00:01,000 --> 00:00:02,000\nHello\n', encoding='utf-8')
    _fake_online_download(monkeypatch, _download_result(video, str(subtitle)))

    found = pipeline._search_online_without_whisper(
        media_type='episode', media_id=7, video_path=video, lang_code2='en', metadata=None)

    assert found == str(subtitle)


def test_online_result_paths_are_mapped_back_to_bazarr_paths(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, 'Movie.mkv')
    subtitle = tmp_path / 'Movie.en.srt'
    subtitle.write_text('1\n00:00:01,000 --> 00:00:02,000\nHello\n', encoding='utf-8')
    # Bazarr stores downloads with Radarr's paths; the pipeline must read the file where Bazarr sees it.
    _fake_online_download(monkeypatch, _download_result('/radarr/Movie.mkv', '/radarr/Movie.en.srt'))
    monkeypatch.setattr(pipeline.path_mappings, 'path_replace_movie',
                        lambda p: p.replace('/radarr', str(tmp_path)) if p else p)

    found = pipeline._search_online_without_whisper(
        media_type='movie', media_id=8, video_path=video, lang_code2='en', metadata=None)

    assert found == str(subtitle)


def test_online_result_without_a_subtitle_file_is_not_used(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, 'Black Jack - S00E02.mkv')
    indexed = _fake_online_download(
        monkeypatch,
        _download_result(video, video),                               # the video itself is never a subtitle
        _download_result(video, str(tmp_path / 'missing.en.srt')),     # nothing was written
    )

    found = pipeline._search_online_without_whisper(
        media_type='episode', media_id=9, video_path=video, lang_code2='en', metadata=None)

    assert found is None
    assert indexed == []


def test_online_source_subtitle_is_what_the_translate_stage_receives(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, 'Black Jack - S00E01.mkv')
    subtitle = tmp_path / 'Black Jack - S00E01.en.srt'
    subtitle.write_text('1\n00:00:01,000 --> 00:00:02,000\nHello\n', encoding='utf-8')
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es'])
    metadata = SimpleNamespace(title='Black Jack', season=0, episode=1, path=video, audio_language="['English']")
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, 'Black Jack'))
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *_a, **_kw: None)
    monkeypatch.setattr(pipeline, 'find_external_source_subtitle', lambda *_a, **_kw: None)
    from subtitles import download
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setattr(
        pipeline,
        '_load_search_fields',
        lambda _t, _id: {'profile_id': 1, 'scene_name': None, 'audio_language': 'English', 'title': 'Black Jack'},
    )
    monkeypatch.setattr(pipeline, '_index_media_subtitles', lambda *_a: None)
    # Online: nothing in es, the en source is found.
    monkeypatch.setattr(download, 'generate_subtitles', lambda _v, langs, *_a, **_kw: iter(
        [_download_result(video, str(subtitle))] if langs[0][0] == 'en' else []))
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 3)

    result = pipeline.run_pipeline_search_stage('episode', 7, target_languages=['es'], job_id=1)

    assert result['status'] == 'queued_translate'
    assert queued[0]['kwargs']['source_path'] == str(subtitle)
    assert queued[0]['kwargs']['source_lang'] == 'en'


def test_search_online_skips_when_media_has_no_profile(monkeypatch, tmp_path):
    from subtitles import download

    video = _setup_video(tmp_path)
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setattr(
        pipeline,
        '_load_search_fields',
        lambda _t, _id: {'profile_id': None, 'scene_name': None, 'audio_language': None, 'title': 'Anime'},
    )

    def fail_generate(*_a, **_kw):
        raise AssertionError('generate_subtitles must not run without a languages profile')

    monkeypatch.setattr(download, 'generate_subtitles', fail_generate)
    found = pipeline._search_online_without_whisper(
        media_type='episode', media_id=101, video_path=video, lang_code2='es', metadata=None
    )
    assert found is None


def test_search_stage_reads_indexed_subtitles_not_the_media_title(monkeypatch, tmp_path):
    video = _setup_video(tmp_path)
    existing = tmp_path / 'subs' / 'existing-es.srt'
    existing.parent.mkdir()
    existing.write_text('1\n00:00:01,000 --> 00:00:02,000\nHola\n', encoding='utf-8')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')

    metadata = SimpleNamespace(title='Anime', season=1, episode=1, path=video)
    # Real _load_media_context returns (metadata, video_path, media_title)
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, 'Anime - S01E01'))
    monkeypatch.setattr(
        pipeline,
        '_load_existing_subtitles',
        lambda _t, _id: [{'code2': 'es', 'path': str(existing), 'forced': False}],
    )

    def fail_search(**_kw):
        raise AssertionError('indexed target subtitle must short-circuit the search')

    monkeypatch.setattr(pipeline, '_search_online_without_whisper', fail_search)
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *a, **kw: None)

    res = pipeline.run_pipeline_search_stage('episode', 101, target_languages=['es'], job_id=1)
    assert res['status'] == 'resolved'


def test_whisper_stage_never_overwrites_existing_whisper_file(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, name='Anime - S01E05.mkv')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    existing = tmp_path / 'Anime - S01E05.Whisper.ja.srt'
    existing.write_text('ORIGINAL', encoding='utf-8')

    metadata = SimpleNamespace(title='Anime', season=1, episode=5, path=video, audio_language=None)
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, 'Anime - S01E05'))
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
    monkeypatch.setattr(
        pipeline, '_transcribe_with_whisper_service', lambda **_kw: ('1\n00:00:01,000 --> 00:00:02,000\nNEW\n', 'ja')
    )
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 7)

    res = pipeline.run_pipeline_whisper_stage('episode', 105, target_languages=['es'], job_id=3)

    assert existing.read_text(encoding='utf-8') == 'ORIGINAL'
    assert res['whisper_path'] == str(existing)
    assert queued[0]['kwargs']['source_path'] == str(existing)


def test_whisper_stage_reuses_existing_whisper_file_without_transcribing(monkeypatch, tmp_path):
    video = _setup_video(tmp_path, name='Anime - S01E06.mkv')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    existing = tmp_path / 'Anime - S01E06.Whisper.ja.srt'
    existing.write_text('ORIGINAL', encoding='utf-8')

    metadata = SimpleNamespace(title='Anime', season=1, episode=6, path=video, audio_language="['Japanese']")
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, video, 'Anime - S01E06'))
    monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)

    def fail_transcribe(**_kw):
        raise AssertionError('existing Whisper subtitle must be reused')

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', fail_transcribe)
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: 8)

    res = pipeline.run_pipeline_whisper_stage('episode', 106, target_languages=['es'], job_id=3)
    assert res['whisper_path'] == str(existing)
    assert existing.read_text(encoding='utf-8') == 'ORIGINAL'


def test_pool_excluding_providers_drops_whisperai(monkeypatch):
    from subtitles import pool as pool_module

    created = []
    monkeypatch.setattr(pool_module, 'get_providers', lambda: ['opensubtitlescom', 'whisperai', 'embeddedsubtitles'])
    monkeypatch.setattr(
        pool_module, '_init_pool', lambda media_type, profile_id=None, providers=None: created.append(providers) or 'P'
    )
    monkeypatch.setattr(pool_module, '_excluding_pools', {})

    assert pool_module._get_pool_excluding('series', 2, ['whisperai']) == 'P'
    assert created == [['opensubtitlescom', 'embeddedsubtitles']]


def test_load_search_fields_reads_profile_scene_and_audio_from_database():
    from app.database import TableEpisodes, TableLanguagesProfiles, TableMovies, TableShows, database, delete, insert

    profile_id, series_id, episode_id, movie_id = 94001, 94002, 94003, 94004

    def cleanup():
        database.execute(delete(TableEpisodes).where(TableEpisodes.sonarrSeriesId == series_id))
        database.execute(delete(TableShows).where(TableShows.sonarrSeriesId == series_id))
        database.execute(delete(TableMovies).where(TableMovies.radarrId == movie_id))
        database.execute(delete(TableLanguagesProfiles).where(TableLanguagesProfiles.profileId == profile_id))

    cleanup()
    try:
        database.execute(insert(TableLanguagesProfiles).values(profileId=profile_id, items='[]', name='Pipeline'))
        database.execute(insert(TableShows).values(
            sonarrSeriesId=series_id, title='Pipeline Show', path='/tv/Pipeline Show', tvdbId=940002,
            profileId=profile_id, audio_language="['Japanese']",
        ))
        database.execute(insert(TableEpisodes).values(
            sonarrEpisodeId=episode_id, sonarrSeriesId=series_id, episode_file_id=9401,
            path='/tv/Pipeline Show/S01E01.mkv', season=1, episode=1, title='Ep 1', monitored='True',
            sceneName='Pipeline.Show.S01E01', audio_language="['Japanese']",
        ))
        database.execute(insert(TableMovies).values(
            radarrId=movie_id, movie_file_id=9402, title='Pipeline Movie', path='/movies/Pipeline Movie.mkv',
            tmdbId=940004, monitored='True', sceneName=None, audio_language="['French']", profileId=profile_id,
        ))

        assert pipeline._load_search_fields('episode', episode_id) == {
            'profile_id': profile_id, 'scene_name': 'Pipeline.Show.S01E01', 'audio_language': 'Japanese',
            'title': 'Ep 1',
        }
        assert pipeline._load_search_fields('movie', movie_id) == {
            'profile_id': profile_id, 'scene_name': None, 'audio_language': 'French', 'title': 'Pipeline Movie',
        }
        assert pipeline._load_search_fields('movie', 999999999) is None
        assert pipeline._detect_primary_audio_language(SimpleNamespace(audio_language="['Japanese']")) == 'ja'
    finally:
        cleanup()
