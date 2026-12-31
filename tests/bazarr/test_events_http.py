# -*- coding: utf-8 -*-
"""Real HTTP against a local server, plus API authentication for the destinations endpoints."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

from app.events import Event, deliver, repository
from app.events.adapters import ADAPTERS

VALUE = "/media/movies/Film (2019) {tmdb-12345}/A & B? #1 100% 'q' \"d\" Amélie"


@pytest.fixture
def server(monkeypatch):
    for name in ("http_proxy", "HTTP_PROXY"):
        monkeypatch.delenv(name, raising=False)
    received = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            received.append((self.path, body))
            self.send_response(500 if self.path.startswith("/fail") else 200)
            self.end_headers()

        def log_message(self, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_port}", received
    httpd.shutdown()
    httpd.server_close()


def test_webhook_url_variables_arrive_intact(server):
    base, received = server
    event = Event("subtitle.downloaded", media_type="movie", title=VALUE, directory=VALUE, video_path="/v.mkv")

    ADAPTERS["webhook"].send({"url": base + "/p/{{title}}/end?d={{directory}}", "body": "{{directory}}"}, event)

    path, body = received[0]
    url = urlsplit(path)
    assert unquote(url.path[len("/p/"):-len("/end")]) == VALUE
    assert parse_qs(url.query) == {"d": [VALUE]}
    assert body.decode() == VALUE


@pytest.mark.parametrize("value", ['The "Best" Movie', "C:\\Media\\Film"])
def test_webhook_custom_json_body_stays_valid_json(server, value):
    base, received = server
    event = Event("subtitle.downloaded", title=value, video_path="/v.mkv")

    ADAPTERS["webhook"].send({"url": base, "headers": {"Content-Type": "application/json"},
                              "body": '{"title": "{{title}}"}'}, event)

    assert json.loads(received[0][1]) == {"title": value}


def test_failing_destinations_do_not_stop_the_others(server, memory_session, monkeypatch):
    base, received = server
    monkeypatch.setattr(repository, "database", memory_session)
    for kind, url in [("apprise", "nonsense://x"), ("webhook", base + "/fail"),
                      ("webhook", "http://127.0.0.1:1/x"), ("autoscan", base + "/scan")]:
        repository.create_destination(kind, kind, {"url": url}, ["subtitle.downloaded"])

    deliver(Event("subtitle.downloaded", video_path="/a b/{x}/f.mkv"))

    assert [urlsplit(path).path for path, _ in received] == ["/fail", "/scan/triggers/manual"]
    assert parse_qs(urlsplit(received[1][0]).query) == {"dir": ["/a b/{x}"]}


@pytest.mark.parametrize("method, path", [("GET", ""), ("POST", ""), ("PATCH", "?id=1"), ("DELETE", "?id=1"),
                                          ("POST", "/test"), ("GET", "/events")])
def test_destination_endpoints_require_the_api_key(api_client, method, path):
    for headers in ({}, {"X-API-KEY": "wrong"}):
        response = api_client.open(f"/api/system/destinations{path}", method=method, headers=headers, json={})
        assert response.status_code == 401
