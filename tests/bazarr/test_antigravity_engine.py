# coding=utf-8
"""Antigravity as the audio engine and as a translator. ``agy`` is replaced by small shell scripts."""
import json
import os
from types import SimpleNamespace

import numpy as np
import pysubs2
import pytest

from app.config import settings
from app.jobs_queue import JobCanceled
from subtitles.tools import antigravity_cli as cli
from subtitles.tools import antigravity_transcriber as agy
from subtitles.tools import pipeline
from subtitles.tools.translate.services import antigravity_translator as translator
from subtitles.tools.translate.services.translator_factory import TranslatorFactory

SCHEMA = {'type': 'object'}


@pytest.fixture
def fake_agy(tmp_path, monkeypatch):
    config = tmp_path / 'config'
    config.mkdir()
    (tmp_path / 'work').mkdir()
    monkeypatch.setattr(cli.args, 'config_dir', str(config))
    binary = tmp_path / 'agy'
    monkeypatch.setattr(cli, 'find_binary', lambda: str(binary))

    def install(script):
        binary.write_text('#!/bin/sh\n' + script)
        binary.chmod(0o755)
        return tmp_path
    return install


def _run(tmp_path, **kwargs):
    return cli.run_prompt('hello', SCHEMA, 'gemini-helium-medium', str(tmp_path / 'work'), kwargs.pop('timeout', 5),
                          **kwargs)


def test_run_prompt_returns_the_structured_answer_and_locks_the_agent_down(fake_agy):
    root = fake_agy('printf "%s\\n" "$@" > "$HOME/argv"; mkdir -p "$HOME/.gemini/antigravity-cli/conversations"\n'
                    'echo \'{"status":"SUCCESS","structured_output":{"a":1}}\'')

    assert _run(root) == {'a': 1}

    home = root / 'config' / 'antigravity'
    argv = (home / 'argv').read_text().splitlines()
    assert '--dangerously-skip-permissions' not in argv
    sent = json.loads(argv[argv.index('--settings') + 1])
    assert sent['agentMode'] == '' and sent['allowNonWorkspaceAccess'] is False
    assert sent['permissions']['allow'] == [f'read_file({os.path.realpath(root / "work")})']
    assert {'command(*)', 'write_file(*)', 'read_url(*)', 'mcp(*)',
            f'read_file({os.path.realpath(root / "config")})'} <= set(sent['permissions']['deny'])
    # web search and subagents cannot be denied by rules: the agent must not have those tools at all
    assert argv[argv.index('--agent') + 1] == cli.AGENT_NAME
    agent = (home / '.gemini/config/agents' / f'{cli.AGENT_NAME}.md').read_text()
    tools = agent.split('tools:\n', 1)[1].split('excludeDefaultComponents: true')[0].split()
    assert tools == ['-', 'read_file', '-', 'finish']
    # the audio copies agy keeps are removed, its HOME (with the login) is not
    assert not (home / '.gemini/antigravity-cli/conversations').exists()


@pytest.mark.parametrize('error, expected, text', [
    ('not signed in; run agy login', cli.AntigravityUnavailable, 'agy login --no-browser'),
    ('authentication failed or timed out', cli.AntigravityUnavailable, 'agy login --no-browser'),
    ('RESOURCE_EXHAUSTED: weekly limit', cli.AntigravityUnavailable, 'quota'),
    ('something else', cli.AntigravityError, 'something else'),
])
def test_run_prompt_classifies_failures(fake_agy, error, expected, text):
    root = fake_agy(f'echo \'{json.dumps({"status": "ERROR", "error": error})}\'; exit 1')

    with pytest.raises(cli.AntigravityError, match=text) as caught:
        _run(root)
    assert type(caught.value) is expected


def test_run_prompt_kills_agy_when_the_job_is_canceled(fake_agy):
    root = fake_agy('echo $$ > "$HOME/pid"; exec sleep 60')

    def cancel():
        raise JobCanceled()

    with pytest.raises(JobCanceled):
        _run(root, check_cancel=cancel)
    with pytest.raises(ProcessLookupError):
        os.kill(int((root / 'config/antigravity/pid').read_text()), 0)


def test_history_is_kept_while_another_run_is_active(fake_agy, monkeypatch):
    root = fake_agy('mkdir -p "$HOME/.gemini/antigravity-cli/conversations"\n'
                    'echo \'{"status":"SUCCESS","structured_output":{}}\'')
    monkeypatch.setattr(cli, '_active_runs', 1)

    _run(root)

    assert (root / 'config/antigravity/.gemini/antigravity-cli/conversations').exists()


