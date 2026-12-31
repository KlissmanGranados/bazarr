# coding=utf-8
"""The publishing entry point, manual events, the legacy migration, unavailable services and the finished queue."""
import logging
from types import SimpleNamespace

import pytest
import requests

from app import config as app_config
from app.config import settings
from app.database import TableSettingsNotifier
from app.events import Event, deliver, delivery, migration, publisher, repository, services
from app.events.adapters import ADAPTERS
from app.jobs_queue import JobFailed, JobsQueue

EPISODE_LABEL = "Show (2020) - S01E02 - Pilot"


def test_publish_fills_ids_title_and_message_from_the_media(media_records, emitted):
    publisher.publish("subtitle.downloaded", "episode", 42, video_path="/tv/show/ep.mkv", message="Done.")
    publisher.publish("subtitle.deleted", "movie", 5, video_path="/movies/m.mkv", message="Gone.")

    episode, movie = emitted
    assert (episode.media_type, episode.series_id, episode.episode_id, episode.radarr_id) == ("episode", 7, 42, None)
    assert (episode.title, episode.message) == (EPISODE_LABEL, f"{EPISODE_LABEL} : Done.")
    assert (episode.directory, episode.manual) == ("/tv/show", False)
    assert (movie.media_type, movie.radarr_id, movie.title) == ("movie", 5, "Film (2019)")
    assert movie.message == "Film (2019) : Gone."


def test_publish_accepts_series_as_the_episode_media_type(media_records, emitted):
    publisher.publish("subtitle.modified", "series", 42)

    assert (emitted[0].media_type, emitted[0].episode_id) == ("episode", 42)


def test_publish_still_emits_with_the_ids_when_the_media_cannot_be_read(monkeypatch, emitted):
    monkeypatch.setattr(publisher, "_load_media", lambda *_a: 1 / 0)

    publisher.publish("subtitle.downloaded", "movie", 5, message="Done.")

    assert (emitted[0].radarr_id, emitted[0].title, emitted[0].message) == (5, None, "Done.")


@pytest.mark.parametrize("broken", ["event", "emit"])
def test_publish_never_raises_into_the_caller(monkeypatch, emitted, broken):
    if broken == "emit":
        monkeypatch.setattr(delivery, "emit", lambda event: 1 / 0)

    publisher.publish("not.an.event" if broken == "event" else "subtitle.downloaded", "movie", 5)

    assert emitted == []


def test_manual_is_part_of_the_payload(emitted):
    publisher.publish("subtitle.uploaded", "movie", 5, manual=True)

    assert emitted[0].payload()["manual"] is True
    assert Event("subtitle.uploaded").payload()["manual"] is False


@pytest.fixture
def db(memory_session, monkeypatch):
    monkeypatch.setattr(repository, "database", memory_session)
    monkeypatch.setattr(migration, "database", memory_session)
    return memory_session


@pytest.mark.parametrize("kind, skipped", [("apprise", True), ("webhook", True), ("autoscan", False)])
def test_skip_manual_drops_manual_events_only_for_message_kinds(db, monkeypatch, kind, skipped):
    received = []
    monkeypatch.setattr(ADAPTERS[kind], "send", lambda config, event: received.append(event.manual))
    repository.create_destination(kind, "d", {"url": "http://host", "skip_manual": True}, ["subtitle.downloaded"])

    for manual in (True, False):
        deliver(Event("subtitle.downloaded", manual=manual, video_path="/m/a.mkv"))

    assert received == ([False] if skipped else [True, False])


@pytest.mark.parametrize("kind", ["apprise", "webhook"])
def test_without_skip_manual_a_message_kind_receives_manual_events(db, monkeypatch, kind):
    received = []
    monkeypatch.setattr(ADAPTERS[kind], "send", lambda config, event: received.append(event.manual))
    repository.create_destination(kind, "d", {"url": "http://host"}, ["subtitle.downloaded"])

    deliver(Event("subtitle.downloaded", manual=True))

    assert received == [True]


@pytest.mark.parametrize("kind", ["apprise", "webhook"])
def test_skip_manual_must_be_a_boolean(db, kind):
    with pytest.raises(ValueError):
        repository.create_destination(kind, "d", {"url": "http://host", "skip_manual": "yes"}, [])
    assert repository.list_destinations() == []


@pytest.fixture
def legacy(db, monkeypatch):
    """Legacy notifier rows and options; the configuration file is not written."""
    written = []
    monkeypatch.setattr(migration, "write_config", lambda: written.append(True))
    for key, value in (("notifications_migrated", False), ("dont_notify_manual_actions", True),
                       ("notify_if_nothing_is_missing_for_signalr_event", False)):
        monkeypatch.setitem(settings.general, key, value)
    for name, enabled, url in (("Discord", 1, "discord://id/token"), ("Slack", 0, "slack://a/b/c"),
                               ("Email", 1, None), ("Gotify", 1, "")):
        db.add(TableSettingsNotifier(name=name, enabled=enabled, url=url))
    db.commit()

    def rows():
        return sorted((r.name, r.enabled, r.url) for r in db.query(TableSettingsNotifier).all())

    return SimpleNamespace(written=written, rows=rows)


