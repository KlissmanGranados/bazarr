# coding=utf-8
"""Subtitle flow configuration: order, on/off, per-step dependencies, save validation and startup migration."""
import os
import subprocess
import sys
from types import SimpleNamespace
from unittest import mock

import pytest
import yaml
from dynaconf.validator import ValidationError

from app import config as app_config
from app.config import settings

STEPS = ['existing', 'search', 'translate', 'audio']


def _flow(order=None, disabled=(), audio=True, **wait_for):
    """Plain-value flow section with every step enabled and no dependencies unless stated."""
    flow = {'order': list(STEPS if order is None else order)}
    for step in STEPS:
        flow[f'{step}_enabled'] = step not in disabled and (audio or step != 'audio')
        flow[f'{step}_wait_for'] = wait_for.get(step, [])
    return flow


@pytest.fixture
def flow_config():
    from subtitles.tools import flow_config as module
    return module


# --- normalization ---------------------------------------------------------------------------------------------

def test_normalize_drops_unknown_and_duplicated_steps_and_appends_missing_ones(flow_config):
    result = flow_config.normalize({'order': ['translate', 'bogus', 'translate', 'search']})

    assert result.order == ('translate', 'search', 'existing', 'audio')


def test_normalize_uses_defaults_for_missing_keys(flow_config):
    result = flow_config.normalize({})

    assert result.order == tuple(STEPS)
    assert result.enabled == {'existing': True, 'search': True, 'translate': True, 'audio': False}
    assert result.wait_for == {'existing': (), 'search': (), 'translate': ('sync',), 'audio': ()}


def test_normalize_cleans_unknown_self_and_duplicated_dependencies(flow_config):
    result = flow_config.normalize(_flow(search=['search', 'bogus', 'sync', 'audio', 'sync']))

    assert result.wait_for['search'] == ('sync', 'audio')


def test_normalize_accepts_a_scalar_where_a_list_is_expected(flow_config):
    result = flow_config.normalize({'order': 'audio', 'search_wait_for': 'sync'})

    assert result.order == ('audio', 'existing', 'search', 'translate')
    assert result.wait_for['search'] == ('sync',)


def test_first_enabled_step_has_no_dependencies(flow_config):
    flow = _flow(disabled=['existing'], existing=['audio'], search=['sync', 'translate'], translate=['sync'])

    result = flow_config.normalize(flow)

    assert result.wait_for['search'] == ()
    assert result.wait_for['translate'] == ('sync',)
    assert result.wait_for['existing'] == ('audio',)  # disabled: not the first step, kept as stored


def test_normalize_reads_the_global_settings_when_nothing_is_passed(flow_config, monkeypatch):
    monkeypatch.setitem(settings.flow, 'order', ['audio', 'search', 'existing', 'translate'])

    assert flow_config.normalize().order == ('audio', 'search', 'existing', 'translate')


# --- effective order -------------------------------------------------------------------------------------------

def test_effective_order_keeps_configured_order_and_only_enabled_steps(flow_config):
    flow = _flow(order=['translate', 'audio', 'search', 'existing'], disabled=['audio'])

    assert flow_config.effective_order(flow) == ['translate', 'search', 'existing']


def test_effective_order_moves_a_step_after_what_it_waits_for(flow_config):
    flow = _flow(search=['audio'])

    assert flow_config.effective_order(flow) == ['existing', 'translate', 'audio', 'search']


def test_effective_order_ignores_disabled_dependencies_and_sync(flow_config):
    flow = _flow(audio=False, search=['audio', 'sync'])

    assert flow_config.effective_order(flow) == ['existing', 'search', 'translate']


def test_effective_order_still_returns_every_enabled_step_on_a_hand_edited_cycle(flow_config):
    flow = _flow(search=['translate'], translate=['search'])

    assert flow_config.effective_order(flow) == ['existing', 'audio', 'search', 'translate']


# --- validation and sync ---------------------------------------------------------------------------------------

