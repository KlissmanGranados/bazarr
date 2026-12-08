# coding=utf-8

import json
import logging
import os
import sys
from types import SimpleNamespace

import pysubs2
import pytest
import requests

from app import config
from app.config import settings
from subtitles.tools.translate import main as translate_main
from subtitles.tools.translate.core import translator_utils
from subtitles.tools.translate.services import (
    google_translator,
    lingarr_translator,
    openai_compatible_translator,
)
from subtitles.tools.translate.services.openai_compatible_translator import (
    OpenAICompatibleTranslatorService,
    resolve_chat_completions_url,
)
from subtitles.tools.translate.services.translator_factory import TranslatorFactory


def _make_response(status_code=200, json_data=None, text='', headers=None):
    def _json():
        if isinstance(json_data, Exception):
            raise json_data
        if json_data is None:
            raise ValueError('No JSON body')
        return json_data

    return SimpleNamespace(
        status_code=status_code,
        text=text or (json.dumps(json_data) if isinstance(json_data, dict) else ''),
        headers=headers or {},
        json=_json,
    )


def _service_kwargs(source_file, dest_file, video_path, from_lang='auto', to_lang='spa', orig_to_lang='es'):
    return {
        'source_srt_file': str(source_file),
        'dest_srt_file': str(dest_file),
        'lang_obj': None,
        'to_lang': to_lang,
        'from_lang': from_lang,
        'media_type': 'episode',
        'video_path': str(video_path),
        'orig_to_lang': orig_to_lang,
        'forced': False,
        'hi': False,
        'sonarr_series_id': 10,
        'sonarr_episode_id': 20,
        'radarr_id': None,
    }


def test_openai_config_defaults_and_factory_registration(tmp_path):
    assert settings.translator.openai_base_url == ''
    assert settings.translator.openai_api_key == ''
    assert settings.translator.openai_model == 'deepseek-chat'
    assert settings.translator.openai_batch_size == 100

    assert 'openai_compatible' in TranslatorFactory.SUPPORTED_TRANSLATORS
    assert TranslatorFactory.normalize_translator_type('openai') == 'openai_compatible'
    assert TranslatorFactory.normalize_translator_type('deepseek') == 'openai_compatible'
    assert TranslatorFactory.normalize_translator_type('opencode') == 'openai_compatible'

    service = TranslatorFactory.create_translator(
        'openai_compatible',
        **_service_kwargs(tmp_path / 'src.ass', tmp_path / 'dst.ass', tmp_path / 'ep.mkv'),
    )
    assert isinstance(service, OpenAICompatibleTranslatorService)
    assert translator_utils.format_provider_display_name('openai_compatible') == 'OpenAI Compatible'
    assert translator_utils.get_translation_extension('/m/Ep.fr.ass', True, 'openai_compatible') == '.ass'


def test_resolve_chat_completions_url_normalizes_variants():
    assert (
        resolve_chat_completions_url('https://opencode.ai/inference/openai/v1')
        == 'https://opencode.ai/inference/openai/v1/chat/completions'
    )
    assert (
        resolve_chat_completions_url('https://opencode.ai/zen/v1/')
        == 'https://opencode.ai/zen/v1/chat/completions'
    )
    assert (
        resolve_chat_completions_url('https://api.deepseek.com/v1')
        == 'https://api.deepseek.com/v1/chat/completions'
    )
    assert (
        resolve_chat_completions_url('https://api.deepseek.com/v1/chat/completions')
        == 'https://api.deepseek.com/v1/chat/completions'
    )


def test_missing_required_config_fails_fast_without_http_call(monkeypatch, tmp_path):
    post_calls = []
    monkeypatch.setattr(openai_compatible_translator.requests, 'post', lambda *a, **kw: post_calls.append(a))

    source = tmp_path / 'ep.fr.srt'
    source.write_text('1\n00:00:01,000 --> 00:00:02,000\nBonjour\n', encoding='utf-8')
    dest = tmp_path / 'ep.es.srt'
    video = tmp_path / 'ep.mkv'
    video.write_bytes(b'v')

    configs = [
        ('', 'secret-key', 'deepseek-chat'),
        ('https://opencode.ai/inference/openai/v1', '', 'deepseek-chat'),
        ('https://opencode.ai/inference/openai/v1', 'secret-key', ''),
    ]
    for base_url, api_key, model in configs:
        monkeypatch.setitem(settings.translator, 'openai_base_url', base_url)
        monkeypatch.setitem(settings.translator, 'openai_api_key', api_key)
        monkeypatch.setitem(settings.translator, 'openai_model', model)

        svc = OpenAICompatibleTranslatorService(**_service_kwargs(source, dest, video))
        with pytest.raises(RuntimeError):
            svc.translate(job_id=1)

    assert post_calls == []
    assert not dest.exists()


