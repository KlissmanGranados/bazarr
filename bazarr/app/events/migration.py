# coding=utf-8
"""Move the legacy notifier services and their two options to destinations, once."""

import logging

from app.config import settings, write_config
from app.database import TableSettingsNotifier, database, select

from . import repository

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