def _speech(total_seconds, *spans):
    flags = np.zeros(round(total_seconds / agy.FRAME_SECONDS), dtype=bool)
    for start, end in spans:
        flags[round(start / agy.FRAME_SECONDS):round(end / agy.FRAME_SECONDS)] = True
    return flags


def test_split_cuts_inside_the_longest_pause_and_covers_everything():
    speech = _speech(200, (0, 80), (80.6, 100), (104, 200))

    chunks = agy.split_at_silences(speech)

    assert [round(c[1] * agy.FRAME_SECONDS) for c in chunks] == [102, 200]
    assert chunks[0][0] == 0 and chunks[0][1] == chunks[1][0]


def test_split_without_any_pause_still_limits_the_chunk():
    chunks = agy.split_at_silences(_speech(300, (0, 300)))

    assert max(b - a for a, b in chunks) * agy.FRAME_SECONDS <= agy.CHUNK_MAX_SECONDS
    assert chunks[-1][1] == round(300 / agy.FRAME_SECONDS)


def test_align_moves_rounded_times_to_the_speech():
    # times measured with the real model: 11.5 was reported as 11.0 and 24.2 as 24.0
    speech = _speech(27, (3, 5.6), (11.5, 14.2), (24.2, 26.3))
    cues = [{'start': 3.0, 'end': 6.0, 'text': 'a'}, {'start': 11.0, 'end': 15.0, 'text': 'b'},
            {'start': 24.0, 'end': 26.0, 'text': 'c'}]

    aligned = agy.align_to_speech(cues, speech)

    assert [(c['start'], c['end']) for c in aligned] == [
        pytest.approx((3, 5.6), abs=0.04), pytest.approx((11.5, 14.2), abs=0.04), pytest.approx((24.2, 26.3), abs=0.04)]


def test_align_moves_a_cue_that_starts_or_ends_in_silence_to_the_voice():
    # measured with the real model: a cue 1.5 s early, and one that ended 1.1 s late
    speech = _speech(40, (10, 12), (27.1, 29))
    cues = [{'start': 10.0, 'end': 13.2, 'text': 'a'}, {'start': 25.6, 'end': 29.0, 'text': 'b'}]

    aligned = agy.align_to_speech(cues, speech)

    assert [(c['start'], c['end']) for c in aligned] == [
        pytest.approx((10, 12), abs=0.04), pytest.approx((27.1, 29), abs=0.04)]


def test_align_keeps_model_times_without_boundaries_and_never_overlaps():
    cues = [{'start': 5.0, 'end': 9.0, 'text': 'a'}, {'start': 8.0, 'end': 10.0, 'text': 'b'}]

    aligned = agy.align_to_speech(cues, _speech(30, (0, 30)))

    assert [(c['start'], c['end']) for c in aligned] == [(5.0, 8.0), (8.0, 10.0)]


@pytest.mark.parametrize('raw, seconds', [('00:03.500', 3.5), ('01:02:03,250', 3723.25), ('7', 7.0), ('x', None),
                                          (None, None)])
def test_parse_time(raw, seconds):
    assert agy.parse_time(raw) == seconds


@pytest.fixture
def chunked(monkeypatch):
    """Two chunks (0-102 s and 102-200 s) and a scripted model."""
    speech = _speech(200, (0, 80), (80.6, 100), (104, 200))
    monkeypatch.setattr(agy, 'speech_frames', lambda _pcm: speech)
    monkeypatch.setattr(agy, 'compress_audio_to_opus', lambda pcm, _ffmpeg: b'ogg')
    state = SimpleNamespace(calls=0, answers=[])

    def run_prompt(prompt, schema, model, workdir, timeout, check_cancel=None):
        assert os.listdir(workdir) and workdir in prompt
        answer = state.answers[state.calls]
        state.calls += 1
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(agy.antigravity_cli, 'run_prompt', run_prompt)
    return state


def _answer(start, end, text='hola', language='es'):
    return {'language': language, 'segments': [{'start': start, 'end': end, 'text': text}]}


def test_transcribe_adds_the_chunk_offset_and_reports_progress(chunked):
    chunked.answers = [_answer('00:40.000', '00:42.000'), _answer('00:40.000', '00:42.000', 'chau')]
    progress = []

    segments, language = agy.transcribe(b'', 'ffmpeg', 'm', on_progress=lambda *a: progress.append(a))

    assert language == 'es' and progress == [(0, 2), (1, 2)]
    assert [s['text'] for s in segments] == ['hola', 'chau']
    assert segments[0]['start'] == 40 and segments[1]['start'] == pytest.approx(142, abs=0.1)


