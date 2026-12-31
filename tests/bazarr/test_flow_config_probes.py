# coding=utf-8
"""Spec probes for the flow section: save path (S3, D2) and startup migration (S1, D1)."""
import os
import subprocess
import sys
from unittest import mock

import pytest
import yaml
from dynaconf.validator import ValidationError

from app import config as app_config
from app.config import settings

STEPS = ['existing', 'search', 'translate', 'audio']


@pytest.fixture
def stored(monkeypatch, tmp_path):
    """A config file holding an all-enabled flow without dependencies, saved through save_settings."""
    import app.database as app_database

    monkeypatch.setattr(app_database, 'database', mock.MagicMock())
    path = tmp_path / 'config.yaml'
    monkeypatch.setattr(app_config, 'config_yaml_file', str(path))
    saved = dict(settings.flow)
    app_config.save_settings([(f'settings-flow-{s}_enabled', ['true']) for s in STEPS] +
                             [(f'settings-flow-{s}_wait_for', ['']) for s in STEPS] +
                             [('settings-flow-order', list(STEPS))])
    yield path
    for key, value in saved.items():
        settings.flow[key] = value


@pytest.mark.parametrize('key, value', [
    ('settings-flow-search_wait_for', ['search']),
    ('settings-flow-search_wait_for', ['bogus']),
    ('settings-flow-obtain_order', ['bogus', 'search']),
])
def test_save_rejects_values_it_would_ignore(stored, key, value):
    before = stored.read_bytes()

    with pytest.raises(ValidationError):
        app_config.save_settings([(key, value)])

    assert stored.read_bytes() == before


def test_save_rejects_enabling_the_step_that_completes_a_cycle(stored):
    app_config.save_settings([('settings-flow-audio_enabled', ['false']),
                              ('settings-flow-search_wait_for', ['audio']),
                              ('settings-flow-audio_wait_for', ['search'])])
    before = stored.read_bytes()

    with pytest.raises(ValidationError):
        app_config.save_settings([('settings-flow-audio_enabled', ['true'])])

    assert stored.read_bytes() == before


def _start(tmp_path):
    repo_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    environment = os.environ | {'PYTHONPATH': os.path.join(repo_root, 'bazarr'),
                                'BAZARR_CONFIG_BASE_FILE_PATH': str(tmp_path)}
    subprocess.run([sys.executable, '-c', 'import app.libs, app.config'], check=True, cwd=tmp_path, env=environment,
                   capture_output=True, text=True)
    return (tmp_path / 'config.yaml').read_bytes()


@pytest.mark.parametrize('pairs, translate', [(['en:es'], True), ([], False)])
def test_migration_keeps_classic_translation_on_import(tmp_path, pairs, translate):
    (tmp_path / 'config.yaml').write_text(yaml.safe_dump({'translator': {
        'use_subtitle_pipeline': False, 'translate_fallback_enabled': False,
        'auto_translate_on_import': True, 'auto_translate_pairs': pairs}}))

    assert yaml.safe_load(_start(tmp_path))['flow']['translate_enabled'] is translate


def test_second_start_leaves_the_file_byte_identical_and_keeps_user_keys(tmp_path):
    (tmp_path / 'config.yaml').write_text(yaml.safe_dump({
        'general': {'use_whisper_fallback_series': True, 'minimum_score': 77},
        'mycustom': {'kept': 'value'}}))

    first = _start(tmp_path)

    assert _start(tmp_path) == first
    result = yaml.safe_load(first)
    assert result['general']['use_whisper_fallback_series'] is True
    assert result['general']['minimum_score'] == 77
    assert result['mycustom'] == {'kept': 'value'}