def test_translate_auto_and_explicit_prompts_ass_preservation_and_history_attribution(monkeypatch, tmp_path):
    video = tmp_path / 'Nia.Liston.S01E10.mkv'
    video.write_bytes(b'video')

    source_ass = tmp_path / 'Nia.Liston.S01E10.fr.ass'
    subs_in = pysubs2.SSAFile()
    subs_in.styles['CustomSign'] = pysubs2.SSAStyle(fontname='Arial', fontsize=28)
    subs_in.append(pysubs2.SSAEvent(start=1000, end=2000, style='CustomSign', text='Bonjour tout le monde'))
    subs_in.append(pysubs2.SSAEvent(start=2500, end=3000, style='CustomSign', text='   '))
    subs_in.append(pysubs2.SSAEvent(start=3500, end=4500, style='CustomSign', text='Au revoir'))
    subs_in.save(str(source_ass), encoding='utf-8')

    dest_ass = tmp_path / 'Nia.Liston.S01E10.es.ass'

    monkeypatch.setitem(settings.translator, 'openai_base_url', 'https://opencode.ai/inference/openai/v1/')
    monkeypatch.setitem(settings.translator, 'openai_api_key', 'zen-secret-token')
    monkeypatch.setitem(settings.translator, 'openai_model', 'deepseek-v4.1-flash-free')
    monkeypatch.setitem(settings.translator, 'openai_batch_size', 100)
    monkeypatch.setitem(settings.translator, 'translator_info', False)
    monkeypatch.setitem(settings.translator, 'default_score', 50)

    captured_requests = []
    recorded_history = []
    monkeypatch.setattr(openai_compatible_translator, 'get_description', lambda *_a: 'Fantasy light novel anime')
    monkeypatch.setattr(openai_compatible_translator, 'history_log', lambda **kw: recorded_history.append(kw))
    monkeypatch.setattr(openai_compatible_translator.jobs_queue, 'update_job_progress', lambda **kw: None)

    def _fake_post(url, json=None, headers=None, timeout=None):
        captured_requests.append({'url': url, 'json': json, 'headers': headers, 'timeout': timeout})
        if len(captured_requests) == 1:
            content = (
                '<think>detecting french to spanish</think>\n'
                '```json\n'
                '[{"index": 0, "text": "Hola a todos"}, {"index": 2, "text": "Adios"}]\n'
                '```'
            )
            return _make_response(200, {'choices': [{'message': {'content': content}}]})
        return _make_response(
            200,
            {'choices': [{'message': {'content': '[{"index": 0, "text": "Buenos dias"}]'}}]},
        )

    monkeypatch.setattr(openai_compatible_translator.requests, 'post', _fake_post)

    svc_auto = OpenAICompatibleTranslatorService(
        **_service_kwargs(source_ass, dest_ass, video, from_lang='auto', to_lang='spa', orig_to_lang='es')
    )
    out_ass = svc_auto.translate(job_id=10)
    assert out_ass == str(dest_ass)
    assert os.path.isfile(dest_ass)

    saved_ass = pysubs2.load(str(dest_ass), encoding='utf-8')
    assert 'CustomSign' in saved_ass.styles
    assert saved_ass[0].style == 'CustomSign'
    assert saved_ass[0].text == 'Hola a todos'
    assert not saved_ass[1].text.strip()
    assert saved_ass[2].text == 'Adios'

    req_auto = captured_requests[0]
    assert req_auto['url'] == 'https://opencode.ai/inference/openai/v1/chat/completions'
    assert req_auto['headers']['Authorization'] == 'Bearer zen-secret-token'
    assert req_auto['json']['model'] == 'deepseek-v4.1-flash-free'
    sys_msg_auto = req_auto['json']['messages'][0]['content']
    assert 'auto-detect' in sys_msg_auto.lower() or 'detect' in sys_msg_auto.lower()
    assert 'Spanish' in sys_msg_auto
    user_payload = json.loads(req_auto['json']['messages'][1]['content'])
    assert [item['index'] for item in user_payload] == [0, 2]

    assert len(recorded_history) == 1
    assert recorded_history[0]['result'].provider == 'openai_compatible'
    assert 'Auto-detected' in recorded_history[0]['result'].message

    source_srt = tmp_path / 'Nia.Liston.S01E10.fr.srt'
    source_srt.write_text('1\n00:00:01,000 --> 00:00:02,000\nBonjour\n', encoding='utf-8')
    dest_srt = tmp_path / 'Nia.Liston.S01E10.es.srt'
    monkeypatch.setitem(settings.translator, 'translator_info', True)

    svc_fr = OpenAICompatibleTranslatorService(
        **_service_kwargs(source_srt, dest_srt, video, from_lang='fr', to_lang='spa', orig_to_lang='es')
    )
    out_srt = svc_fr.translate(job_id=11)
    assert out_srt == str(dest_srt)
    srt_content = dest_srt.read_text(encoding='utf-8')
    assert 'Buenos dias' in srt_content
    assert '# Subtitles translated with deepseek-v4.1-flash-free #' in srt_content

    sys_msg_fr = captured_requests[1]['json']['messages'][0]['content']
    assert 'French' in sys_msg_fr
    assert 'Spanish' in sys_msg_fr