def test_transcribe_retries_a_failed_chunk(chunked):
    chunked.answers = [agy.AntigravityError('x'), _answer('00:40', '00:42'), _answer('00:40', '00:42', 'chau')]

    segments, _language = agy.transcribe(b'', 'ffmpeg', 'm')

    assert [s['text'] for s in segments] == ['hola', 'chau']


def test_transcribe_splits_a_chunk_that_keeps_failing(chunked):
    # seen live: "INVALID_ARGUMENT ... file or media data is empty" made a whole episode fall back to Whisper
    chunked.answers = [agy.AntigravityError('x')] * agy.CHUNK_ATTEMPTS + [
        _answer('00:10', '00:12', 'a'), _answer('00:10', '00:12', 'b'), _answer('00:40', '00:42', 'c')]

    segments, _language = agy.transcribe(b'', 'ffmpeg', 'm')

    assert [s['text'] for s in segments] == ['a', 'b', 'c']
    # the second half starts at the pause at 80 s, or in the middle when there is none
    assert 10 <= segments[0]['start'] < segments[1]['start'] < 102 < segments[2]['start']


def test_transcribe_never_returns_a_partial_result(chunked):
    chunked.answers = [_answer('00:01', '00:02')] + [_answer('09:00', '09:02')] * 50

    with pytest.raises(agy.AntigravityError, match='outside the audio'):
        agy.transcribe(b'', 'ffmpeg', 'm')
    assert chunked.calls < 15


def test_transcribe_does_not_retry_when_out_of_quota(chunked):
    chunked.answers = [agy.AntigravityUnavailable('quota')]

    with pytest.raises(agy.AntigravityUnavailable):
        agy.transcribe(b'', 'ffmpeg', 'm')
    assert chunked.calls == 1


@pytest.fixture
def engine(monkeypatch):
    import subliminal_patch.providers.whisperai as whisperai

    provider = SimpleNamespace(initialize=lambda: None, terminate=lambda: None,
                               encode_audio_stream=lambda *_a, **_kw: b'audio')
    monkeypatch.setattr(whisperai, 'WhisperAIProvider', lambda **_kw: provider)
    monkeypatch.setattr(pipeline.antigravity_cli, 'find_binary', lambda: '/usr/local/bin/agy')
    monkeypatch.setitem(settings.whisperai, 'engines', ['antigravity', 'local'])
    monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
    state = SimpleNamespace(local=0, result=([{'start': 1, 'end': 2, 'text': 'agy'}], 'zh'))

    def transcribe(*_args, **_kwargs):
        if isinstance(state.result, BaseException):
            raise state.result
        return state.result

    def post(*_args, **_kwargs):
        state.local += 1
        return SimpleNamespace(raise_for_status=lambda: None, json=lambda: {
            'language': 'zh', 'segments': [{'start': 1, 'end': 2, 'text': 'whisper'}]})

    monkeypatch.setattr(pipeline.antigravity_transcriber, 'transcribe', transcribe)
    monkeypatch.setattr(pipeline.requests, 'post', post)
    return state


def test_pipeline_uses_antigravity_when_selected(engine):
    text, code = pipeline._transcribe_with_whisper_service('/x/V.mkv')

    assert 'agy' in text and code == 'zh' and engine.local == 0


def test_pipeline_uses_local_whisper_when_that_is_selected(engine, monkeypatch):
    monkeypatch.setitem(settings.whisperai, 'engines', ['local'])

    assert 'whisper' in pipeline._transcribe_with_whisper_service('/x/V.mkv')[0]


def test_pipeline_falls_back_to_local_whisper_only_with_an_endpoint(engine, monkeypatch):
    engine.result = cli.AntigravityUnavailable('quota')
    assert 'whisper' in pipeline._transcribe_with_whisper_service('/x/V.mkv')[0]

    monkeypatch.setitem(settings.whisperai, 'endpoint', '')
    assert pipeline._transcribe_with_whisper_service('/x/V.mkv') == (None, None)
    assert engine.local == 1


def test_pipeline_cancel_does_not_fall_back(engine):
    engine.result = JobCanceled()

    with pytest.raises(JobCanceled):
        pipeline._transcribe_with_whisper_service('/x/V.mkv')
    assert engine.local == 0


@pytest.mark.parametrize('binary, expected', [('/usr/local/bin/agy', True), (None, False)])
def test_lane_needs_the_cli_when_there_is_no_endpoint(engine, monkeypatch, binary, expected):
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', True)
    monkeypatch.setitem(settings.flow, 'audio_enabled', True)
    monkeypatch.setitem(settings.whisperai, 'endpoint', '')
    monkeypatch.setattr(pipeline.antigravity_cli, 'find_binary', lambda: binary)

    assert pipeline._whisper_lane_available() is expected


