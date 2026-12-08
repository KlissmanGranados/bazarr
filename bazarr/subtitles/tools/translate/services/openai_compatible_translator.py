# coding=utf-8

import json
import logging
import os
import re
import time

import pysubs2
import requests

from app.config import settings
from app.jobs_queue import jobs_queue
from languages.get_languages import language_from_alpha2, language_from_alpha3
from radarr.history import history_log_movie
from sonarr.history import history_log

from ..core.translator_utils import (
    add_translator_info,
    create_process_result,
    format_source_language_name,
    get_description,
)

logger = logging.getLogger(__name__)

DEFAULT_OPENAI_BATCH_SIZE = 100
DEFAULT_OPENAI_TIMEOUT_SECONDS = 180
MAX_OPENAI_RETRIES = 3

_THINK_BLOCK_RE = re.compile(r'<think>.*?</think>', re.DOTALL | re.IGNORECASE)
_CODE_FENCE_RE = re.compile(r'```(?:json)?\s*(.*?)\s*```', re.DOTALL | re.IGNORECASE)
_WRAPPED_LIST_KEYS = ('translations', 'subtitles', 'lines', 'items')
_TEXT_FIELD_KEYS = ('text', 'content', 'line', 'translation')


class _BatchParseError(ValueError):
    """Raised when a model response cannot be parsed into all expected subtitle indices."""


def resolve_chat_completions_url(base_url):
    """Normalize an OpenAI-compatible base URL into a `/chat/completions` endpoint."""
    cleaned = str(base_url or '').strip().rstrip('/')
    if not cleaned:
        return ''
    if cleaned.lower().endswith('/chat/completions'):
        return cleaned
    return f'{cleaned}/chat/completions'


def _scrub_secret(value, api_key):
    """Ensure API keys never leak into exception messages or logs."""
    text = str(value or '')
    if api_key:
        text = text.replace(f'Bearer {api_key}', 'Bearer ***').replace(api_key, '***')
    return text


def _extract_error_detail(response, api_key=''):
    """Extract a concise, secret-safe error message from an OpenAI-compatible HTTP response."""
    detail = ''
    try:
        payload = response.json()
        if isinstance(payload, dict):
            error_obj = payload.get('error')
            if isinstance(error_obj, dict):
                detail = str(error_obj.get('message') or error_obj)
            elif error_obj:
                detail = str(error_obj)
            elif payload.get('message'):
                detail = str(payload.get('message'))
    except Exception:
        detail = ''

    if not detail:
        detail = str(getattr(response, 'text', '') or '').strip()[:300]

    return _scrub_secret(detail or f'HTTP {response.status_code}', api_key)


def _extract_message_content(payload):
    """Extract assistant text content from an OpenAI chat completion response JSON."""
    if not isinstance(payload, dict):
        raise RuntimeError('OpenAI-compatible API returned non-object JSON payload.')

    choices = payload.get('choices')
    if not isinstance(choices, list) or not choices:
        raise RuntimeError('OpenAI-compatible API returned no choices.')

    message = choices[0].get('message') if isinstance(choices[0], dict) else None
    content = message.get('content') if isinstance(message, dict) else None

    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, dict) and part.get('text') is not None:
                parts.append(str(part.get('text')))
            elif isinstance(part, str):
                parts.append(part)
        content = ''.join(parts)

    if not isinstance(content, str) or not content.strip():
        raise RuntimeError('OpenAI-compatible API returned empty message content.')
    return content


def _decode_json_candidate(text):
    """Parse raw model output as JSON, stripping thinking tags and markdown fences."""
    cleaned = _THINK_BLOCK_RE.sub('', str(text or '')).strip()
    fence_match = _CODE_FENCE_RE.search(cleaned)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        for open_ch, close_ch in (('[', ']'), ('{', '}')):
            start = cleaned.find(open_ch)
            end = cleaned.rfind(close_ch)
            if start != -1 and end > start:
                try:
                    return json.loads(cleaned[start:end + 1])
                except json.JSONDecodeError:
                    continue
        raise _BatchParseError('Could not decode JSON array from OpenAI-compatible response.')


