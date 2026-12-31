# coding=utf-8
"""Flow config in two groups (D11): keys, effective order per group, save validation and startup migration."""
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

OBTAIN = ['existing', 'search', 'audio']
PROCESS = ['sync', 'translate', 'fixes']
STEPS = OBTAIN + PROCESS
NEW_KEYS = ['obtain_order', 'process_order', 'sync_enabled', 'fixes_enabled', 'sync_wait_for', 'fixes_wait_for',
            'groups_migrated']


def _flow(obtain_order=None, process_order=None, disabled=(), **wait_for):
    """Plain-value flow section with every step enabled and no dependencies unless stated."""
    flow = {'obtain_order': list(OBTAIN if obtain_order is None else obtain_order),
            'process_order': list(PROCESS if process_order is None else process_order)}
    for step in STEPS:
        flow[f'{step}_enabled'] = step not in disabled
        flow[f'{step}_wait_for'] = wait_for.get(step, [])
    return flow


@pytest.fixture
def flow_config():
    from subtitles.tools import flow_config as module
    return module


# --- keys ------------------------------------------------------------------------------------------------------

def test_new_keys_have_defaults_and_are_exposed(tmp_path):
    flow = _start(tmp_path, {})['flow']

    assert flow['obtain_order'] == OBTAIN
    assert flow['process_order'] == PROCESS
    assert flow['sync_enabled'] is False
    assert flow['fixes_enabled'] is False
    assert flow['sync_wait_for'] == []
    assert flow['fixes_wait_for'] == []
    assert flow['groups_migrated'] is True
    assert set(app_config.get_settings()['flow']) >= set(NEW_KEYS)


# --- effective order of a group --------------------------------------------------------------------------------

def test_default_group_orders(flow_config):
    assert flow_config.effective_group_order('obtain', _flow()) == OBTAIN
    assert flow_config.effective_group_order('process', _flow()) == PROCESS


def test_group_order_keeps_the_configured_order_and_only_enabled_steps(flow_config):
    flow = _flow(process_order=['fixes', 'translate', 'sync'], disabled=['translate'])

    assert flow_config.effective_group_order('process', flow) == ['fixes', 'sync']


@pytest.mark.parametrize('group, flow, expected', [
    ('obtain', _flow(search=['audio']), ['existing', 'audio', 'search']),
    ('process', _flow(translate=['fixes']), ['sync', 'fixes', 'translate']),
])
def test_group_order_runs_a_step_after_what_it_waits_for(flow_config, group, flow, expected):
    assert flow_config.effective_group_order(group, flow) == expected


@pytest.mark.parametrize('group, first', [('obtain', 'search'), ('process', 'translate')])
def test_first_enabled_step_of_a_group_has_no_dependencies(flow_config, group, first):
    flow = _flow(disabled=['existing', 'sync'], search=['audio'], translate=['fixes'], audio=['search'],
                 fixes=['translate'])

    result = flow_config.normalize_group(group, flow)

    assert result.wait_for[first] == ()
    assert flow_config.effective_group_order(group, flow)[0] == first


def test_group_view_drops_dependencies_on_the_other_group_and_repairs_the_order(flow_config):
    flow = _flow(obtain_order=['audio', 'sync', 'audio'], search=['sync', 'translate', 'existing'],
                 translate=['search', 'sync'])

    obtain = flow_config.normalize_group('obtain', flow)

    assert obtain.order == ('audio', 'existing', 'search')
    assert obtain.wait_for['search'] == ('existing',)
    assert flow_config.normalize_group('process', flow).wait_for['translate'] == ('sync',)


def test_group_helpers_read_the_global_settings_when_nothing_is_passed(flow_config, monkeypatch):
    monkeypatch.setitem(settings.flow, 'process_order', ['fixes', 'sync', 'translate'])

    assert flow_config.normalize_group('process').order == ('fixes', 'sync', 'translate')


def test_group_validation_reports_a_cycle(flow_config):
    errors = flow_config.group_validation_errors('process', _flow(translate=['fixes'], fixes=['translate']))

    assert errors == ['Subtitle flow: circular dependency (Translate -> Fixes -> Translate, '
                      'where each step waits for the next one).']


# --- saving ----------------------------------------------------------------------------------------------------