def test_batching_and_recursive_bisect_on_malformed_or_incomplete_json(monkeypatch, tmp_path):
    video = tmp_path / 'Movie.mkv'
    video.write_bytes(b'v')
    source_srt = tmp_path / 'Movie.en.srt'
    source_srt.write_text(
        '1\n00:00:01,000 --> 00:00:02,000\nLine one\n\n'
        '2\n00:00:02,000 --> 00:00:03,000\nLine two\n\n'
        '3\n00:00:03,000 --> 00:00:04,000\nLine three\n\n'
        '4\n00:00:04,000 --> 00:00:05,000\nLine four\n',
        encoding='utf-8',
    )
    dest_srt = tmp_path / 'Movie.es.srt'

    monkeypatch.setitem(settings.translator, 'openai_base_url', 'https://api.deepseek.com/v1')
    monkeypatch.setitem(settings.translator, 'openai_api_key', 'ds-key')
    monkeypatch.setitem(settings.translator, 'openai_model', 'deepseek-chat')
    monkeypatch.setitem(settings.translator, 'openai_batch_size', 4)
    monkeypatch.setitem(settings.translator, 'translator_info', False)
    monkeypatch.setitem(settings.translator, 'default_score', 50)
    monkeypatch.setattr(openai_compatible_translator, 'history_log_movie', lambda **kw: None)
    monkeypatch.setattr(openai_compatible_translator.jobs_queue, 'update_job_progress', lambda **kw: None)

    batch_sizes_requested = []

    def _fake_post(url, json=None, headers=None, timeout=None):
        items = __import__('json').loads(json['messages'][1]['content'])
        batch_sizes_requested.append([item['index'] for item in items])
        if len(items) == 4:
            # Incomplete JSON / missing index triggers bisect 4 -> 2 + 2
            return _make_response(200, {'choices': [{'message': {'content': '[{"index": 0, "text": "Uno"}]'}}]})
        translated = [
            {'index': item['index'], 'text': f"ES:{item['text']}"}
            for item in items
        ]
        return _make_response(200, {'choices': [{'message': {'content': __import__('json').dumps({'translations': translated})}}]})

    monkeypatch.setattr(openai_compatible_translator.requests, 'post', _fake_post)

    kwargs = _service_kwargs(source_srt, dest_srt, video, from_lang='en')
    kwargs['media_type'] = 'movie'
    kwargs['radarr_id'] = 55
    kwargs['sonarr_series_id'] = None
    kwargs['sonarr_episode_id'] = None

    svc = OpenAICompatibleTranslatorService(**kwargs)
    svc.translate(job_id=20)

    assert batch_sizes_requested == [[0, 1, 2, 3], [0, 1], [2, 3]]
    content = dest_srt.read_text(encoding='utf-8')
    for expected in ('ES:Line one', 'ES:Line two', 'ES:Line three', 'ES:Line four'):
        assert expected in content


