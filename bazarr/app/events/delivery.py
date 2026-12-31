# coding=utf-8
"""Delivery of events to destinations, in a background worker so job threads never wait."""

import logging
import queue
import threading
from urllib.parse import urlsplit

import requests

from app.database import database

from . import repository
from .adapters import ADAPTERS, DeliveryError
from .event import Event

_queue = queue.Queue()
_lock = threading.Lock()
_worker = None


def _target(kind: str, config: dict) -> str:
    """Host and port of a destination, or its service when the URL holds tokens where a host would be."""
    try:
        parts = urlsplit(config.get('url', ''))
        scheme = parts.scheme.lower()
        if kind == 'apprise' and scheme.rstrip('s') not in ('json', 'xml', 'form', 'http'):
            return f'the {scheme} service'
        port = parts.port or (443 if scheme in ('https', 'jsons', 'xmls', 'forms') else 80)
        return f'{parts.hostname}:{port}'
    except (AttributeError, ValueError):
        return 'the destination'


def _describe(error: Exception, kind: str, config: dict) -> str:
    """Say what failed without the error message, which may carry tokens, passwords or credentials in URLs."""
    target = _target(kind, config)
    if isinstance(error, DeliveryError):
        return f'{error} ({target})'
    if isinstance(error, requests.HTTPError) and error.response is not None:
        return f'{target} answered HTTP {error.response.status_code}'
    if isinstance(error, requests.ConnectTimeout):
        return f'Timed out connecting to {target}'
    if isinstance(error, (requests.Timeout, TimeoutError)):
        return f'Timed out waiting for {target}'
    if isinstance(error, (requests.ConnectionError, ConnectionError)):
        return f'Cannot connect to {target}'
    return f'{type(error).__name__} while sending to {target}'


def deliver(event: Event) -> None:
    """Send the event to every enabled and subscribed destination, synchronously. Never raises."""
    try:
        destinations = repository.list_destinations()
    except Exception as error:
        logging.error(f'BAZARR unable to read notification destinations: {type(error).__name__}')
        return

    for destination in destinations:
        try:
            adapter = ADAPTERS.get(destination['kind'])
            if (destination['enabled'] and event.name in destination['events'] and adapter
                    and adapter.accepts(event, destination['config'])):
                adapter.send(destination['config'], event)
        except Exception as error:
            logging.error(f"BAZARR notification to destination '{destination['name']}' "
                          f"({destination['kind']}, id {destination['id']}) failed: "
                          f"{_describe(error, destination['kind'], destination['config'])}")


def send_test(kind: str, config: dict, event_id: str) -> str | None:
    """Send a sample event to a configuration that may be unsaved. Return the failure, if any."""
    directory = '/media/Movies/Bazarr Test (2024)'
    event = Event(event_id, media_type='movie', title='Bazarr test notification', language='en',
                  video_path=f'{directory}/Bazarr Test (2024).mkv',
                  subtitle_path=f'{directory}/Bazarr Test (2024).en.srt')
    adapter = ADAPTERS[kind]
    try:
        adapter.test(config, event)
    except Exception as error:
        return _describe(error, kind, adapter.endpoint(config))
    return None


def _run() -> None:
    while True:
        event = _queue.get()
        try:
            deliver(event)
            database.remove()  # close this thread scoped_session
        except Exception as error:
            logging.error(f'BAZARR notification worker error: {type(error).__name__}')
        finally:
            _queue.task_done()


def emit(event: Event) -> None:
    """Hand the event to the background worker and return immediately. Never raises."""
    global _worker
    try:
        with _lock:
            if _worker is None or not _worker.is_alive():
                _worker = threading.Thread(target=_run, name='event-delivery', daemon=True)
                _worker.start()
        _queue.put(event)
    except Exception as error:
        logging.error(f'BAZARR unable to queue event {event.name}: {type(error).__name__}')


def flush(timeout: float | None = None) -> bool:
    """Wait until every emitted event has been delivered, at most ``timeout`` seconds. False when some are left."""
    with _queue.all_tasks_done:
        delivered = _queue.all_tasks_done.wait_for(lambda: not _queue.unfinished_tasks, timeout)
    if not delivered:
        logging.warning(f'BAZARR notifications not delivered within {timeout} seconds are lost')
    return delivered
