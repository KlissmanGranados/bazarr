# coding=utf-8
"""Transcribe audio with Groq's hosted Whisper (OpenAI-compatible audio transcriptions endpoint)."""

import logging
import subprocess
from typing import Optional

import requests

logger = logging.getLogger(__name__)

GROQ_TRANSCRIPTIONS_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
# Groq's free tier rejects uploads over 25 MB.
GROQ_MAX_UPLOAD_BYTES = 25 * 1024 * 1024
OPUS_BITRATE = '32k'


class GroqError(Exception):
    """Any failure talking to Groq; the pipeline falls back to the local Whisper service."""


class GroqAudioTooLarge(GroqError):
    """The compressed audio is over Groq's upload limit."""


def compress_audio_to_opus(pcm_bytes: bytes, ffmpeg_path: str) -> bytes:
    """Compress 16 kHz mono s16le PCM to OGG/Opus mono at ~32 kbps and refuse anything over the Groq limit."""
    if not ffmpeg_path:
        raise GroqError('ffmpeg is not available to compress the audio')
    cmd = [ffmpeg_path, '-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', '16000', '-ac', '1',
           '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', OPUS_BITRATE, '-application', 'voip', '-f', 'ogg', 'pipe:1']
    try:
        proc = subprocess.run(cmd, input=pcm_bytes, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    except OSError as exc:
        raise GroqError(f'could not run ffmpeg: {exc}') from exc
    if proc.returncode != 0 or not proc.stdout:
        raise GroqError('ffmpeg failed to compress the audio to Opus')
    if len(proc.stdout) > GROQ_MAX_UPLOAD_BYTES:
        raise GroqAudioTooLarge(
            f'compressed audio is {len(proc.stdout) / 1024 / 1024:.1f} MB, over the {GROQ_MAX_UPLOAD_BYTES // 1024 // 1024} MB limit')
    return proc.stdout


def transcribe(pcm_bytes: bytes, ffmpeg_path: str, api_key: str, model: str, language: Optional[str] = None,
               timeout: int = 3600) -> tuple[list[dict], Optional[str]]:
    """Return (segments, language) for the PCM audio; ``language`` is what Groq reports (code or name) or None."""
    if not api_key:
        raise GroqError('no Groq API key configured')
    audio = compress_audio_to_opus(pcm_bytes, ffmpeg_path)
    data = {'model': model, 'response_format': 'verbose_json', 'temperature': '0'}
    if language:
        data['language'] = language
    # The key only travels in the Authorization header; neither headers nor bodies are ever logged.
    resp = requests.post(
        GROQ_TRANSCRIPTIONS_URL,
        headers={'Authorization': f'Bearer {api_key}'},
        files={'file': ('audio.ogg', audio, 'audio/ogg')},
        data=data,
        timeout=timeout,
    )
    if not 200 <= resp.status_code < 300:
        raise GroqError(f'Groq answered HTTP {resp.status_code}')
    try:
        payload = resp.json()
    except ValueError as exc:
        raise GroqError('Groq answered with invalid JSON') from exc
    return list(payload.get('segments') or []), payload.get('language') or None


def _timestamp(seconds) -> str:
    millis = max(0, int(round(float(seconds or 0) * 1000)))
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    secs, millis = divmod(millis, 1000)
    return f'{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}'


def segments_to_srt(segments) -> str:
    """Build SRT text from Whisper segments (dicts with start, end and text); empty segments are skipped."""
    blocks = []
    for segment in segments or []:
        text = str(segment.get('text') or '').strip()
        if not text:
            continue
        blocks.append(f'{len(blocks) + 1}\n{_timestamp(segment.get("start"))} --> {_timestamp(segment.get("end"))}'
                      f'\n{text}\n')
    return '\n'.join(blocks)