@pytest.fixture
def stored(monkeypatch, tmp_path):
    """A config file holding an all-enabled flow without dependencies, saved through save_settings."""
    import app.database as app_database

    monkeypatch.setattr(app_database, 'database', mock.MagicMock())
    path = tmp_path / 'config.yaml'
    monkeypatch.setattr(app_config, 'config_yaml_file', str(path))
    saved = dict(settings.flow)
    app_config.save_settings([(f'settings-flow-{s}_enabled', ['true']) for s in STEPS + ['translate']] +
                             [(f'settings-flow-{s}_wait_for', ['']) for s in STEPS + ['translate']] +
                             [('settings-flow-order', ['existing', 'search', 'translate', 'audio']),
                              ('settings-flow-obtain_order', list(OBTAIN)),
                              ('settings-flow-process_order', list(PROCESS))])
    yield path
    for key, value in saved.items():
        settings.flow[key] = value


def _persisted(path):
    return yaml.safe_load(path.read_text())['flow']


def test_save_keeps_one_element_lists_as_lists_after_a_reload(stored):
    app_config.save_settings([('settings-flow-sync_wait_for', ['fixes']),
                              ('settings-flow-translate_wait_for', ['fixes']),
                              ('settings-flow-search_wait_for', ['existing'])])
    # A new process loads the saved file and writes it back
    flow = _start(stored.parent)['flow']

    assert flow['sync_wait_for'] == ['fixes']
    assert flow['translate_wait_for'] == ['fixes']
    assert flow['search_wait_for'] == ['existing']


def test_save_ignores_the_dependencies_of_the_first_step_of_a_group(stored):
    app_config.save_settings([('settings-flow-sync_wait_for', ['translate']),
                              ('settings-flow-translate_wait_for', ['sync'])])

    assert _persisted(stored)['sync_wait_for'] == ['translate']


def test_save_stores_the_new_orders_and_switches(stored):
    app_config.save_settings([('settings-flow-obtain_order', ['audio', 'search', 'existing']),
                              ('settings-flow-process_order', ['translate', 'fixes', 'sync']),
                              ('settings-flow-sync_enabled', ['false']),
                              ('settings-flow-fixes_enabled', ['false'])])

    flow = _persisted(stored)
    assert flow['obtain_order'] == ['audio', 'search', 'existing']
    assert flow['process_order'] == ['translate', 'fixes', 'sync']
    assert flow['sync_enabled'] is False
    assert flow['fixes_enabled'] is False


@pytest.mark.parametrize('items, message', [
    # unknown id
    ([('obtain_order', ['existing', 'search', 'audio', 'bogus'])], 'order of Obtain'),
    ([('process_order', ['sync', 'translate', 'bogus'])], 'order of Process'),
    ([('sync_wait_for', ['bogus'])], 'Timing sync may only wait for: translate, fixes.'),
    # id of the other group
    ([('obtain_order', ['existing', 'search', 'sync'])], 'order of Obtain'),
    ([('process_order', ['sync', 'translate', 'fixes', 'audio'])], 'order of Process'),
    ([('fixes_wait_for', ['search'])], 'Fixes may only wait for: sync, translate.'),
    # missing and repeated steps
    ([('obtain_order', ['search', 'existing'])], 'order of Obtain'),
    ([('process_order', [''])], 'order of Process'),
    ([('obtain_order', ['existing', 'search', 'audio', 'search'])], 'order of Obtain'),
    ([('process_order', ['sync', 'sync', 'fixes'])], 'order of Process'),
    # itself
    ([('sync_wait_for', ['sync'])], 'Timing sync may only wait for'),
    ([('fixes_wait_for', ['fixes'])], 'Fixes may only wait for'),
    ([('translate_wait_for', ['translate'])], 'Translate may only wait for'),
    # cycles
    ([('translate_wait_for', ['fixes']), ('fixes_wait_for', ['translate'])], 'Translate -> Fixes -> Translate'),
    ([('process_order', ['fixes', 'sync', 'translate']), ('sync_wait_for', ['translate']),
      ('translate_wait_for', ['sync'])], 'circular dependency'),
])
def test_save_rejects_and_leaves_the_file_byte_identical(stored, items, message):
    before = stored.read_bytes()

    with pytest.raises(ValidationError) as error:
        app_config.save_settings([(f'settings-flow-{key}', value) for key, value in items])

    assert message in error.value.message
    assert stored.read_bytes() == before


def test_a_refused_save_rolls_the_values_back(stored):
    settings.reload()
    values = app_config.get_settings()['flow']

    with pytest.raises(ValidationError):
        app_config.save_settings([('settings-flow-process_order', ['sync'])])

    assert app_config.get_settings()['flow'] == values