def test_validation_reports_a_cycle_between_steps(flow_config):
    errors = flow_config.validation_errors(_flow(search=['translate'], translate=['audio']) |
                                           {'audio_wait_for': ['search']})

    assert len(errors) == 1
    assert 'Search -> Translate -> Generate from audio -> Search' in errors[0]


@pytest.mark.parametrize('flow', [
    _flow(translate=['search', 'sync']),
    _flow(existing=['search'], search=['existing']),  # the first step's dependency is ignored
    _flow(disabled=['translate'], search=['translate'], translate=['search']),
])
def test_validation_accepts_flows_without_an_active_cycle(flow_config, flow):
    assert flow_config.validation_errors(flow) == []


def test_waits_for_sync(flow_config):
    flow = _flow(search=['sync'], translate=['search'], existing=['sync'])

    assert flow_config.waits_for_sync('search', flow) is True
    assert flow_config.waits_for_sync('translate', flow) is False
    assert flow_config.waits_for_sync('existing', flow) is False  # first step


# --- settings save ---------------------------------------------------------------------------------------------

@pytest.fixture
def saving(monkeypatch, tmp_path):
    """Run save_settings with the real writer pointed at a scratch config file and a stubbed database."""
    import app.database as app_database

    database = mock.MagicMock()
    monkeypatch.setattr(app_database, 'database', database)
    target = tmp_path / 'config.yaml'
    monkeypatch.setattr(app_config, 'config_yaml_file', str(target))
    saved = dict(settings.flow)
    enabled_providers = settings.general.enabled_providers
    for step in STEPS:
        settings.flow[f'{step}_enabled'] = True
        settings.flow[f'{step}_wait_for'] = []
    yield SimpleNamespace(database=database, path=target)
    for key, value in saved.items():
        settings.flow[key] = value
    settings.general.enabled_providers = enabled_providers


def _persisted(saving):
    return yaml.safe_load(saving.path.read_text())


def test_save_keeps_one_element_flow_lists_as_lists(saving):
    app_config.save_settings([(f'settings-flow-{step}_wait_for', ['sync']) for step in STEPS] +
                             [('settings-flow-order', ['search'])])

    flow = _persisted(saving)['flow']
    assert [flow[f'{step}_wait_for'] for step in STEPS] == [['sync']] * 4
    assert flow['order'] == ['search']


def test_save_stores_an_emptied_dependency_list_as_empty(saving):
    app_config.save_settings([('settings-flow-translate_wait_for', [''])])

    assert _persisted(saving)['flow']['translate_wait_for'] == []


def test_save_rejects_a_dependency_cycle_and_writes_nothing(saving):
    settings.reload()
    stored = app_config.get_settings()['flow']

    with pytest.raises(ValidationError) as error:
        app_config.save_settings([('settings-flow-translate_enabled', ['true']),
                                  ('settings-flow-search_wait_for', ['translate']),
                                  ('settings-flow-translate_wait_for', ['search'])])

    assert 'Search -> Translate -> Search' in error.value.message
    assert not saving.path.exists()
    saving.database.execute.assert_not_called()
    # The rejected values are rolled back to what the file holds
    assert app_config.get_settings()['flow'] == stored


def test_save_rejects_a_duplicated_step_in_the_order(saving):
    settings.reload()
    stored = app_config.get_settings()['flow']

    with pytest.raises(ValidationError) as error:
        app_config.save_settings([('settings-flow-order', ['search', 'existing', 'search'])])

    assert 'order' in error.value.message
    assert not saving.path.exists()
    assert app_config.get_settings()['flow'] == stored


def test_save_cannot_change_the_migration_flag(saving):
    settings.flow['migrated'] = True

    app_config.save_settings([('settings-flow-migrated', ['false'])])

    assert settings.flow.migrated is True
    assert _persisted(saving)['flow']['migrated'] is True


def test_save_of_unrelated_settings_is_not_blocked_by_a_stored_cycle(saving):
    settings.flow['search_wait_for'] = ['translate']
    settings.flow['translate_wait_for'] = ['search']

    app_config.save_settings([('settings-general-enabled_providers', ['opensubtitlescom'])])

    assert _persisted(saving)['general']['enabled_providers'] == ['opensubtitlescom']


