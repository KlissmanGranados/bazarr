# -*- coding: utf-8 -*-
"""Health of the services the subtitle flow depends on."""
import datetime

import pytest

from app import get_providers
from app.config import settings
from app.events import services

BASE = "/api/system/services"


@pytest.fixture(autouse=True)
def state(monkeypatch):
    """No provider throttled or enabled, both optional steps off and nothing written to disk."""
    monkeypatch.setattr(get_providers, "tp", {})
    monkeypatch.setattr(get_providers, "set_throttled_providers", lambda data: None)
    monkeypatch.setattr(get_providers, "event_stream", lambda **kwargs: None)
    monkeypatch.setattr(settings.general, "enabled_providers", [])
    monkeypatch.setattr(settings.flow, "translate_enabled", False)
    monkeypatch.setattr(settings.flow, "audio_enabled", False)
    monkeypatch.setattr(settings.translator, "translator_type", "libretranslate")
    monkeypatch.setattr(settings.whisperai, "engines", ["local"])
    monkeypatch.setattr("subtitles.tools.antigravity_cli.find_binary", lambda: "/usr/local/bin/agy")


@pytest.fixture
def call(api_client, api_key):
    def _call(method="GET", path=BASE, **kwargs):
        return api_client.open(path, method=method, headers={"X-API-KEY": api_key}, **kwargs)

    return _call


def row(kind, name, label, status="ok", reason=None, since=None, retry=None):
    return {"kind": kind, "name": name, "label": label, "status": status, "reason": reason, "since": since,
            "retry": retry}


def rows(call):
    response = call()
    assert response.status_code == 200
    return response.get_json()["data"]


def test_requires_authentication(api_client):
    assert api_client.get(BASE).status_code == 401


def test_no_provider_enabled_and_both_steps_off(call):
    assert rows(call) == []


def test_enabled_provider_that_is_fine(call, monkeypatch):
    monkeypatch.setattr(settings.general, "enabled_providers", ["tvsubtitles"])

    assert rows(call) == [row("provider", "tvsubtitles", "tvsubtitles")]


def test_throttled_provider_has_reason_retry_and_since(call, monkeypatch):
    monkeypatch.setattr(settings.general, "enabled_providers", ["tvsubtitles"])
    get_providers.tp["tvsubtitles"] = ("TooManyRequests", datetime.datetime.now() + datetime.timedelta(hours=3),
                                     "3 hours")
    services.mark_unavailable("provider", "tvsubtitles", "TooManyRequests, throttled for 3 hours")

    [provider] = rows(call)

    assert provider["status"] == "throttled"
    assert provider["reason"] == "TooManyRequests"
    assert provider["retry"].startswith("in ")
    assert datetime.datetime.fromisoformat(provider["since"]).tzinfo


def test_unavailable_provider_has_reason_and_since_without_secrets(call, monkeypatch):
    monkeypatch.setattr(settings.general, "enabled_providers", ["tvsubtitles"])
    services.mark_unavailable("provider", "tvsubtitles", "HTTP 503 from https://u:p4ss@host.local/x?apikey=s3cret")

    response = call()
    [provider] = response.get_json()["data"]

    assert (provider["status"], provider["retry"]) == ("unavailable", None)
    assert provider["reason"] == "HTTP 503 from https://host.local"
    assert provider["since"]
    assert "s3cret" not in response.get_data(as_text=True)


@pytest.mark.parametrize("flag,kind,name,label", [
    ("translate_enabled", "translator", "libretranslate", "LibreTranslate"),
    ("audio_enabled", "audio", "whisperai", "Local Whisper"),
])
def test_step_on_lists_the_configured_service(call, monkeypatch, flag, kind, name, label):
    monkeypatch.setattr(settings.flow, flag, True)

    assert rows(call) == [row(kind, name, label)]

    services.mark_unavailable(kind, name, "Connection refused")
    [service] = rows(call)

    assert (service["status"], service["reason"]) == ("unavailable", "Connection refused")
    assert service["since"]


@pytest.mark.parametrize("engine,label", [("groq", "Groq"), ("antigravity", "Antigravity")])
def test_cloud_audio_engine(call, monkeypatch, engine, label):
    monkeypatch.setattr(settings.flow, "audio_enabled", True)
    monkeypatch.setattr(settings.whisperai, "engines", [engine])

    assert rows(call) == [row("audio", engine, label)]


def test_backup_services_are_listed_in_the_order_they_are_tried(call, monkeypatch):
    monkeypatch.setattr(settings.flow, "translate_enabled", True)
    monkeypatch.setattr(settings.flow, "audio_enabled", True)
    monkeypatch.setattr(settings.translator, "fallback_translators", ["gemini"])
    monkeypatch.setattr(settings.whisperai, "engines", ["groq", "local"])
    services.mark_unavailable("audio", "whisperai", "down")

    assert [(service["name"], service["status"]) for service in rows(call)] == [
        ("libretranslate", "ok"), ("gemini", "ok"), ("groq", "ok"), ("whisperai", "unavailable")]


def test_antigravity_without_its_command_is_unavailable(call, monkeypatch):
    monkeypatch.setattr("subtitles.tools.antigravity_cli.find_binary", lambda: None)
    monkeypatch.setattr(settings.flow, "audio_enabled", True)
    monkeypatch.setattr(settings.whisperai, "engines", ["antigravity", "local"])

    assert rows(call) == [
        row("audio", "antigravity", "Antigravity", "unavailable", "The agy command is not installed"),
        row("audio", "whisperai", "Local Whisper")]


def test_step_off_hides_an_unavailable_service(call):
    services.mark_unavailable("translator", "libretranslate", "down")
    services.mark_unavailable("audio", "whisperai", "down")

    assert rows(call) == []


def test_groups_come_in_order(call, monkeypatch):
    monkeypatch.setattr(settings.general, "enabled_providers", ["tvsubtitles"])
    monkeypatch.setattr(settings.flow, "translate_enabled", True)
    monkeypatch.setattr(settings.flow, "audio_enabled", True)

    assert [service["kind"] for service in rows(call)] == ["provider", "translator", "audio"]


def test_reset_clears_throttles_and_unavailable_state(call, monkeypatch):
    monkeypatch.setattr(settings.general, "enabled_providers", ["tvsubtitles"])
    monkeypatch.setattr(settings.flow, "translate_enabled", True)
    monkeypatch.setattr(settings.flow, "audio_enabled", True)
    get_providers.tp["tvsubtitles"] = ("TooManyRequests", datetime.datetime.now() + datetime.timedelta(hours=1),
                                     "1 hour")
    services.mark_unavailable("translator", "libretranslate", "down")
    services.mark_unavailable("audio", "whisperai", "down")

    assert call("POST", "/api/providers", data={"action": "reset"}).status_code == 204

    assert [service["status"] for service in rows(call)] == ["ok", "ok", "ok"]
    assert services.unavailable() == []