def _parse_translated_batch(raw_content, expected_indices):
    """Parse translated JSON items and ensure all expected subtitle indices are present."""
    parsed = _decode_json_candidate(raw_content)

    if isinstance(parsed, dict):
        items = None
        for key in _WRAPPED_LIST_KEYS:
            candidate = parsed.get(key)
            if isinstance(candidate, list):
                items = candidate
                break
        if items is None:
            raise _BatchParseError('JSON object response did not contain a translation list.')
    elif isinstance(parsed, list):
        items = parsed
    else:
        raise _BatchParseError('Expected a JSON list of translated subtitle items.')

    translated = {}
    for entry in items:
        if not isinstance(entry, dict) or 'index' not in entry:
            raise _BatchParseError('Malformed subtitle item missing "index".')
        try:
            idx = int(entry['index'])
        except (TypeError, ValueError, OverflowError) as exc:
            raise _BatchParseError('Subtitle item "index" is not an integer.') from exc

        text_val = None
        for key in _TEXT_FIELD_KEYS:
            if key in entry and entry[key] is not None:
                text_val = str(entry[key])
                break
        if text_val is None:
            raise _BatchParseError(f'Subtitle item {idx} is missing translated text.')

        translated[idx] = text_val

    missing = [idx for idx in expected_indices if idx not in translated]
    if missing:
        raise _BatchParseError(f'Missing expected indices in translated batch: {missing}')

    return {idx: translated[idx] for idx in expected_indices}


def _parse_retry_after(response, attempt):
    """Determine wait duration in seconds for HTTP 429 responses."""
    headers = getattr(response, 'headers', None) or {}
    raw_retry_after = None
    for header_key, header_val in headers.items():
        if str(header_key).lower() == 'retry-after':
            raw_retry_after = header_val
            break

    if raw_retry_after is not None:
        try:
            parsed = float(str(raw_retry_after).strip())
            clamped = max(1.0, min(60.0, parsed))
            return int(clamped) if clamped.is_integer() else clamped
        except (TypeError, ValueError):
            pass

    return 2 ** attempt


