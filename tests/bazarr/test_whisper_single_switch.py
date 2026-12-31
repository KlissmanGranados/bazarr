# coding=utf-8
"""The audio engine is configured once: the flow audio step decides where Whisper is offered."""
import sys
from types import SimpleNamespace
from unittest import mock

import pytest
from subliminal_patch.core import SZProviderPool, Language

from app import config as app_config
from app import get_providers as app_get_providers
from app.config import settings
from subtitles.tools import pipeline



# --- manual search pool -----------------------------------------------------------------------------------------

def test_manual_providers_include_whisperai_when_switch_on_without_enabling_it(monkeypatch):
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)

    providers = app_get_providers.get_providers()

    assert providers == ['opensubtitlescom', 'whisperai']


def test_manual_providers_include_whisperai_once_and_even_when_it_is_the_only_one(monkeypatch):
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    monkeypatch.setitem(settings.general, 'enabled_providers', [])
    assert app_get_providers.get_providers() == ['whisperai']

    monkeypatch.setitem(settings.general, 'enabled_providers', ['whisperai', 'opensubtitlescom'])
    assert app_get_providers.get_providers().count('whisperai') == 1


def test_manual_providers_exclude_whisperai_when_switch_off(monkeypatch):
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setitem(settings.flow, 'audio_enabled', False)

    assert app_get_providers.get_providers() == ['opensubtitlescom']


def test_pipeline_online_pool_still_excludes_whisperai(monkeypatch):
    from subtitles import pool

    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    seen = []
    monkeypatch.setattr(pool, '_init_pool', lambda media_type, profile_id=None, providers=None: seen.append(providers) or
                        SimpleNamespace(providers=providers))
    monkeypatch.setattr(pool, '_excluding_pools', {})

    pool._get_pool_excluding('series', 1, ['whisperai'])

    assert seen == [['opensubtitlescom']]


# --- whisper only as fallback in the pool ----------------------------------------------------------------------

def _fake_subtitle(provider_name, language):
    return SimpleNamespace(language=language, provider_name=provider_name, hearing_impaired=False,
                           hearing_impaired_verifiable=False, hash_verifiable=False, release_info=provider_name,
                           matches={'title', 'year'}, use_original_format=False)


def _download_best(monkeypatch, subtitles, scores, fallback_allowed, min_score=0):
    from subliminal_patch import core

    monkeypatch.setattr(core, 'compute_score', lambda matches, s, video, hi: (scores[s.provider_name], 0))
    pool = SZProviderPool.__new__(SZProviderPool)
    pool.providers = {'opensubtitles': None, 'whisperai': None}
    downloaded = []

    def fake_download(subtitle):
        downloaded.append(subtitle.provider_name)
        return True

    pool.download_subtitle = fake_download
    video = SimpleNamespace(name='movie.mkv')
    pool.download_best_subtitles(subtitles, video, {Language('eng')}, min_score=min_score,
                                 fallback_allowed=fallback_allowed)
    return downloaded


def test_whisperai_is_not_a_regular_provider_even_when_it_scores_best(monkeypatch):
    lang = Language('eng')
    subs = [_fake_subtitle('whisperai', lang), _fake_subtitle('opensubtitles', lang)]

    downloaded = _download_best(monkeypatch, subs, {'whisperai': 100, 'opensubtitles': 50}, fallback_allowed=True)

    assert downloaded == ['opensubtitles']


def test_whisperai_is_used_only_when_nothing_else_downloads_and_fallback_allowed(monkeypatch):
    lang = Language('eng')
    subs = [_fake_subtitle('whisperai', lang)]

    assert _download_best(monkeypatch, subs, {'whisperai': 100}, fallback_allowed=True) == ['whisperai']
    assert _download_best(monkeypatch, subs, {'whisperai': 100}, fallback_allowed=False) == []


# --- pipeline gate ---------------------------------------------------------------------------------------------

def _run_search_stage(monkeypatch, tmp_path, switch, endpoint):
    video = tmp_path / 'Show - S01E01.mkv'
    video.write_bytes(b'x')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', switch)
    monkeypatch.setitem(settings.flow, 'translate_enabled', True)
    monkeypatch.setitem(settings.flow, 'audio_enabled', switch)
    monkeypatch.setitem(settings.whisperai, 'endpoint', endpoint)
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['auto:es'])
    metadata = SimpleNamespace(title='Show', season=1, episode=1, path=str(video), audio_language="['Chinese']",
                               sonarrSeriesId=7)
    monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(video), []))
    monkeypatch.setattr(pipeline, '_search_online_without_whisper', lambda **_kw: None)
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *a, **kw: None)
    queued = []
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **kw: queued.append(kw) or 21)
    result = pipeline.run_pipeline_search_stage('episode', 1, target_languages=['es'], job_id=10)
    return result, queued


def test_pipeline_enqueues_whisper_when_switch_on_and_endpoint_set(monkeypatch, tmp_path):
    result, queued = _run_search_stage(monkeypatch, tmp_path, True, 'http://whisper:9000')

    assert result['status'] == 'queued_whisper'
    assert queued[0]['queue_lane'] == 'whisper'


def test_pipeline_does_not_enqueue_whisper_when_switch_off_even_with_endpoint(monkeypatch, tmp_path):
    result, queued = _run_search_stage(monkeypatch, tmp_path, False, 'http://whisper:9000')

    assert result['status'] == 'no_source'
    assert queued == []


