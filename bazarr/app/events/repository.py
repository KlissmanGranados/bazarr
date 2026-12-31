# coding=utf-8
"""Storage of the notification destinations. Every write is validated against its kind."""

import json
import threading

from app.database import TableDestinations, database, delete, insert, select, update

from .adapters import ADAPTERS
from .catalog import EVENTS

_lock = threading.Lock()


class DestinationExists(ValueError):
    """A kind that allows a single destination already has one."""


def validate_destination(kind, config, events) -> None:
    """Raise ValueError when the kind, its configuration or its events are not acceptable."""
    adapter = ADAPTERS.get(kind) if isinstance(kind, str) else None
    if adapter is None:
        raise ValueError(f'The kind must be one of: {", ".join(ADAPTERS)}')
    if not isinstance(config, dict):
        raise ValueError('"config" must be an object')
    adapter.validate(config)
    if not isinstance(events, list):
        raise ValueError('"events" must be a list of event ids')
    for event_id in events:
        if not isinstance(event_id, str) or event_id not in EVENTS:
            raise ValueError(f'Unknown event: {event_id}')
        if not adapter.applies(event_id):
            raise ValueError(f'Event {event_id} does not apply to {kind} destinations')


def _validated_values(kind, name, enabled, config, events) -> dict:
    if not isinstance(name, str) or not name.strip():
        raise ValueError('A name is required')
    if not isinstance(enabled, bool):
        raise ValueError('"enabled" must be true or false')
    validate_destination(kind, config, events)
    return {'kind': kind, 'name': name.strip(), 'enabled': enabled, 'config': json.dumps(config),
            'events': json.dumps(list(dict.fromkeys(events)))}


def _load(value, fallback):
    try:
        loaded = json.loads(value)
    except (TypeError, ValueError):
        return fallback
    return loaded if isinstance(loaded, type(fallback)) else fallback


def _to_dict(row) -> dict:
    return {'id': row.id, 'kind': row.kind, 'name': row.name, 'enabled': bool(row.enabled),
            'config': _load(row.config, {}), 'events': _load(row.events, [])}


def _check_single(kind, destination_id=None) -> None:
    if ADAPTERS[kind].single and any(d['kind'] == kind and d['id'] != destination_id for d in list_destinations()):
        raise DestinationExists(f'There is already a {kind} destination')


def list_destinations() -> list[dict]:
    statement = select(TableDestinations.__table__).order_by(TableDestinations.id)
    return [_to_dict(row) for row in database.execute(statement).all()]


def get_destination(destination_id: int) -> dict | None:
    statement = select(TableDestinations.__table__).where(TableDestinations.id == destination_id)
    row = database.execute(statement).first()
    return _to_dict(row) if row else None


def create_destination(kind, name, config, events, enabled=True) -> dict:
    values = _validated_values(kind, name, enabled, config, events)
    statement = insert(TableDestinations).values(**values).returning(TableDestinations.id)
    with _lock:
        _check_single(kind)
        return get_destination(database.execute(statement).scalar_one())


def update_destination(destination_id: int, changes: dict) -> dict | None:
    """Apply a partial change; the resulting destination is validated as a whole. None when not found."""
    current = get_destination(destination_id)
    if current is None:
        return None
    merged = {**current, **changes}
    values = _validated_values(merged['kind'], merged['name'], merged['enabled'], merged['config'], merged['events'])
    with _lock:
        _check_single(merged['kind'], destination_id)
        database.execute(update(TableDestinations).where(TableDestinations.id == destination_id).values(**values))
    return get_destination(destination_id)


def delete_destination(destination_id: int) -> bool:
    if get_destination(destination_id) is None:
        return False
    database.execute(delete(TableDestinations).where(TableDestinations.id == destination_id))
    return True
