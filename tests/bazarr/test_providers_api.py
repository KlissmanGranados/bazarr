# -*- coding: utf-8 -*-
"""The providers API keeps answering as before."""
import datetime

import pytest

from app import get_providers
from app.config import settings

BASE = "/api/providers"


@pytest.fixture(autouse=True)
def state(monkeypatch):
    monkeypatch.setattr(get_providers, "tp", {
        "tvsubtitles": ("TooManyRequests", datetime.datetime.now() + datetime.timedelta(hours=3), "3 hours")})
    monkeypatch.setattr(get_providers, "set_throttled_providers", lambda data: None)
    monkeypatch.setattr(get_providers, "event_stream", lambda **kwargs: None)
    monkeypatch.setattr(settings.general, "enabled_providers", ["tvsubtitles", "subf2m", "addic7ed"])


@pytest.fixture
def call(api_client, api_key):
    def _call(method="GET", **kwargs):
        return api_client.open(BASE, method=method, headers={"X-API-KEY": api_key}, **kwargs)

    return _call


def test_status_and_reset_of_throttles(call):
    providers = {item["name"]: item for item in call().get_json()["data"]}

    assert providers["tvsubtitles"]["status"] == "TooManyRequests"
    assert providers["tvsubtitles"]["retry"].startswith("in ")
    assert providers["addic7ed"] == {"name": "addic7ed", "status": "Good", "retry": "-"}

    assert call("POST", data={"action": "reset"}).status_code == 204

    assert get_providers.tp == {}
    assert {item["status"] for item in call().get_json()["data"]} == {"Good"}


def test_unknown_action(call):
    assert call("POST", data={"action": "nope"}).status_code == 400
    assert "tvsubtitles" in get_providers.tp
