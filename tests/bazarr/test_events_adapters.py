# -*- coding: utf-8 -*-
"""Requests sent by the Apprise, webhook and Autoscan adapters. No real network."""
import base64
import json
from urllib.parse import parse_qs, urlsplit

import pytest
import requests

from app.events import Event, adapters
from app.events.adapters import ADAPTERS, DeliveryError

VIDEO = "/media/Movies/A & B (2024) {tmdb-12345}/A & B.mkv"
DIRECTORY = "/media/Movies/A & B (2024) {tmdb-12345}"


def make_event(**kwargs):
    values = dict(media_type="movie", radarr_id=5, title="A & B", language="en", video_path=VIDEO,
                  subtitle_path=VIDEO[:-3] + "en.srt", message="done")
    values.update(kwargs)
    return Event("subtitle.downloaded", **values)


def test_webhook_default_is_post_with_the_json_payload(requests_mock):
    requests_mock.post("http://hook.local/a")
    event = make_event()

    ADAPTERS["webhook"].send({"url": "http://hook.local/a"}, event)

    request = requests_mock.last_request
    assert request.method == "POST"
    assert request.headers["Content-Type"] == "application/json"
    assert request.json() == event.payload()
    assert request.timeout == 30


def test_webhook_encodes_url_variables_keeps_body_raw_and_unknown_text(requests_mock):
    requests_mock.put(requests_mock_any())
    config = {"url": "http://hook.local/a?dir={{directory}}&x={{nope}}", "method": "PUT",
              "headers": {"Authorization": "Bearer t"}, "body": "{{directory}}|{{nope}}|{{uploader}}|"}

    ADAPTERS["webhook"].send(config, make_event())

    request = requests_mock.last_request
    assert "dir=%2Fmedia%2FMovies%2FA%20%26%20B%20%282024%29%20%7Btmdb-12345%7D" in request.url
    assert parse_qs(urlsplit(request.url).query) == {"dir": [DIRECTORY], "x": ["{{nope}}"]}
    assert request.body.decode() == f"{DIRECTORY}|{{{{nope}}}}||"
    assert request.headers["Authorization"] == "Bearer t"
    assert "Content-Type" not in request.headers


def requests_mock_any():
    import requests_mock

    return requests_mock.ANY


@pytest.mark.parametrize("kind", ["webhook", "autoscan"])
def test_http_error_status_is_a_failure(requests_mock, kind):
    requests_mock.post(requests_mock_any(), status_code=500)

    with pytest.raises(requests.HTTPError):
        ADAPTERS[kind].send({"url": "http://hook.local"}, make_event())


def test_autoscan_posts_the_encoded_directory_with_basic_auth(requests_mock):
    requests_mock.post(requests_mock_any())

    ADAPTERS["autoscan"].send({"url": "http://autoscan:3030/", "username": "u", "password": "p"}, make_event())

    request = requests_mock.last_request
    assert request.method == "POST"
    url = urlsplit(request.url)
    assert (url.netloc, url.path) == ("autoscan:3030", "/triggers/manual")
    assert url.query == "dir=%2Fmedia%2FMovies%2FA+%26+B+%282024%29+%7Btmdb-12345%7D"
    assert parse_qs(url.query) == {"dir": [DIRECTORY]}
    assert request.headers["Authorization"] == "Basic " + base64.b64encode(b"u:p").decode()
    assert request.timeout == 30


def test_autoscan_without_credentials_sends_no_auth(requests_mock):
    requests_mock.post(requests_mock_any())

    ADAPTERS["autoscan"].send({"url": "http://autoscan:3030"}, make_event())

    assert "Authorization" not in requests_mock.last_request.headers


class FakeApprise:
    instances = []
    result = True

    def __init__(self, asset=None):
        self.urls, self.sent = [], []
        FakeApprise.instances.append(self)

    def add(self, url):
        self.urls.append(url)
        return True

    def notify(self, title, body):
        self.sent.append((title, body))
        return FakeApprise.result


@pytest.fixture
def apprise(monkeypatch):
    FakeApprise.instances, FakeApprise.result = [], True
    monkeypatch.setattr(adapters, "Apprise", FakeApprise)
    monkeypatch.setattr(adapters, "_media_variables", lambda event: {"bazarr_movie_path": VIDEO})
    return FakeApprise


def test_apprise_sends_title_and_body(apprise):
    ADAPTERS["apprise"].send({"url": "discord://id/token"}, make_event())

    instance = apprise.instances[0]
    assert instance.urls == ["discord://id/token"]
    assert instance.sent == [("Bazarr: Subtitle downloaded", "done")]


@pytest.mark.parametrize("scheme", ["json", "jsons", "xml", "form"])
def test_apprise_expands_placeholders_for_generic_services(apprise, scheme):
    ADAPTERS["apprise"].send({"url": f"{scheme}://host/?:p={{bazarr_movie_path}}"}, make_event())

    assert "%7Btmdb-12345%7D" in apprise.instances[0].urls[0]


def test_apprise_delivery_failure_raises_without_the_url(apprise):
    apprise.result = False

    with pytest.raises(DeliveryError) as error:
        ADAPTERS["apprise"].send({"url": "discord://id/s3cret"}, make_event())
    assert "s3cret" not in str(error.value)


def test_apprise_media_variables_come_from_the_database(indexed_subtitles, monkeypatch, memory_session):
    monkeypatch.setattr("app.database.database", memory_session)

    variables = adapters._media_variables(make_event(media_type="episode", series_id=1, episode_id=1))

    assert variables["bazarr_series_title"] == "Show"
    assert variables["bazarr_episode_title"] == "Pilot"


def test_webhook_literal_percent_in_url_does_not_double_encode_values(requests_mock):
    requests_mock.post(requests_mock_any())

    ADAPTERS["webhook"].send({"url": "http://hook.local/a?note=100%&dir={{directory}}&kept=%41"}, make_event())

    url = requests_mock.last_request.url
    assert "dir=%2Fmedia%2FMovies%2FA%20%26%20B%20%282024%29%20%7Btmdb-12345%7D" in url
    assert parse_qs(urlsplit(url).query) == {"note": ["100%"], "dir": [DIRECTORY], "kept": ["A"]}


@pytest.mark.parametrize("kind", ["webhook", "autoscan"])
def test_redirect_is_a_failure_and_is_not_followed(requests_mock, kind):
    requests_mock.post(requests_mock_any(), status_code=302, headers={"Location": "http://other.local/"})
    requests_mock.get("http://other.local/")

    with pytest.raises(requests.HTTPError):
        ADAPTERS[kind].send({"url": "http://hook.local"}, make_event())
    assert [request.method for request in requests_mock.request_history] == ["POST"]


@pytest.mark.parametrize("username, password", [("josé", "contraseña"), ("user", "пароль")])
def test_autoscan_sends_non_ascii_credentials_as_utf8(requests_mock, username, password):
    requests_mock.post(requests_mock_any())

    ADAPTERS["autoscan"].send({"url": "http://autoscan:3030", "username": username, "password": password},
                              make_event())

    expected = base64.b64encode(f"{username}:{password}".encode("utf-8")).decode()
    assert requests_mock.last_request.headers["Authorization"] == "Basic " + expected
