# coding=utf-8
"""Destination kinds. A new kind subclasses Adapter and is passed to register()."""

import base64
import json
import os
import re
from urllib.parse import quote, urlencode, urlsplit

import requests
from apprise import Apprise, AppriseAsset

from app.config import settings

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
    single = False  # at most one destination of this kind

    def unavailable(self) -> str | None:
        """Why a test cannot even be tried, or None when it can."""
        return None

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

    def test(self, config: dict, event: Event) -> None:
        """Check the configuration, saved or not, raising on failure."""
        self.send(config, event)

    def endpoint(self, config: dict) -> dict:
        """The configuration whose URL a failure names."""
        return config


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
        _optional_boolean(config, 'media_query')
        if config.get('media_query') and (config.get('method') or 'POST').upper() != 'GET':
            raise ValueError('A webhook that sends the media in the query string must use GET')
        if (config.get('method') or 'POST').upper() not in self.methods:
            raise ValueError(f'The method must be one of: {", ".join(self.methods)}')
        headers = config.get('headers') or {}
        if not isinstance(headers, dict) or not all(isinstance(value, str) for value in headers.values()):
            raise ValueError('"headers" must be an object with string values')

    def accepts(self, event, config):
        # The former external webhook was called for a requested extraction, not for the ones the flow makes to
        # get a translation source: only the requested one names its track.
        if config.get('media_query') and event.name == 'subtitle.extracted' and 'embedded_track_id' not in event.extra:
            return False
        return super().accepts(event, config)

    def send(self, config, event):
        if config.get('media_query'):
            _send_media_query(config, event)
            return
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


def _media_query_parameters(event: Event) -> dict:
    """The query parameters of the former external webhook, with the values it used for each action."""
    from utilities.path_mappings import path_mappings

    movie = event.media_type == 'movie'
    media_type = 'movie' if movie else 'series'
    subtitle_path = event.subtitle_path or ''
    if event.name == 'subtitle.deleted':
        language = f"{event.language or ''}{':hi' if event.hi else ':forced' if event.forced else ''}"
        if subtitle_path:  # deletions were reported with the Sonarr/Radarr path of the subtitle
            reverse = path_mappings.path_replace_reverse_movie if movie else path_mappings.path_replace_reverse
            subtitle_path = reverse(subtitle_path)
    elif event.name == 'subtitle.extracted':
        from subtitles.embedded import _language_from_alpha2

        media_type = 'movie' if movie else 'episode'
        language = str(_language_from_alpha2(event.language)) if event.language else ''
    else:
        language = event._language_name() or ''
    media_path = event.video_path or ''
    return {'path': os.path.dirname(media_path), 'action_type': 'delete' if event.name == 'subtitle.deleted' else 'add',
            'language': language, 'media_type': media_type, 'subtitle_path': subtitle_path, 'media_path': media_path}


def _send_media_query(config: dict, event: Event) -> None:
    from utilities.autopulse_webhook import _make_webhook_request

    headers = {'User-Agent': os.environ.get('SZ_USER_AGENT', 'Bazarr'), **(config.get('headers') or {})}
    response = _make_webhook_request(f"{config['url']}?{urlencode(_media_query_parameters(event))}",
                                     _basic_credentials(headers), headers)
    if not 200 <= response.status_code < 300:
        raise requests.HTTPError(f'HTTP {response.status_code}', response=response)


def basic_authorization(username: str, password: str) -> str:
    """The Authorization header requests builds from a username and a password."""
    credentials = f'{username}:{password}'
    try:
        encoded = credentials.encode('latin-1')
    except UnicodeEncodeError:
        encoded = credentials.encode('utf-8')
    return f'Basic {base64.b64encode(encoded).decode()}'


def _basic_credentials(headers: dict) -> tuple[bytes, bytes] | None:
    """The username and password of a Basic header. Passed to requests, they win over those written in the URL."""
    scheme, _, encoded = headers.get('Authorization', '').partition(' ')
    if scheme != 'Basic':
        return None
    try:
        username, separator, password = base64.b64decode(encoded, validate=True).partition(b':')
    except ValueError:
        return None
    return (username, password) if separator else None


