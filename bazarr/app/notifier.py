# coding=utf-8

import re
from urllib.parse import quote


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
