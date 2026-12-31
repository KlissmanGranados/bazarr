# coding=utf-8

from apprise import Apprise, AppriseAsset
import logging
import re
from urllib.parse import quote

from .database import TableSettingsNotifier, database, insert, delete, select


def update_notifier():
    # define apprise object
    a = Apprise()

    # Retrieve all the details
    results = a.details()

    notifiers_added = []
    notifiers_kept = []

    notifiers_in_db = [row.name for row in
                       database.execute(
                           select(TableSettingsNotifier.name))
                       .all()]

    for x in results['schemas']:
        if x['service_name'] not in notifiers_in_db:
            notifiers_added.append({'name': str(x['service_name']), 'enabled': 0})
            logging.debug(f'Adding new notifier agent: {x["service_name"]}')
        else:
            notifiers_kept.append(x['service_name'])

    notifiers_to_delete = [item for item in notifiers_in_db if item not in notifiers_kept]

    for item in notifiers_to_delete:
        database.execute(
            delete(TableSettingsNotifier)
            .where(TableSettingsNotifier.name == item))

    database.execute(
        insert(TableSettingsNotifier)
        .values(notifiers_added)
        .on_conflict_do_nothing())


def _build_media_variables(record, prefix):
    if record is None or not prefix:
        return {}

    return {f'bazarr_{prefix}_{key}': value for key, value in record.to_dict().items()}


def _expand_notifier_url(url, media_variables):
    if url is None or not media_variables:
        return url

    # Looks for {bazarr_*} placeholders in the URL string
    placeholder_pattern = re.compile(r'\{(bazarr_[A-Za-z0-9_]+)\}')

    def replace(match):
        key = match.group(1)
        if key not in media_variables:
            return ''

        value = media_variables[key]
        if value is None:
            return ''

        return quote(str(value), safe='')

    return placeholder_pattern.sub(replace, url)