def test_get_settings_exposes_the_flow_section():
    flow = app_config.get_settings()['flow']

    assert set(flow) >= {'order', 'migrated', *(f'{s}_enabled' for s in STEPS), *(f'{s}_wait_for' for s in STEPS)}


# --- startup migration -----------------------------------------------------------------------------------------

def _fake_settings(whisper=False, pipeline_on=False, translate_fallback=False, migrated=False):
    return SimpleNamespace(
        general=SimpleNamespace(use_whisper_fallback=whisper),
        translator=SimpleNamespace(use_subtitle_pipeline=pipeline_on, translate_fallback_enabled=translate_fallback,
                                   auto_translate_on_import=False, auto_translate_pairs=[],
                                   auto_translate_manual_enabled=True),
        flow=SimpleNamespace(migrated=migrated),
    )


def _migrate(monkeypatch, fake):
    writes = []
    monkeypatch.setattr(app_config, 'settings', fake)
    monkeypatch.setattr(app_config, 'write_config', lambda: writes.append(True))
    app_config.migrate_flow_config()
    return writes


@pytest.mark.parametrize('whisper, pipeline_on, fallback, translate', [
    (False, False, False, False),
    (True, False, True, True),
    (False, True, False, True),
    (True, True, True, True),
])
def test_migration_derives_the_flow_from_the_old_switches(monkeypatch, whisper, pipeline_on, fallback, translate):
    fake = _fake_settings(whisper, pipeline_on, fallback)

    writes = _migrate(monkeypatch, fake)

    assert vars(fake.flow) == {
        'order': STEPS,
        'existing_enabled': True, 'search_enabled': True, 'translate_enabled': translate, 'audio_enabled': whisper,
        'existing_wait_for': [], 'search_wait_for': [], 'translate_wait_for': ['sync'], 'audio_wait_for': [],
        'run_on_import': True, 'migrated': True,
    }
    assert writes == [True]
    # The old switches stay: other code still reads them.
    assert fake.general.use_whisper_fallback is whisper
    assert fake.translator.use_subtitle_pipeline is pipeline_on


def test_migration_runs_only_once(monkeypatch):
    fake = _fake_settings(whisper=True, migrated=True)

    writes = _migrate(monkeypatch, fake)

    assert vars(fake.flow) == {'migrated': True}
    assert writes == []


# --- startup, end to end ---------------------------------------------------------------------------------------

def _start(tmp_path, config):
    """Import app.config in a fresh process against a scratch config file and return the file it leaves behind."""
    path = tmp_path / 'config.yaml'
    path.write_text(yaml.safe_dump(config))
    repo_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    environment = os.environ | {'PYTHONPATH': os.path.join(repo_root, 'bazarr'),
                                'BAZARR_CONFIG_BASE_FILE_PATH': str(tmp_path)}
    subprocess.run([sys.executable, '-c', 'import app.libs, app.config'], check=True, cwd=tmp_path, env=environment,
                   capture_output=True, text=True)
    return yaml.safe_load(path.read_text())


def test_startup_loads_a_config_with_removed_keys_and_migrates_after_the_whisper_switch(tmp_path):
    result = _start(tmp_path, {'general': {'use_whisper_fallback_series': True,
                                           'use_whisper_fallback_on_import': True,
                                           'enabled_providers': ['whisperai']}})

    assert result['flow']['audio_enabled'] is True
    assert result['flow']['translate_enabled'] is False
    assert result['flow']['migrated'] is True


def test_new_config_gets_no_removed_keys(tmp_path):
    result = _start(tmp_path, {})

    assert 'use_whisper_fallback_series' not in result['general']
    assert 'use_whisper_fallback_on_import' not in result['general']
    assert result['flow']['order'] == STEPS
    assert result['flow']['translate_wait_for'] == ['sync']
    assert result['flow']['audio_enabled'] is False