@pytest.mark.parametrize('items', [
    [('translate_enabled', ['true'])],
    [('sync_enabled', ['true'])],
])
def test_save_rejects_enabling_the_step_that_completes_a_group_cycle(stored, items):
    disabled = items[0][0]
    app_config.save_settings([(f'settings-flow-{disabled}', ['false']),
                              ('settings-flow-process_order', ['fixes', 'sync', 'translate']),
                              ('settings-flow-sync_wait_for', ['translate']),
                              ('settings-flow-translate_wait_for', ['sync'])])
    before = stored.read_bytes()

    with pytest.raises(ValidationError) as error:
        app_config.save_settings([(f'settings-flow-{key}', value) for key, value in items])

    assert 'circular dependency' in error.value.message
    assert stored.read_bytes() == before


def test_save_rejects_an_obtain_cycle_that_only_the_group_order_has(stored):
    # With audio first, its own dependencies are the ignored ones and existing and search wait for each other
    before = stored.read_bytes()

    with pytest.raises(ValidationError) as error:
        app_config.save_settings([('settings-flow-obtain_order', ['audio', 'existing', 'search']),
                                  ('settings-flow-existing_wait_for', ['search']),
                                  ('settings-flow-search_wait_for', ['existing'])])

    assert 'Search -> Existing subtitles' in error.value.message or \
        'Existing subtitles -> Search' in error.value.message
    assert stored.read_bytes() == before


def test_save_of_one_dependency_is_judged_with_the_stored_group(stored):
    app_config.save_settings([('settings-flow-obtain_order', ['audio', 'existing', 'search']),
                              ('settings-flow-existing_wait_for', ['search'])])
    before = stored.read_bytes()

    with pytest.raises(ValidationError):
        app_config.save_settings([('settings-flow-search_wait_for', ['existing'])])

    assert stored.read_bytes() == before


def test_save_cannot_change_the_groups_migration_flag(stored):
    settings.flow['groups_migrated'] = True

    app_config.save_settings([('settings-flow-groups_migrated', ['false'])])

    assert settings.flow.groups_migrated is True
    assert _persisted(stored)['groups_migrated'] is True


def test_settings_api_answers_406_with_the_message(stored):
    from flask import Flask

    from api.system.settings import SystemSettings

    before = stored.read_bytes()
    post = SystemSettings.post
    while hasattr(post, '__wrapped__'):
        post = post.__wrapped__

    with mock.patch('api.system.settings.event_stream'), \
            Flask(__name__).test_request_context(method='POST', data={'settings-flow-sync_wait_for': 'sync'}):
        message, code = post(SystemSettings())

    assert code == 406
    assert message == 'Subtitle flow: Timing sync may only wait for: translate, fixes.'
    assert stored.read_bytes() == before


# --- startup migration -----------------------------------------------------------------------------------------

def _fake_settings(order=('existing', 'search', 'translate', 'audio'), use_subsync=False, mods='', migrated=False):
    flow = SimpleNamespace(order=list(order), groups_migrated=migrated, migrated=True,
                           existing_wait_for=[], search_wait_for=['translate'], audio_wait_for=['sync', 'search'],
                           translate_wait_for=['sync', 'search'])
    return SimpleNamespace(general=SimpleNamespace(subzero_mods=mods),
                           subsync=SimpleNamespace(use_subsync=use_subsync), flow=flow)


def _migrate(monkeypatch, fake):
    writes = []
    monkeypatch.setattr(app_config, 'settings', fake)
    monkeypatch.setattr(app_config, 'write_config', lambda: writes.append(True))
    app_config.migrate_flow_groups_config()
    return writes


@pytest.mark.parametrize('order, obtain', [
    (['audio', 'translate', 'search', 'existing'], ['audio', 'search', 'existing']),
    (['audio', 'search'], ['audio', 'search', 'existing']),
    ([], OBTAIN),
])
def test_migration_reduces_the_old_order_to_the_obtain_steps(monkeypatch, order, obtain):
    fake = _fake_settings(order=order)

    writes = _migrate(monkeypatch, fake)

    assert fake.flow.obtain_order == obtain
    assert fake.flow.process_order == PROCESS
    assert fake.flow.order == order
    assert fake.flow.groups_migrated is True
    assert writes == [True]


