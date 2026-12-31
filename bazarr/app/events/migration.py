# coding=utf-8
"""Move the legacy notifier services, the media servers and the external webhook to destinations, once each."""

import logging

from app.config import settings, write_config
from app.database import TableSettingsNotifier, database, select

from . import repository
from .adapters import ADAPTERS, basic_authorization
from .catalog import EVENTS as EVENT_IDS

# What the external webhook was called for
WEBHOOK_EVENTS = ['subtitle.downloaded', 'subtitle.upgraded', 'subtitle.extracted', 'subtitle.deleted']

# What the legacy services were notified about
EVENTS = ['subtitle.downloaded', 'subtitle.upgraded', 'subtitle.uploaded', 'subtitle.extracted']


def migrate_legacy_notifiers() -> None:
    """Create an Apprise destination for each enabled service that has a URL. The legacy rows are left as they are."""
    if settings.general.notifications_migrated:
        return

    events = list(EVENTS)
    if settings.general.notify_if_nothing_is_missing_for_signalr_event:
        events.append('import.nothing_missing')
    skip_manual = bool(settings.general.dont_notify_manual_actions)

    rows = database.execute(
        select(TableSettingsNotifier.name, TableSettingsNotifier.url)
        .where(TableSettingsNotifier.enabled == 1, TableSettingsNotifier.url.is_not(None))).all()
    # An earlier start that stopped before writing the marker may have created some of them
    existing = {(d['name'], d['config'].get('url')) for d in repository.list_destinations() if d['kind'] == 'apprise'}

    for row in rows:
        if not row.url.strip() or (row.name.strip(), row.url) in existing:
            continue
        try:
            repository.create_destination('apprise', row.name, {'url': row.url, 'skip_manual': skip_manual}, events)
        except ValueError as error:
            logging.warning(f"BAZARR unable to migrate the notification service '{row.name}': {error}")

    settings.general.notifications_migrated = True
    write_config()


def _external_webhook_config() -> dict:
    """The webhook destination that sends the request the external webhook settings sent."""
    config = {'url': settings.general.external_webhook_url.strip(), 'method': 'GET', 'media_query': True}
    username = settings.general.external_webhook_username.strip()
    password = settings.general.external_webhook_password.strip()
    if username and password:
        config['headers'] = {'Authorization': basic_authorization(username, password)}
    return config


def migrate_media_server_destinations() -> None:
    """Create destinations for the connected media servers and the external webhook. Their settings are only read."""
    if settings.general.media_servers_migrated:
        return

    # An earlier start that stopped before writing the marker may have created some of them
    existing = repository.list_destinations()
    kinds = {d['kind'] for d in existing}

    for kind, name, connected in (('plex', 'Plex', settings.general.use_plex),
                                  ('jellyfin', 'Jellyfin', settings.general.use_jellyfin)):
        if connected and kind not in kinds:
            events = [event_id for event_id in EVENT_IDS if ADAPTERS[kind].applies(event_id)]
            repository.create_destination(kind, name, {}, events)

    if (settings.general.use_external_webhook and settings.general.external_webhook_url.strip()
            and not any(d['kind'] == 'webhook' and d['config'].get('media_query') for d in existing)):
        try:
            repository.create_destination('webhook', 'External webhook', _external_webhook_config(), WEBHOOK_EVENTS)
        except ValueError as error:
            logging.warning(f'BAZARR unable to migrate the external webhook: {error}')

    settings.general.media_servers_migrated = True
    write_config()