@pytest.mark.parametrize("nothing_missing", [False, True])
def test_migration_turns_enabled_rows_with_a_url_into_apprise_destinations(legacy, monkeypatch, nothing_missing):
    monkeypatch.setitem(settings.general, "notify_if_nothing_is_missing_for_signalr_event", nothing_missing)
    before = legacy.rows()

    migration.migrate_legacy_notifiers()

    [destination] = repository.list_destinations()
    assert (destination["kind"], destination["name"], destination["enabled"]) == ("apprise", "Discord", True)
    assert destination["config"] == {"url": "discord://id/token", "skip_manual": True}
    assert destination["events"] == ["subtitle.downloaded", "subtitle.upgraded", "subtitle.uploaded",
                                     "subtitle.extracted"] + (["import.nothing_missing"] if nothing_missing else [])
    assert settings.general.notifications_migrated is True and legacy.written == [True]
    assert legacy.rows() == before


def test_a_migrated_destination_gets_the_message_text_of_the_legacy_services(legacy, media_records, monkeypatch):
    bodies = []
    monkeypatch.setattr("app.events.adapters.Apprise", lambda **_kw: SimpleNamespace(
        add=lambda url: True, notify=lambda title=None, body=None: bodies.append(body) or True))
    monkeypatch.setattr(delivery, "emit", deliver)
    migration.migrate_legacy_notifiers()

    publisher.publish("subtitle.downloaded", "episode", 42, message="English subtitles downloaded from x.")
    publisher.publish("subtitle.upgraded", "movie", 5, message="English subtitles upgraded from x.")
    publisher.publish("subtitle.uploaded", "movie", 5, message="Uploaded.", manual=True)  # "silent for manual" was on

    assert bodies == [f"{EPISODE_LABEL} : English subtitles downloaded from x.",
                      "Film (2019) : English subtitles upgraded from x."]


def test_migration_runs_once_and_a_deleted_destination_stays_deleted(legacy):
    migration.migrate_legacy_notifiers()
    migration.migrate_legacy_notifiers()
    assert len(repository.list_destinations()) == 1

    repository.delete_destination(repository.list_destinations()[0]["id"])
    migration.migrate_legacy_notifiers()

    assert repository.list_destinations() == []


def test_migration_interrupted_before_the_marker_does_not_duplicate(legacy):
    migration.migrate_legacy_notifiers()
    settings.general.notifications_migrated = False

    migration.migrate_legacy_notifiers()

    assert len(repository.list_destinations()) == 1


def test_the_migration_marker_is_not_writable_from_the_settings_page():
    assert app_config.settings.general.notifications_migrated in (True, False)
    before = settings.general.notifications_migrated

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(app_config, "write_config", lambda: None)
        app_config.save_settings([("settings-general-notifications_migrated", [str(not before).lower()])])

    assert settings.general.notifications_migrated == before


def test_service_unavailable_is_sent_once_until_the_service_works_again(emitted):
    services.mark_unavailable("provider", "opensubtitles", "TooManyRequests")
    services.mark_unavailable("provider", "opensubtitles", "TooManyRequests")

    [event] = emitted
    assert (event.name, event.service) == ("service.unavailable", "opensubtitles")
    assert event.extra == {"kind": "provider", "reason": "TooManyRequests"}
    assert event.message == "opensubtitles is unavailable: TooManyRequests."
    [state] = services.unavailable()
    assert (state["kind"], state["service"], state["reason"]) == ("provider", "opensubtitles", "TooManyRequests")

    # an expired throttle is not a proof that it works
    services.mark_expired("provider", "opensubtitles")
    assert services.unavailable() == []
    services.mark_unavailable("provider", "opensubtitles", "TooManyRequests")
    assert len(emitted) == 1 and len(services.unavailable()) == 1

    services.mark_available("provider", "opensubtitles")
    assert services.unavailable() == []
    services.mark_unavailable("provider", "opensubtitles", "APIThrottled")
    assert [e.name for e in emitted] == ["service.unavailable"] * 2


def test_the_reason_of_a_service_never_carries_a_url_or_a_key(emitted):
    services.mark_unavailable("translator", "openai_compatible",
                              "401 for url: https://user:pw@api.host/v1/x?api_key=s3cret token=abc")

    assert "s3cret" not in emitted[0].message and "pw" not in emitted[0].message and "abc" not in emitted[0].message
    assert "s3cret" not in str(services.unavailable())


@pytest.mark.parametrize("error, unreachable", [
    (requests.ConnectionError(), True), (requests.Timeout(), True), (TimeoutError(), True),
    (RuntimeError("Groq answered HTTP 429"), True), (RuntimeError("bad output"), False), (ValueError(), False)])