def test_4xx_fails_fast_without_retry_and_429_retries_respecting_retry_after(monkeypatch, tmp_path, caplog):
    video = tmp_path / 'Show.mkv'
    video.write_bytes(b'v')
    source_srt = tmp_path / 'Show.en.srt'
    source_srt.write_text('1\n00:00:01,000 --> 00:00:02,000\nHello\n', encoding='utf-8')
    dest_srt = tmp_path / 'Show.es.srt'

    secret_key = 'sk-super-secret-api-key-999'
    monkeypatch.setitem(settings.translator, 'openai_base_url', 'https://opencode.ai/zen/v1')
    monkeypatch.setitem(settings.translator, 'openai_api_key', secret_key)
    monkeypatch.setitem(settings.translator, 'openai_model', 'deepseek-v4.1-flash-free')
    monkeypatch.setitem(settings.translator, 'openai_batch_size', 50)
    monkeypatch.setitem(settings.translator, 'translator_info', False)
    monkeypatch.setattr(openai_compatible_translator, 'history_log', lambda **kw: None)
    monkeypatch.setattr(openai_compatible_translator.jobs_queue, 'update_job_progress', lambda **kw: None)

    sleeps = []
    monkeypatch.setattr(openai_compatible_translator.time, 'sleep', lambda sec: sleeps.append(sec))

    for status in (401, 400):
        calls = []
        caplog.clear()
        caplog.set_level(logging.DEBUG)
        monkeypatch.setattr(
            openai_compatible_translator.requests,
            'post',
            lambda *a, **kw: calls.append(1) or _make_response(
                status,
                {'error': {'message': f'Denied with {secret_key}'}},
            ),
        )
        svc = OpenAICompatibleTranslatorService(**_service_kwargs(source_srt, dest_srt, video, from_lang='en'))
        with pytest.raises(RuntimeError) as exc_info:
            svc.translate(job_id=30)

        assert len(calls) == 1
        assert sleeps == []
        assert secret_key not in str(exc_info.value)
        assert not dest_srt.exists()
        for rec in caplog.records:
            assert secret_key not in rec.getMessage()

    # 429 retries honoring Retry-After and succeeds cleanly on attempt 2
    sleeps.clear()
    attempt = {'count': 0}

    def _retry_429(*a, **kw):
        attempt['count'] += 1
        if attempt['count'] == 1:
            return _make_response(429, {'error': {'message': 'Rate limit'}}, headers={'Retry-After': '2'})
        return _make_response(200, {'choices': [{'message': {'content': '[{"index": 0, "text": "Hola"}]'}}]})

    monkeypatch.setattr(openai_compatible_translator.requests, 'post', _retry_429)
    svc = OpenAICompatibleTranslatorService(**_service_kwargs(source_srt, dest_srt, video, from_lang='en'))
    svc.translate(job_id=31)
    assert attempt['count'] == 2
    assert sleeps == [2]
    assert 'Hola' in dest_srt.read_text(encoding='utf-8')

    # Persistent 500 exhausts retries and writes no partial output
    dest_srt.unlink()
    sleeps.clear()
    five_xx_calls = []
    monkeypatch.setattr(
        openai_compatible_translator.requests,
        'post',
        lambda *a, **kw: five_xx_calls.append(1) or _make_response(500, {'error': {'message': 'Upstream down'}}),
    )
    svc_fail = OpenAICompatibleTranslatorService(**_service_kwargs(source_srt, dest_srt, video, from_lang='en'))
    with pytest.raises(RuntimeError):
        svc_fail.translate(job_id=32)

    assert len(five_xx_calls) == openai_compatible_translator.MAX_OPENAI_RETRIES + 1
    assert len(sleeps) == openai_compatible_translator.MAX_OPENAI_RETRIES
    assert not dest_srt.exists()