def _media_record(event: Event):
    """The ids the media servers find an item by, or None when the media is not in the database."""
    import app.database as db

    if event.media_type == 'movie':
        statement = db.select(db.TableMovies.imdbId, db.TableMovies.tmdbId)\
            .where(db.TableMovies.radarrId == event.radarr_id)
    else:
        statement = db.select(db.TableShows.imdbId, db.TableShows.tvdbId, db.TableEpisodes.season,
                              db.TableEpisodes.episode)\
            .select_from(db.TableEpisodes)\
            .join(db.TableShows, db.TableShows.sonarrSeriesId == db.TableEpisodes.sonarrSeriesId)\
            .where(db.TableEpisodes.sonarrEpisodeId == event.episode_id)
    return db.database.execute(statement).first()


class MediaServerAdapter(Adapter):
    """A server connected in its own settings: the destination only decides which events reach it."""
    media_server = True
    single = True
    # a new subtitle file from these also moves the item to "recently added", where the server supports it
    added_events = ('subtitle.downloaded', 'subtitle.upgraded', 'subtitle.uploaded')

    def accepts(self, event, config):
        media_id = event.radarr_id if event.media_type == 'movie' else event.episode_id
        return super().accepts(event, config) and media_id is not None

    def validate(self, config):
        if config:
            raise ValueError(f'{self.kind} destinations use the connection saved in the settings: "config" is empty')


class PlexAdapter(MediaServerAdapter):
    kind = 'plex'

    def unavailable(self):
        if not settings.general.use_plex:
            return 'Plex is not connected'
        if settings.plex.get('auth_method', 'apikey') == 'oauth':
            configured = settings.plex.get('token') and settings.plex.get('server_url')
        else:
            configured = settings.plex.get('apikey')
        return None if configured else 'Plex is not configured'

    def send(self, config, event):
        if not settings.general.use_plex:
            return
        from plex import operations

        movie = event.media_type == 'movie'
        refresh = settings.plex.update_movie_library if movie else settings.plex.update_series_library
        set_added = event.name in self.added_events and (
            settings.plex.set_movie_added if movie else settings.plex.set_episode_added)
        metadata = _media_record(event) if refresh or set_added else None
        if metadata is None:
            return
        if movie:
            if set_added:
                operations.plex_set_movie_added_date_now(metadata)
            if refresh:
                operations.plex_refresh_item(metadata.imdbId, is_movie=True)
        else:
            if refresh:
                operations.plex_refresh_item(metadata.imdbId, is_movie=False, season=metadata.season,
                                             episode=metadata.episode)
            if set_added:
                operations.plex_set_episode_added_date_now(metadata)

    def test(self, config, event):
        from plex.operations import get_plex_server

        get_plex_server()

    def endpoint(self, config):
        url = settings.plex.server_url
        if settings.plex.auth_method != 'oauth':
            url = f"{'https' if settings.plex.ssl else 'http'}://{settings.plex.ip}:{settings.plex.port}"
        return {'url': url}


class JellyfinAdapter(MediaServerAdapter):
    kind = 'jellyfin'

    def unavailable(self):
        if not settings.general.use_jellyfin:
            return 'Jellyfin is not connected'
        return None if settings.jellyfin.url and settings.jellyfin.apikey else 'Jellyfin is not configured'

    def send(self, config, event):
        if not settings.general.use_jellyfin:
            return
        movie = event.media_type == 'movie'
        if not (settings.jellyfin.update_movie_library if movie else settings.jellyfin.update_series_library):
            return
        metadata = _media_record(event)
        if metadata is None:
            return
        from jellyfin import operations

        if movie:
            operations.jellyfin_refresh_item(metadata.imdbId, is_movie=True, tmdb_id=metadata.tmdbId)
        else:
            operations.jellyfin_refresh_item(metadata.imdbId, is_movie=False, season=metadata.season,
                                             episode=metadata.episode, tvdb_id=metadata.tvdbId)

    def test(self, config, event):
        from jellyfin.operations import jellyfin_server_info

        jellyfin_server_info()

    def endpoint(self, config):
        return {'url': settings.jellyfin.url}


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
register(PlexAdapter())
register(JellyfinAdapter())
