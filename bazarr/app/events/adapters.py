# coding=utf-8
"""Destination kinds. A new kind subclasses Adapter and is passed to register()."""

import json
import re
from urllib.parse import quote, urlsplit

import requests
from apprise import Apprise, AppriseAsset

from .catalog import EVENTS
from .event import Event

TIMEOUT = 30
ADAPTERS = {}


class DeliveryError(Exception):
    """A delivery failure whose message is safe to log and to show (no secrets)."""


def register(adapter):
    ADAPTERS[adapter.kind] = adapter
    return adapter


class Adapter:
    kind = None
    media_server = False  # media-server and scan kinds only receive subtitle file events

    def applies(self, event_id: str) -> bool:
        return not self.media_server or EVENTS[event_id].media_server

    def accepts(self, event: Event, config: dict) -> bool:
        """Whether this destination takes the event. Message kinds can leave manual actions out (skip_manual)."""
        return self.applies(event.name) and not (event.manual and not self.media_server and config.get('skip_manual'))

    def validate(self, config: dict) -> None:
        """Raise ValueError when the configuration cannot work."""
        raise NotImplementedError

    def send(self, config: dict, event: Event) -> None:
        """Deliver the event, raising on failure."""
        raise NotImplementedError


def _require_url(config, http_only=False):
    url = config.get('url')
    if not isinstance(url, str) or not url.strip():
        raise ValueError('A URL is required')
    if http_only and urlsplit(url).scheme.lower() not in ('http', 'https'):
        raise ValueError('The URL must start with http:// or https://')


def _optional_string(config, key):
    if config.get(key) is not None and not isinstance(config[key], str):
        raise ValueError(f'"{key}" must be a string')


def _optional_boolean(config, key):
    if config.get(key) is not None and not isinstance(config[key], bool):
        raise ValueError(f'"{key}" must be true or false')


def _request(method, url, **kwargs):
    """Send one request. Only a 2xx answer is a delivery: a redirect would turn a POST into a body-less GET."""
    response = requests.request(method, url, timeout=TIMEOUT, allow_redirects=False, **kwargs)
    if not 200 <= response.status_code < 300:
        raise requests.HTTPError(f'HTTP {response.status_code}', response=response)


def _media_variables(event: Event) -> dict:
    """The {bazarr_*} placeholder values of Apprise URLs, read from the media records."""
    import app.database as db
    from app.notifier import _build_media_variables

    records = {
        'series': (db.TableShows, db.TableShows.sonarrSeriesId, event.series_id),
        'episode': (db.TableEpisodes, db.TableEpisodes.sonarrEpisodeId, event.episode_id),
        'movie': (db.TableMovies, db.TableMovies.radarrId, event.radarr_id),
    }
    variables = {}
    for prefix, (table, column, value) in records.items():
        if value is not None:
            record = db.database.execute(db.select(table).where(column == value)).scalars().first()
            variables.update(_build_media_variables(record, prefix))
    return variables


class AppriseAdapter(Adapter):
    kind = 'apprise'

    def validate(self, config):
        _require_url(config)
        _optional_boolean(config, 'skip_manual')

    def send(self, config, event):
        url = config['url']
        # JSON, XML and Form services accept media placeholders in their URL
        if re.match(r'(json|xml|form)s?://', url, re.IGNORECASE) and '{bazarr_' in url:
            from app.notifier import _expand_notifier_url
            url = _expand_notifier_url(url, _media_variables(event))

        apprise = Apprise(asset=AppriseAsset(async_mode=False))
        if not apprise.add(url):
            raise DeliveryError('Invalid Apprise URL')
        if not apprise.notify(title=f'Bazarr: {EVENTS[event.name].label}', body=event.payload()['message']):
            raise DeliveryError('Apprise could not deliver the notification')


class WebhookAdapter(Adapter):
    kind = 'webhook'
    methods = ('GET', 'POST', 'PUT', 'PATCH', 'DELETE')

    def validate(self, config):
        _require_url(config, http_only=True)
        _optional_string(config, 'method')
        _optional_string(config, 'body')
        _optional_boolean(config, 'skip_manual')
        if (config.get('method') or 'POST').upper() not in self.methods:
            raise ValueError(f'The method must be one of: {", ".join(self.methods)}')
        headers = config.get('headers') or {}
        if not isinstance(headers, dict) or not all(isinstance(value, str) for value in headers.values()):
            raise ValueError('"headers" must be an object with string values')

    def send(self, config, event):
        variables = event.variables()

        def render(template, encode):
            return re.sub(r'\{\{(\w+)\}\}',
                          lambda m: encode(variables[m[1]]) if m[1] in variables else m[0], template)

        headers = dict(config.get('headers') or {})
        content_type = next((value for name, value in headers.items() if name.lower() == 'content-type'), None)
        if config.get('body'):
            # in a JSON body the values go inside strings, so quotes and backslashes must be escaped
            is_json = 'json' in (content_type or '').lower()
            body = render(config['body'],
                          (lambda value: json.dumps(value, ensure_ascii=False)[1:-1]) if is_json else str)
        else:
            body = json.dumps(event.payload())
            if content_type is None:
                headers['Content-Type'] = 'application/json'

        # a literal % would make requests encode the whole URL again, including the substituted values
        url = re.sub(r'%(?![0-9A-Fa-f]{2})', '%25', config['url'])
        _request((config.get('method') or 'POST').upper(),
                 render(url, lambda value: quote(value, safe='')),
                 headers=headers, data=body.encode('utf-8'))


class AutoscanAdapter(Adapter):
    kind = 'autoscan'
    media_server = True

    def accepts(self, event, config):
        return super().accepts(event, config) and bool(event.directory)

    def validate(self, config):
        _require_url(config, http_only=True)
        _optional_string(config, 'username')
        _optional_string(config, 'password')

    def send(self, config, event):
        username, password = config.get('username') or '', config.get('password') or ''
        # bytes, because requests encodes text credentials as latin-1
        _request('POST', f"{config['url'].rstrip('/')}/triggers/manual",
                 params={'dir': event.directory},
                 auth=(username.encode('utf-8'), password.encode('utf-8')) if username or password else None)


register(AppriseAdapter())
register(WebhookAdapter())
register(AutoscanAdapter())