def test_unreachable_services_are_told_apart(error, unreachable):
    assert services.is_unreachable(error) is unreachable


def test_a_wrapped_connection_error_is_unreachable():
    try:
        try:
            raise requests.ConnectionError()
        except requests.ConnectionError:
            raise RuntimeError("translation failed") from None
    except RuntimeError as error:
        assert services.is_unreachable(error)


@pytest.mark.parametrize("error, text", [
    (requests.ConnectTimeout("s3cret"), "Timed out connecting to host.local:8443"),
    (requests.ReadTimeout("s3cret"), "Timed out waiting for host.local:8443"),
    (requests.ConnectionError("s3cret"), "Cannot connect to host.local:8443"),
    (requests.HTTPError("s3cret", response=SimpleNamespace(status_code=404)), "host.local:8443 answered HTTP 404"),
    (RuntimeError("s3cret"), "RuntimeError while sending to host.local:8443")])
def test_a_failed_delivery_says_what_failed_and_where_without_secrets(db, monkeypatch, caplog, error, text):
    def send(config, event):
        raise error

    monkeypatch.setattr(ADAPTERS["webhook"], "send", send)
    config = {"url": "https://user:s3cret@host.local:8443/hook/s3cret?token=s3cret"}
    repository.create_destination("webhook", "hook", config, ["subtitle.downloaded"])

    with caplog.at_level(logging.DEBUG):
        deliver(Event("subtitle.downloaded"))

    assert delivery.send_test("webhook", config, "subtitle.downloaded") == text
    assert text in caplog.text and "s3cret" not in caplog.text


@pytest.mark.parametrize("url, target", [
    ("json://user:s3cret@host.local/s3cret", "host.local:80"), ("jsons://host.local/x", "host.local:443"),
    ("discord://s3cretid/s3crettoken", "the discord service")])
def test_an_apprise_failure_never_shows_a_token_as_a_host(monkeypatch, url, target):
    monkeypatch.setattr("app.events.adapters.Apprise",
                        lambda **_kw: SimpleNamespace(add=lambda u: True, notify=lambda **_k: False))

    assert delivery.send_test("apprise", {"url": url}, "subtitle.downloaded") == \
        f"Apprise could not deliver the notification ({target})"


def run_queue(queue):
    while queue.jobs_pending_queue:
        queue._run_job(job_instance=queue._reserve_next_runnable_job(), reserved=True)


def work(job_id=None, fail=False):
    if fail:
        raise JobFailed("no")


def feed(queue, name, lane="search", **kwargs):
    return queue.feed_jobs_pending_queue(name, __name__, "work", kwargs={**kwargs}, queue_lane=lane)


@pytest.fixture
def queue(monkeypatch):
    monkeypatch.setattr("app.jobs_queue.event_stream", lambda **_kw: None)
    return JobsQueue()


def test_queue_finished_is_sent_once_when_the_last_flow_job_ends(queue, emitted):
    feed(queue, "a", fail=False)
    feed(queue, "b", lane="translate", fail=True)
    feed(queue, "c", lane=None)

    queue._run_job(job_instance=queue._reserve_next_runnable_job(), reserved=True)  # the job without a lane
    assert emitted == []
    run_queue(queue)

    [event] = emitted
    assert (event.name, event.extra) == ("queue.finished", {"finished": 1, "failed": 1, "cancelled": 0})

    feed(queue, "d")
    run_queue(queue)
    assert emitted[1].extra == {"finished": 1, "failed": 0, "cancelled": 0}


def test_queue_finished_waits_for_the_job_a_step_handed_off_to(queue, emitted, monkeypatch):
    def hand_off(job_id=None):
        feed(queue, "next", lane="translate")

    monkeypatch.setitem(globals(), "hand_off", hand_off)
    queue.feed_jobs_pending_queue("first", __name__, "hand_off", queue_lane="search")

    queue._run_job(job_instance=queue._reserve_next_runnable_job(), reserved=True)
    assert emitted == []
    run_queue(queue)

    assert [e.extra for e in emitted] == [{"finished": 2, "failed": 0, "cancelled": 0}]


def test_queue_finished_counts_when_the_rest_of_the_queue_is_removed(queue, emitted):
    feed(queue, "a")
    second = feed(queue, "b", fail=True)
    queue._run_job(job_instance=queue._reserve_next_runnable_job(), reserved=True)

    queue.remove_job_from_pending_queue(second)

    assert [e.extra for e in emitted] == [{"finished": 1, "failed": 0, "cancelled": 1}]


def test_queue_finished_is_sent_when_every_pending_job_is_removed(queue, emitted):
    feed(queue, "a")
    queue.empty_jobs_queue("pending")

    assert [e.extra for e in emitted] == [{"finished": 0, "failed": 0, "cancelled": 1}]
