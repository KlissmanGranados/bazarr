# coding=utf-8
"""Delivery of events to destinations, in a background worker so job threads never wait."""

import logging
import queue
import threading

import requests

from app.database import database

from . import repository
from .adapters import ADAPTERS, DeliveryError
from .event import Event

_queue = queue.Queue()
_lock = threading.Lock()
_worker = None


def _describe(error: Exception) -> str:
    """Describe a failure without its message, which may carry tokens, passwords or credentials in URLs."""
    if isinstance(error, DeliveryError):
        return str(error)
    if isinstance(error, requests.HTTPError) and error.response is not None:
        return f'HTTP {error.response.status_code}'
    return type(error).__name__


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
                    and adapter.accepts(event)):
                adapter.send(destination['config'], event)
        except Exception as error:
            logging.error(f"BAZARR notification to destination '{destination['name']}' "
                          f"({destination['kind']}, id {destination['id']}) failed: {_describe(error)}")


def send_test(kind: str, config: dict, event_id: str) -> str | None:
    """Send a sample event to a configuration that may be unsaved. Return the failure, if any."""
    directory = '/media/Movies/Bazarr Test (2024)'
    event = Event(event_id, media_type='movie', title='Bazarr test notification', language='en',
                  video_path=f'{directory}/Bazarr Test (2024).mkv',
                  subtitle_path=f'{directory}/Bazarr Test (2024).en.srt')
    try:
        ADAPTERS[kind].send(config, event)
    except Exception as error:
        return _describe(error)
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


def flush() -> None:
    """Block until every emitted event has been delivered."""
    _queue.join()
