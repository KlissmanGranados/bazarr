# coding=utf-8
"""Which providers, translators and audio engines cannot be used right now. Kept in memory."""

import logging
import re
import threading
from datetime import datetime, timezone
from urllib.parse import urlsplit

import requests

from .publisher import publish

_lock = threading.Lock()
_unavailable = {}
_announced = set()  # reported and not proven to work since


def _hide_url(match) -> str:
    try:
        parts = urlsplit(match.group(0))
        if parts.scheme.lower() in ('http', 'https') and parts.hostname:
            port = f':{parts.port}' if parts.port else ''
            return f'{parts.scheme}://{parts.hostname}{port}'
    except ValueError:
        pass
    return '[hidden url]'


def scrub(text) -> str:
    """Remove from a failure text whatever may carry credentials: URLs beyond their host, and keys or tokens."""
    # the whole value of a header that authorizes: its scheme and everything after it
    text = re.sub(r'((?:authorization|cookie|x-[\w-]*(?:key|token|auth)[\w-]*)["\']?\s*[:=]\s*)'
                  r'("[^"\r\n]*"|\'[^\'\r\n]*\'|[^\r\n]+)', r'\1[hidden]', str(text), flags=re.IGNORECASE)
    text = re.sub(r'[A-Za-z][A-Za-z0-9+.-]*://[^\s\'"<>)\]]+', _hide_url, text)
    text = re.sub(r'\burl: \S+', 'url: [hidden]', text, flags=re.IGNORECASE)
    return re.sub(r'((?:api[_-]?key|token|password|passkey|secret|authorization|key)["\']?\s*[=:]\s*["\']?'
                  r'(?:Bearer\s+)?|Bearer\s+)[^\s&,\'"}]+', r'\1[hidden]', text, flags=re.IGNORECASE)


def is_unreachable(error: BaseException) -> bool:
    """Whether the failure means the service cannot be used, rather than that one request went wrong."""
    seen = set()
    while error is not None and id(error) not in seen:
        seen.add(id(error))
        if isinstance(error, (requests.ConnectionError, requests.Timeout, ConnectionError, TimeoutError)):
            return True
        if type(error).__name__ in ('AntigravityUnavailable', 'TooManyRequests', 'RequestError'):
            return True
        status = getattr(getattr(error, 'response', None), 'status_code', None)
        if status in (401, 403, 429) or (isinstance(status, int) and status >= 500):
            return True
        if re.search(r'\bHTTP (401|403|429|5\d\d)\b', str(error)):
            return True
        error = error.__cause__ or error.__context__
    return False


def mark_unavailable(kind: str, service: str, reason) -> None:
    """``kind`` is 'provider', 'translator' or 'audio'. Publishes an event unless it was already reported."""
    try:
        reason = scrub(reason)
        with _lock:
            _unavailable.setdefault((kind, service), {'kind': kind, 'service': service,
                                                      'since': datetime.now(timezone.utc)})['reason'] = reason
            if (kind, service) in _announced:
                return
            _announced.add((kind, service))
        publish('service.unavailable', service=service, message=f'{service} is unavailable: {reason}.',
                extra={'kind': kind, 'reason': reason})
    except Exception as error:
        logging.error(f'BAZARR unable to record that {service} is unavailable: {type(error).__name__}')


def mark_expired(kind: str, service: str) -> None:
    """The waiting time is over: it is tried again, but a new failure is not news until it has worked."""
    with _lock:
        _unavailable.pop((kind, service), None)


def mark_available(kind: str, service: str) -> None:
    """The service worked (or the user reset it): its next failure is reported again."""
    with _lock:
        _unavailable.pop((kind, service), None)
        _announced.discard((kind, service))


def in_outage(kind: str) -> list[str]:
    """Services reported as unavailable that have not answered since, including those whose wait is over."""
    with _lock:
        return [service for service_kind, service in _announced if service_kind == kind]


def unavailable(kind: str | None = None) -> list[dict]:
    with _lock:
        return [dict(state) for state in _unavailable.values() if kind is None or state['kind'] == kind]


def reset() -> None:
    with _lock:
        _unavailable.clear()
        _announced.clear()