@pytest.mark.parametrize('selected, key, binary, label', [
    ('antigravity', '', '/usr/local/bin/agy', 'Antigravity'), ('groq', 'k', None, 'Groq'),
    ('local', '', None, 'Whisper'), ('antigravity', '', None, 'Whisper'), ('groq', '', None, 'Whisper')])
def test_job_label_names_the_engine_that_will_run(engine, monkeypatch, selected, key, binary, label):
    monkeypatch.setitem(settings.whisperai, 'engines', list(dict.fromkeys([selected, 'local'])))
    monkeypatch.setitem(settings.whisperai, 'groq_api_key', key)
    monkeypatch.setattr(pipeline.antigravity_cli, 'find_binary', lambda: binary)

    assert pipeline._audio_engine_label() == label


def test_progress_says_whisper_after_a_fallback(engine, monkeypatch):
    messages = []
    monkeypatch.setattr(pipeline, '_report_whisper_progress', lambda _id, _value, message: messages.append(message))
    engine.result = cli.AntigravityUnavailable('quota')

    pipeline._transcribe_with_whisper_service('/x/V.mkv')

    assert any(m.startswith('Transcribing with Whisper') for m in messages)
    assert messages[-1] == 'Saving the subtitle'


@pytest.fixture
def translation(tmp_path, monkeypatch):
    source = tmp_path / 'in.srt'
    source.write_text('1\n00:00:01,000 --> 00:00:02,000\none\n\n2\n00:00:03,000 --> 00:00:04,000\ntwo\n\n'
                      '3\n00:00:05,000 --> 00:00:06,000\nthree\n')
    monkeypatch.setitem(settings.translator, 'antigravity_batch_size', 2)
    monkeypatch.setitem(settings.translator, 'translator_info', False)
    monkeypatch.setattr(translator, 'get_description', lambda *_a: 'A show')
    monkeypatch.setattr(translator, 'create_process_result', lambda *_a, **_kw: None)
    monkeypatch.setattr(translator, 'history_log', lambda **_kw: None)
    monkeypatch.setattr(translator, 'language_from_alpha3', lambda _code: 'Spanish')
    monkeypatch.setattr(translator.jobs_queue, 'update_job_progress', lambda **_kw: True)
    monkeypatch.setattr(translator.jobs_queue, 'raise_if_cancel_requested', lambda _id: None)
    state = SimpleNamespace(prompts=[], sizes=[], broken_sizes=(), dest=tmp_path / 'out.srt')

    def run_prompt(prompt, *_args):
        state.prompts.append(prompt)
        cues = json.loads(prompt.rsplit('Subtitles:\n', 1)[1])
        state.sizes.append(len(cues))
        kept = cues[1:] if len(cues) in state.broken_sizes else cues
        return {'subtitles': [{'id': c['id'], 'text': c['text'].upper()} for c in kept]}

    monkeypatch.setattr(translator, 'run_prompt', run_prompt)
    state.service = TranslatorFactory.create_translator(
        'antigravity', source_srt_file=str(source), dest_srt_file=str(state.dest), to_lang='spa',
        media_type='episode', sonarr_series_id=1, sonarr_episode_id=2, radarr_id=None, forced=False, hi=False,
        video_path='/x/V.mkv', from_lang='en', orig_to_lang='es')
    return state


def test_translator_keeps_times_and_sends_previous_lines_as_context(translation):
    assert translation.service.translate() == str(translation.dest)

    subs = pysubs2.load(str(translation.dest))
    assert [(s.start, s.text) for s in subs] == [(1000, 'ONE'), (3000, 'TWO'), (5000, 'THREE')]
    assert translation.sizes == [2, 1]
    assert '["ONE", "TWO"]' in translation.prompts[1]


def test_translator_splits_a_batch_that_keeps_coming_back_incomplete(translation):
    translation.broken_sizes = (2,)

    translation.service.translate()

    assert translation.sizes == [2, 2, 1, 1, 1]
    assert [s.text for s in pysubs2.load(str(translation.dest))] == ['ONE', 'TWO', 'THREE']


def test_translator_failure_raises_and_writes_nothing(translation, monkeypatch):
    def unavailable(*_args):
        raise cli.AntigravityUnavailable('quota')
    monkeypatch.setattr(translator, 'run_prompt', unavailable)

    with pytest.raises(RuntimeError, match='quota'):
        translation.service.translate()
    assert not translation.dest.exists()


def test_config_defaults():
    assert settings.whisperai.antigravity_model == 'gemini-helium-medium'
    assert settings.translator.antigravity_model == 'gemini-helium-medium'
    assert settings.translator.antigravity_batch_size == 150
