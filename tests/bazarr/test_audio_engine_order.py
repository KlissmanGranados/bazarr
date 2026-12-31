# coding=utf-8
"""Audio engines are tried in the configured order until one answers."""
from types import SimpleNamespace
from unittest import mock

import pytest
import requests
from dynaconf.validator import ValidationError

from app import config as app_config
from app.config import settings
from app.events import services
from app.jobs_queue import JobCanceled
from subtitles.tools import pipeline


@pytest.fixture
def engines(monkeypatch):
    """The real transcription with the three engines usable and scripted; ``calls`` lists who was asked."""
    provider = SimpleNamespace(initialize=lambda: None, terminate=lambda: None,
                               encode_audio_stream=lambda *_a: b'\0' * 32000)
    monkeypatch.setattr('subliminal_patch.providers.whisperai.WhisperAIProvider', lambda **_kw: provider)
    monkeypatch.setattr('app.get_providers.get_providers_auth', lambda: {'whisperai': {'ffmpeg_path': 'ffmpeg'}})
    monkeypatch.setattr(pipeline.antigravity_cli, 'find_binary', lambda: '/usr/local/bin/agy')
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', 'k')
    world = SimpleNamespace(calls=[], errors={}, segments=[{'start': 0, 'end': 1, 'text': 'hi'}])

    def answer(name):
        world.calls.append(name)
        if name in world.errors:
            raise world.errors[name]
        return world.segments, 'ja'

    def post(*_args, **_kwargs):
        segments, language = answer('local')
        return SimpleNamespace(raise_for_status=lambda: None,
                               json=lambda: {'segments': segments, 'language': language})

    monkeypatch.setattr(pipeline.groq_transcriber, 'transcribe', lambda *_a: answer('groq'))
    monkeypatch.setattr(pipeline.antigravity_transcriber, 'transcribe', lambda *_a, **_kw: answer('antigravity'))
    monkeypatch.setattr(pipeline.requests, 'post', post)
    world.order = lambda *names: monkeypatch.setitem(settings.whisperai, 'engines', list(names))
    return world


def transcribe():
    return pipeline._transcribe_with_whisper_service('/x/V.mkv')


@pytest.mark.parametrize('order', [
    ('local', 'groq', 'antigravity'), ('groq', 'antigravity', 'local'), ('antigravity', 'local', 'groq')])
def test_the_next_engine_is_tried_only_when_one_fails(engines, order):
    engines.order(*order)
    assert transcribe()[1] == 'ja'
    assert engines.calls == [order[0]]

    engines.calls.clear()
    engines.errors = {name: RuntimeError('down') for name in order[:2]}
    assert transcribe()[1] == 'ja'
    assert engines.calls == list(order)
    assert pipeline._step_context.engine == pipeline.AUDIO_ENGINES[order[2]].service


def test_an_engine_missing_its_settings_is_skipped(engines, monkeypatch):
    engines.order('groq', 'antigravity', 'local')
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', ' ')
    monkeypatch.setattr(pipeline.antigravity_cli, 'find_binary', lambda: None)

    assert pipeline._audio_engine_label() == 'Whisper'
    transcribe()
    assert engines.calls == ['local']

    monkeypatch.setitem(settings.whisperai, 'endpoint', '')
    assert pipeline._whisper_lane_available() is False
    assert transcribe() == (None, None)


def test_an_engine_out_of_the_list_is_never_used(engines):
    engines.order('groq')
    engines.errors = {'groq': RuntimeError('down')}

    assert transcribe() == (None, None)
    assert engines.calls == ['groq']


def test_an_unreachable_engine_is_unavailable_even_when_another_answers(engines):
    engines.order('local', 'groq')
    engines.errors = {'local': requests.ConnectionError()}

    transcribe()

    assert [state['service'] for state in services.unavailable()] == ['whisperai']


def test_no_speech_is_an_answer_and_not_a_failure(engines):
    engines.order('groq', 'local')
    engines.segments = []

    assert transcribe()[0] is None
    assert engines.calls == ['groq']


@pytest.mark.parametrize('order', [('local', 'groq'), ('groq', 'local'), ('antigravity', 'local')])
def test_a_cancellation_does_not_try_the_next_engine(engines, order):
    engines.order(*order)
    engines.errors = {order[0]: JobCanceled()}

    with pytest.raises(JobCanceled):
        transcribe()
    assert engines.calls == [order[0]]


def test_the_last_error_is_the_one_reported(engines):
    engines.order('groq', 'local')
    engines.errors = {'groq': RuntimeError('quota'), 'local': RuntimeError('down')}

    with pytest.raises(RuntimeError, match='down') as caught:
        transcribe()
    assert caught.value.service == 'whisperai'


# --- settings ----------------------------------------------------------------------------------------------------

@pytest.mark.parametrize('engine, endpoint, expected', [
    ('local', 'http://whisper:9000', ['local']),
    ('local', '', ['local']),
    ('groq', 'http://whisper:9000', ['groq', 'local']),
    ('antigravity', 'http://whisper:9000', ['antigravity', 'local']),
    ('antigravity', ' ', ['antigravity']),
])
def test_migration_keeps_the_engines_used_until_now(monkeypatch, engine, endpoint, expected):
    whisper = SimpleNamespace(engine=engine, endpoint=endpoint, engines=['local'], engines_migrated=False)
    writes = []
    monkeypatch.setattr(app_config, 'settings', SimpleNamespace(whisperai=whisper))
    monkeypatch.setattr(app_config, 'write_config', lambda: writes.append(True))

    app_config.migrate_audio_engines()
    assert (whisper.engines, whisper.engines_migrated, writes) == (expected, True, [True])

    whisper.engines = ['groq']
    app_config.migrate_audio_engines()
    assert (whisper.engines, writes) == (['groq'], [True])


@pytest.fixture
def stored(monkeypatch, tmp_path):
    import app.database as app_database

    monkeypatch.setattr(app_database, 'database', mock.MagicMock())
    monkeypatch.setattr(app_config, 'config_yaml_file', str(tmp_path / 'config.yaml'))
    monkeypatch.setitem(settings.whisperai, 'engines', ['local'])
    monkeypatch.setitem(settings.whisperai, 'engines_migrated', True)


@pytest.mark.parametrize('posted', [['groq'], ['antigravity', 'local', 'groq']])
def test_the_order_is_saved_as_a_list(stored, posted):
    app_config.save_settings([('settings-whisperai-engines', posted),
                              ('settings-whisperai-engines_migrated', ['false'])])

    assert list(settings.whisperai.engines) == posted
    assert settings.whisperai.engines_migrated is True


@pytest.mark.parametrize('posted', [[''], ['groq', 'groq'], ['unknown']])
def test_an_invalid_order_is_refused(stored, posted):
    with pytest.raises(ValidationError, match='Audio engines'):
        app_config.save_settings([('settings-whisperai-engines', posted)])


def test_a_start_migrates_once_and_repairs_a_broken_list(tmp_path):
    from test_flow_groups_config import _start

    first = _start(tmp_path, {'whisperai': {'engine': 'antigravity', 'endpoint': 'http://whisper:9000'}})['whisperai']
    assert (first['engines'], first['engines_migrated']) == (['antigravity', 'local'], True)
    assert _start(tmp_path)['whisperai'] == first

    # Only a setting out of its limits is reset
    broken = _start(tmp_path, {'whisperai': {**first, 'engines': [{'a': 1}]}, 'flow': {}})['whisperai']
    assert (broken['engines'], broken['endpoint']) == (['local'], 'http://whisper:9000')