def test_pipeline_enqueues_whisper_with_groq_key_and_no_endpoint(monkeypatch, tmp_path):
    monkeypatch.setitem(settings.whisperai, 'engines', ['groq', 'local'])
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', 'gsk_key')
    result, queued = _run_search_stage(monkeypatch, tmp_path, True, '')

    assert result['status'] == 'queued_whisper'
    assert queued[0]['queue_lane'] == 'whisper'


def test_pipeline_does_not_enqueue_whisper_when_switch_on_without_endpoint(monkeypatch, tmp_path):
    monkeypatch.setitem(settings.whisperai, 'engines', ['local'])
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', '')
    result, queued = _run_search_stage(monkeypatch, tmp_path, True, '')

    assert result['status'] == 'no_source'
    assert queued == []


# --- startup migration -----------------------------------------------------------------------------------------

def _fake_settings(providers, switch=False, pipeline_on=False, endpoint=''):
    return SimpleNamespace(
        general=SimpleNamespace(enabled_providers=list(providers), use_whisper_fallback=switch),
        translator=SimpleNamespace(use_subtitle_pipeline=pipeline_on),
        whisperai=SimpleNamespace(endpoint=endpoint),
    )


def _migrate(monkeypatch, fake):
    writes = []
    monkeypatch.setattr(app_config, 'settings', fake)
    monkeypatch.setattr(app_config, 'write_config', lambda: writes.append(True))
    app_config.migrate_whisper_single_switch()
    return writes


def test_migration_moves_whisperai_from_providers_to_the_switch(monkeypatch):
    fake = _fake_settings(['opensubtitles', 'whisperai', 'subdl'])

    writes = _migrate(monkeypatch, fake)

    assert fake.general.enabled_providers == ['opensubtitles', 'subdl']
    assert fake.general.use_whisper_fallback is True
    assert writes == [True]


def test_migration_turns_switch_on_when_pipeline_enabled_with_endpoint(monkeypatch):
    fake = _fake_settings(['opensubtitlescom'], pipeline_on=True, endpoint='http://whisper:9000')

    writes = _migrate(monkeypatch, fake)

    assert fake.general.enabled_providers == ['opensubtitlescom']
    assert fake.general.use_whisper_fallback is True
    assert writes == [True]


def test_migration_is_idempotent(monkeypatch):
    fake = _fake_settings(['whisperai'], pipeline_on=True, endpoint='http://whisper:9000')
    _migrate(monkeypatch, fake)

    writes = _migrate(monkeypatch, fake)

    assert fake.general.enabled_providers == []
    assert fake.general.use_whisper_fallback is True
    assert writes == []


def test_migration_changes_nothing_when_neither_applies(monkeypatch):
    fake = _fake_settings(['opensubtitlescom'], pipeline_on=True, endpoint='')

    writes = _migrate(monkeypatch, fake)

    assert fake.general.enabled_providers == ['opensubtitlescom']
    assert fake.general.use_whisper_fallback is False
    assert writes == []


def test_pipeline_on_without_whisper_endpoint_and_pipeline_off_with_endpoint_do_not_turn_switch_on(monkeypatch):
    fake = _fake_settings([], pipeline_on=False, endpoint='http://whisper:9000')

    assert _migrate(monkeypatch, fake) == []
    assert fake.general.use_whisper_fallback is False


# --- API save conversion ---------------------------------------------------------------------------------------

def test_save_settings_converts_whisperai_provider_into_the_switch(monkeypatch):
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', False)
    monkeypatch.setitem(settings.general, 'enabled_providers', [])
    monkeypatch.setattr(app_config, 'write_config', lambda: None)
    monkeypatch.setitem(sys.modules, 'app.database_stub', None)
    import app.database as app_database
    monkeypatch.setattr(app_database, 'database', mock.MagicMock())

    app_config.save_settings([('settings-general-enabled_providers', ['opensubtitlescom', 'whisperai'])])

    assert settings.general.enabled_providers == ['opensubtitlescom']
    assert settings.general.use_whisper_fallback is True


def test_save_settings_leaves_other_provider_lists_alone(monkeypatch):
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', False)
    monkeypatch.setitem(settings.general, 'enabled_providers', [])
    monkeypatch.setattr(app_config, 'write_config', lambda: None)
    import app.database as app_database
    monkeypatch.setattr(app_database, 'database', mock.MagicMock())

    app_config.save_settings([('settings-general-enabled_providers', ['opensubtitlescom'])])

    assert settings.general.enabled_providers == ['opensubtitlescom']
    assert settings.general.use_whisper_fallback is False


def test_throttled_whisperai_stays_out_of_the_provider_pool(monkeypatch):
    import datetime
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    until = datetime.datetime.now() + datetime.timedelta(minutes=5)
    monkeypatch.setitem(app_get_providers.tp, 'whisperai', ('ConnectionError', until, '5 minutes'))
    monkeypatch.setattr(app_get_providers, 'set_throttled_providers', lambda _data: None)

    assert app_get_providers.get_providers() == ['opensubtitlescom']


def test_update_throttled_provider_keeps_the_whisperai_throttle_when_switch_on(monkeypatch):
    import datetime
    monkeypatch.setitem(settings.general, 'enabled_providers', ['opensubtitlescom'])
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    until = datetime.datetime.now() + datetime.timedelta(minutes=5)
    monkeypatch.setitem(app_get_providers.tp, 'whisperai', ('ConnectionError', until, '5 minutes'))
    monkeypatch.setattr(app_get_providers, 'set_throttled_providers', lambda _data: None)
    monkeypatch.setattr(app_get_providers.event_stream, '__call__', lambda *a, **k: None, raising=False)

    app_get_providers.update_throttled_provider()

    assert 'whisperai' in app_get_providers.tp