def test_fallback_chain_lingarr_google_to_openai_compatible_with_live_jobs_queue(monkeypatch, tmp_path):
    monkeypatch.setitem(sys.modules, 'init', SimpleNamespace(startTime=0))
    from api.subtitles import subtitles as subtitles_api

    video_path = tmp_path / 'Nia.Liston.S01E10.mkv'
    video_path.write_bytes(b'video')
    source_srt = tmp_path / 'Nia.Liston.S01E10.fr.srt'
    source_srt.write_text('1\n00:00:01,000 --> 00:00:02,000\nBonjour\n', encoding='utf-8')

    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.translator, 'translator_type', 'lingarr')
    monkeypatch.setitem(settings.translator, 'fallback_translators', ['google_translate', 'openai_compatible'])
    monkeypatch.setitem(settings.translator, 'lingarr_url', 'http://lingarr:9876')
    monkeypatch.setitem(settings.translator, 'lingarr_token', '')
    monkeypatch.setitem(settings.translator, 'openai_base_url', 'https://opencode.ai/inference/openai/v1')
    monkeypatch.setitem(settings.translator, 'openai_api_key', 'zen-secret')
    monkeypatch.setitem(settings.translator, 'openai_model', 'deepseek-v4.1-flash-free')
    monkeypatch.setitem(settings.translator, 'openai_batch_size', 100)
    monkeypatch.setitem(settings.translator, 'translator_info', False)
    monkeypatch.setitem(settings.translator, 'default_score', 50)

    monkeypatch.setattr(lingarr_translator, 'get_title', lambda **_kw: 'Nia Liston - The Merciless Maiden')
    monkeypatch.setattr(
        google_translator.GoogleTranslatorService,
        '_translate_text',
        lambda self, text, job_id=None: (_ for _ in ()).throw(google_translator.RequestError('302 google sorry')),
    )

    def _dispatch_requests_post(url, *a, **kw):
        if 'lingarr' in str(url):
            return SimpleNamespace(status_code=400, text='fr not supported')
        return _make_response(
            200,
            {'choices': [{'message': {'content': '[{"index": 0, "text": "Hola"}]'}}]},
        )

    monkeypatch.setattr(openai_compatible_translator.requests, 'post', _dispatch_requests_post)

    recorded_history = []
    hook_calls = []
    postprocess_calls = []
    job_names = []
    monkeypatch.setattr(openai_compatible_translator, 'history_log', lambda **kw: recorded_history.append(kw))
    monkeypatch.setattr(translate_main, 'run_post_translation_hook', lambda **kw: hook_calls.append(kw))
    monkeypatch.setattr(subtitles_api, 'postprocess_subtitles', lambda *a: postprocess_calls.append(a))
    monkeypatch.setattr(translate_main.jobs_queue, 'update_job_name', lambda **kw: job_names.append(kw))
    monkeypatch.setattr(translate_main.jobs_queue, 'update_job_progress', lambda **kw: None)
    monkeypatch.setattr(lingarr_translator.jobs_queue, 'update_job_progress', lambda **kw: None)
    monkeypatch.setattr(google_translator.jobs_queue, 'update_job_progress', lambda **kw: None)
    monkeypatch.setattr(openai_compatible_translator.jobs_queue, 'update_job_progress', lambda **kw: None)

    metadata = SimpleNamespace(
        seriesTitle='Nia Liston - The Merciless Maiden',
        season=1,
        episode=10,
        sonarrSeriesId=10,
        path=str(video_path),
    )

    dest = translate_main.translate_subtitles_file(
        video_path=str(video_path),
        source_srt_file=str(source_srt),
        from_lang='fr',
        to_lang='es',
        forced=False,
        hi=False,
        media_type='episode',
        sonarr_series_id=10,
        sonarr_episode_id=20,
        radarr_id=None,
        metadata=metadata,
        original_format=False,
        job_id=505,
    )

    expected_dest = str(tmp_path / 'Nia.Liston.S01E10.es.srt')
    assert dest == expected_dest
    assert 'Hola' in (tmp_path / 'Nia.Liston.S01E10.es.srt').read_text(encoding='utf-8')
    assert [item['new_job_name'] for item in job_names] == [
        'Nia Liston - The Merciless Maiden 1:10 fr->es (Lingarr)',
        'Nia Liston - The Merciless Maiden 1:10 fr->es (Google Translate)',
        'Nia Liston - The Merciless Maiden 1:10 fr->es (OpenAI Compatible)',
        'Nia Liston - The Merciless Maiden 1:10 fr->es (OpenAI Compatible)',
    ]
    assert len(recorded_history) == 1
    assert recorded_history[0]['result'].provider == 'openai_compatible'
    assert len(hook_calls) == 1
    assert hook_calls[0]['translator_type'] == 'openai_compatible'
    assert len(postprocess_calls) == 1
