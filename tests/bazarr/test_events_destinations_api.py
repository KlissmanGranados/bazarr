# -*- coding: utf-8 -*-
"""API for notification destinations and the event catalog."""
import pytest

from app.events import EVENTS, repository

BASE = "/api/system/destinations"


@pytest.fixture
def call(api_client, api_key, memory_session, monkeypatch):
    monkeypatch.setattr(repository, "database", memory_session)

    def _call(method, path=BASE, **kwargs):
        return api_client.open(path, method=method, headers={"X-API-KEY": api_key}, **kwargs)

    return _call


DESTINATION = {"kind": "webhook", "name": "hook", "config": {"url": "http://hook.local"},
               "events": ["subtitle.downloaded"]}


def test_list_starts_empty(call):
    response = call("GET")

    assert (response.status_code, response.get_json()) == (200, {"data": []})


def test_create_update_delete(call):
    created = call("POST", json=DESTINATION)
    assert created.status_code == 201
    body = created.get_json()
    assert body == {"id": body["id"], "enabled": True, **DESTINATION}
    assert call("GET").get_json() == {"data": [body]}

    updated = call("PATCH", f"{BASE}?id={body['id']}", json={"enabled": False})
    assert (updated.status_code, updated.get_json()) == (200, {**body, "enabled": False})

    assert call("DELETE", f"{BASE}?id={body['id']}").status_code == 204
    assert repository.list_destinations() == []


@pytest.mark.parametrize("payload", [None, [], {}, {**DESTINATION, "events": ["nope"]}, {**DESTINATION, "extra": 1}])
def test_create_rejects_invalid_payload(call, payload):
    response = call("POST", json=payload)

    assert response.status_code == 400
    assert response.get_json()["message"]
    assert repository.list_destinations() == []


def test_update_rejects_invalid_and_unknown(call):
    created = call("POST", json=DESTINATION).get_json()

    assert call("PATCH", f"{BASE}?id={created['id']}", json={"config": {}}).status_code == 400
    assert repository.get_destination(created["id"]) == created
    assert call("PATCH", f"{BASE}?id=999", json={"name": "x"}).status_code == 404
    assert call("DELETE", f"{BASE}?id=999").status_code == 404
    assert call("DELETE", BASE).status_code == 400


def test_test_sends_to_an_unsaved_configuration(call, requests_mock):
    requests_mock.post("http://hook.local")

    response = call("POST", f"{BASE}/test", json={"kind": "webhook", "config": {"url": "http://hook.local"}})

    assert response.status_code == 204
    assert requests_mock.last_request.json()["event"] == "subtitle.downloaded"
    assert repository.list_destinations() == []


def test_test_reports_failure_without_secrets(call, requests_mock):
    requests_mock.post("http://hook.local", status_code=401)

    response = call("POST", f"{BASE}/test",
                    json={"kind": "webhook", "config": {"url": "http://hook.local?token=s3cret"}})

    assert response.status_code == 502
    assert response.get_json() == {"message": "hook.local:80 answered HTTP 401"}


@pytest.mark.parametrize("payload", [
    {"kind": "webhook", "config": {}},
    {"kind": "autoscan", "config": {"url": "http://a"}, "event": "queue.finished"},
])
def test_test_rejects_invalid_configuration(call, payload):
    assert call("POST", f"{BASE}/test", json=payload).status_code == 400


def test_event_catalog(call):
    response = call("GET", f"{BASE}/events")

    assert response.status_code == 200
    body = response.get_json()
    assert [e["id"] for e in body["data"]] == list(EVENTS)
    assert set(body["data"][0]) == {"id", "label", "description", "about_media", "media_server"}
    kinds = {k["kind"]: k["events"] for k in body["kinds"]}
    assert set(kinds) == {"apprise", "webhook", "autoscan", "plex", "jellyfin"}
    assert kinds["webhook"] == list(EVENTS)
    assert kinds["autoscan"] == kinds["plex"] == kinds["jellyfin"] == [i for i in EVENTS if i.startswith("subtitle.")]