@pytest.mark.parametrize('use_subsync, mods, fixes', [
    (True, '', False),
    (False, 'remove_HI', True),
    (True, 'remove_HI,OCR_fixes', True),
    (False, "['common']", True),
    (False, '[]', False),
])
def test_migration_derives_sync_and_fixes_from_their_settings(monkeypatch, use_subsync, mods, fixes):
    fake = _fake_settings(use_subsync=use_subsync, mods=mods)

    _migrate(monkeypatch, fake)

    assert fake.flow.sync_enabled is use_subsync
    assert fake.flow.fixes_enabled is fixes
    assert fake.subsync.use_subsync is use_subsync
    assert fake.general.subzero_mods == mods


def test_migration_leaves_the_present_wait_for_keys_and_the_group_view_drops_the_other_group(monkeypatch, flow_config):
    fake = _fake_settings(use_subsync=True)

    _migrate(monkeypatch, fake)

    assert fake.flow.search_wait_for == ['translate']
    assert fake.flow.audio_wait_for == ['sync', 'search']
    assert fake.flow.translate_wait_for == ['sync', 'search']
    obtain = flow_config.normalize_group('obtain', vars(fake.flow))
    assert obtain.wait_for['search'] == ()
    assert obtain.wait_for['audio'] == ('search',)
    assert flow_config.normalize_group('process', vars(fake.flow)).wait_for['translate'] == ('sync',)


def test_migration_runs_only_once(monkeypatch):
    fake = _fake_settings(use_subsync=True, migrated=True)
    before = dict(vars(fake.flow))

    writes = _migrate(monkeypatch, fake)

    assert vars(fake.flow) == before
    assert writes == []


# --- startup, end to end ---------------------------------------------------------------------------------------

def _start(tmp_path, config=None):
    """Import app.config in a fresh process against a scratch config file and return what it leaves behind."""
    path = tmp_path / 'config.yaml'
    if config is not None:
        path.write_text(yaml.safe_dump(config))
    repo_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    environment = os.environ | {'PYTHONPATH': os.path.join(repo_root, 'bazarr'),
                                'BAZARR_CONFIG_BASE_FILE_PATH': str(tmp_path)}
    subprocess.run([sys.executable, '-c', 'import app.libs, app.config'], check=True, cwd=tmp_path, env=environment,
                   capture_output=True, text=True)
    return yaml.safe_load(path.read_text())


def test_start_migrates_an_install_whose_flow_was_already_migrated(tmp_path):
    result = _start(tmp_path, {'flow': {'migrated': True, 'order': ['audio', 'translate', 'search', 'existing'],
                                        'search_wait_for': ['translate']},
                               'subsync': {'use_subsync': True},
                               'general': {'subzero_mods': 'remove_HI'}})
    first = (tmp_path / 'config.yaml').read_bytes()

    assert result['flow']['obtain_order'] == ['audio', 'search', 'existing']
    assert result['flow']['process_order'] == PROCESS
    assert result['flow']['sync_enabled'] is True
    assert result['flow']['fixes_enabled'] is True
    assert result['flow']['groups_migrated'] is True
    assert result['flow']['order'] == ['audio', 'translate', 'search', 'existing']
    assert result['flow']['search_wait_for'] == ['translate']
    assert result['subsync']['use_subsync'] is True
    assert result['general']['subzero_mods'] == 'remove_HI'

    _start(tmp_path)
    assert (tmp_path / 'config.yaml').read_bytes() == first


# --- saving judges the groups only ----------------------------------------------------------------------------

@pytest.mark.parametrize('items, message', [
    ([('existing_wait_for', ['existing'])], 'Existing subtitles may only wait for'),
    ([('search_wait_for', ['translate'])], 'Search online may only wait for'),
    ([('audio_wait_for', ['sync'])], 'Generate from audio may only wait for'),
    ([('search_wait_for', ['bogus'])], 'Search online may only wait for'),
    ([('translate_wait_for', ['search'])], 'Translate may only wait for'),
    ([('existing_wait_for', ['search']), ('search_wait_for', ['existing']), ('audio_enabled', ['true'])],
     'Existing subtitles -> Search online'),
])
def test_any_posted_key_of_a_group_validates_it(stored, items, message):
    app_config.save_settings([('settings-flow-obtain_order', ['audio', 'existing', 'search'])])
    before = stored.read_bytes()

    with pytest.raises(ValidationError) as error:
        app_config.save_settings([(f'settings-flow-{key}', value) for key, value in items])

    assert message in error.value.message
    assert stored.read_bytes() == before


def test_the_old_order_is_not_judged_on_save(stored):
    app_config.save_settings([('settings-flow-order', ['search', 'bogus', 'search'])])

    assert _persisted(stored)['order'] == ['search', 'bogus', 'search']