class OpenAICompatibleTranslatorService:
    """Subtitle translation service targeting OpenAI-compatible chat completion APIs."""

    def __init__(self, source_srt_file, dest_srt_file, lang_obj, to_lang, from_lang, media_type,
                 video_path, orig_to_lang, forced, hi, sonarr_series_id, sonarr_episode_id,
                 radarr_id, **kwargs):
        self.source_srt_file = source_srt_file
        self.dest_srt_file = dest_srt_file
        self.lang_obj = lang_obj
        self.to_lang = to_lang
        self.from_lang = from_lang
        self.media_type = media_type
        self.video_path = video_path
        self.orig_to_lang = orig_to_lang
        self.forced = forced
        self.hi = hi
        self.sonarr_series_id = sonarr_series_id
        self.sonarr_episode_id = sonarr_episode_id
        self.radarr_id = radarr_id
        self.job_id = None

    @staticmethod
    def _load_config():
        base_url = str(settings.translator.get('openai_base_url', '') or '').strip()
        api_key = str(settings.translator.get('openai_api_key', '') or '').strip()
        model = str(settings.translator.get('openai_model', '') or '').strip()

        endpoint_url = resolve_chat_completions_url(base_url)
        if not endpoint_url or not endpoint_url.lower().startswith(('http://', 'https://')):
            raise RuntimeError('OpenAI-compatible translator requires a valid openai_base_url.')
        if not api_key:
            raise RuntimeError('OpenAI-compatible translator requires a configured openai_api_key.')
        if not model:
            raise RuntimeError('OpenAI-compatible translator requires a configured openai_model.')

        try:
            raw_batch_size = int(settings.translator.get('openai_batch_size', DEFAULT_OPENAI_BATCH_SIZE))
        except (TypeError, ValueError):
            raw_batch_size = DEFAULT_OPENAI_BATCH_SIZE

        return endpoint_url, api_key, model, max(1, raw_batch_size)

    def _build_system_prompt(self, target_language, description):
        raw_from = str(self.from_lang or '').strip().lower()
        if not raw_from or raw_from == 'auto':
            source_instruction = 'Auto-detect the source language of the subtitle lines and translate them'
        else:
            source_name = language_from_alpha2(raw_from) or format_source_language_name(self.from_lang)
            source_instruction = f'Translate the subtitle lines from {source_name}'

        lines = [
            f'You are an expert subtitle translator. {source_instruction} into {target_language}.',
            'Return ONLY a valid JSON array matching every input item: [{"index": 0, "text": "..."}].',
            'Keep every index identical to the input, never omit or merge items, and preserve inline formatting tags '
            '(such as ASS {\\i1} tags and \\N line breaks).',
            'Do not include markdown code fences, explanations, or commentary outside the JSON array.',
        ]
        if description:
            lines.append(f'Media context: {description}')
        return '\n'.join(lines)

    def _request_chat_completion(self, endpoint_url, api_key, model, system_prompt, batch_items):
        headers = {
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
        }
        payload = {
            'model': model,
            'messages': [
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': json.dumps(batch_items, ensure_ascii=False)},
            ],
            'temperature': 0.2,
        }

        last_error = None
        for attempt in range(MAX_OPENAI_RETRIES + 1):
            try:
                response = requests.post(
                    endpoint_url,
                    json=payload,
                    headers=headers,
                    timeout=DEFAULT_OPENAI_TIMEOUT_SECONDS,
                )
            except requests.exceptions.RequestException as exc:
                last_error = _scrub_secret(exc, api_key)
                if attempt < MAX_OPENAI_RETRIES:
                    delay = 2 ** attempt
                    logger.warning(
                        'BAZARR OpenAI-compatible request error (attempt %d/%d): %s; retrying in %ss',
                        attempt + 1,
                        MAX_OPENAI_RETRIES + 1,
                        last_error,
                        delay,
                    )
                    time.sleep(delay)
                    continue
                raise RuntimeError(f'OpenAI-compatible API request failed: {last_error}') from exc

            status_code = getattr(response, 'status_code', 0)
            if status_code == 200:
                try:
                    data = response.json()
                except Exception as exc:
                    raise RuntimeError('OpenAI-compatible API returned invalid JSON response.') from exc
                return _extract_message_content(data)

            detail = _extract_error_detail(response, api_key=api_key)
            if status_code == 429:
                last_error = f'HTTP 429: {detail}'
                if attempt < MAX_OPENAI_RETRIES:
                    delay = _parse_retry_after(response, attempt)
                    logger.warning(
                        'BAZARR OpenAI-compatible rate limit (attempt %d/%d); retrying in %ss',
                        attempt + 1,
                        MAX_OPENAI_RETRIES + 1,
                        delay,
                    )
                    time.sleep(delay)
                    continue
                raise RuntimeError(f'OpenAI-compatible API rate limit exceeded: {detail}')

            if status_code >= 500:
                last_error = f'HTTP {status_code}: {detail}'
                if attempt < MAX_OPENAI_RETRIES:
                    delay = 2 ** attempt
                    logger.warning(
                        'BAZARR OpenAI-compatible server error HTTP %s (attempt %d/%d); retrying in %ss',
                        status_code,
                        attempt + 1,
                        MAX_OPENAI_RETRIES + 1,
                        delay,
                    )
                    time.sleep(delay)
                    continue
                raise RuntimeError(f'OpenAI-compatible API server error ({status_code}): {detail}')

            # Fail fast on non-retryable 4xx responses (400, 401, 403, 404, etc.) without sleeps.
            raise RuntimeError(f'OpenAI-compatible API error ({status_code}): {detail}')

        raise RuntimeError(f'OpenAI-compatible API request failed: {last_error}')

    def _translate_batch(self, endpoint_url, api_key, model, system_prompt, batch_items):
        expected_indices = [item['index'] for item in batch_items]
        raw_content = self._request_chat_completion(
            endpoint_url=endpoint_url,
            api_key=api_key,
            model=model,
            system_prompt=system_prompt,
            batch_items=batch_items,
        )

        try:
            return _parse_translated_batch(raw_content, expected_indices)
        except _BatchParseError as exc:
            if len(batch_items) > 1:
                mid = len(batch_items) // 2
                logger.warning(
                    'BAZARR OpenAI-compatible batch parse failed for %d lines (%s); bisecting into %d + %d',
                    len(batch_items),
                    exc,
                    mid,
                    len(batch_items) - mid,
                )
                merged = self._translate_batch(
                    endpoint_url, api_key, model, system_prompt, batch_items[:mid]
                )
                merged.update(
                    self._translate_batch(
                        endpoint_url, api_key, model, system_prompt, batch_items[mid:]
                    )
                )
                return merged
            raise RuntimeError(f'OpenAI-compatible batch translation returned invalid JSON: {exc}') from exc

    def translate(self, job_id):
        self.job_id = job_id
        endpoint_url, api_key, model, batch_size = self._load_config()

        target_language = language_from_alpha3(self.to_lang) or str(self.to_lang or '').strip()
        if not target_language:
            raise RuntimeError('OpenAI-compatible translator requires a target language.')

        subs = pysubs2.load(self.source_srt_file, encoding='utf-8')

        translatable_items = [
            {'index': idx, 'text': event.text}
            for idx, event in enumerate(subs)
            if not event.is_comment and not event.is_drawing and (event.plaintext or '').strip()
        ]
        total = len(translatable_items)

        description = get_description(self.media_type, self.radarr_id, self.sonarr_series_id)
        system_prompt = self._build_system_prompt(target_language, description)

        logger.info(
            'BAZARR sending subtitle file %s to OpenAI-compatible endpoint %s (model=%s, lines=%d)',
            self.source_srt_file,
            endpoint_url,
            model,
            total,
        )

        jobs_queue.update_job_progress(
            job_id=job_id,
            progress_value=0,
            progress_max=max(1, total),
            progress_message=self.source_srt_file,
        )

        translated_map = {}
        try:
            for offset in range(0, total, batch_size):
                chunk = translatable_items[offset:offset + batch_size]
                chunk_result = self._translate_batch(
                    endpoint_url=endpoint_url,
                    api_key=api_key,
                    model=model,
                    system_prompt=system_prompt,
                    batch_items=chunk,
                )
                translated_map.update(chunk_result)
                jobs_queue.update_job_progress(
                    job_id=job_id,
                    progress_value=min(offset + len(chunk), total),
                    progress_max=max(1, total),
                    progress_message=self.source_srt_file,
                )

            for idx, translated_text in translated_map.items():
                subs[idx].text = translated_text

            subs.save(self.dest_srt_file, encoding='utf-8')
            if settings.translator.get('translator_info', False):
                add_translator_info(self.dest_srt_file, f'# Subtitles translated with {model} # ')
        except Exception as exc:
            safe_error = _scrub_secret(exc, api_key)
            logger.error('BAZARR encountered an error translating with OpenAI-compatible API: %s', safe_error)
            jobs_queue.update_job_progress(
                job_id=job_id,
                progress_value=max(1, total),
                progress_max=max(1, total),
                progress_message=f'OpenAI-compatible translation failed: {safe_error}',
            )
            raise

        message = f'{format_source_language_name(self.from_lang)} subtitles translated to {target_language}.'
        result = create_process_result(
            message,
            self.video_path,
            self.orig_to_lang,
            self.forced,
            self.hi,
            self.dest_srt_file,
            self.media_type,
            provider='openai_compatible',
        )

        if self.media_type == 'episode':
            history_log(
                action=6,
                sonarr_series_id=self.sonarr_series_id,
                sonarr_episode_id=self.sonarr_episode_id,
                result=result,
            )
        else:
            history_log_movie(action=6, radarr_id=self.radarr_id, result=result)

        jobs_queue.update_job_progress(
            job_id=job_id,
            progress_value=max(1, total),
            progress_max=max(1, total),
            progress_message=self.source_srt_file,
        )
        return self.dest_srt_file
