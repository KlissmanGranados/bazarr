# -*- coding: utf-8 -*-
"""Jobs carry their queue lane and subtitle flow step, both in the API and in the socket events."""
import pytest

from app import jobs_queue as jobs_queue_module

BASE = "/api/system/jobs"


@pytest.fixture
def events(monkeypatch):
    sent = []
    monkeypatch.setattr(jobs_queue_module, "event_stream", lambda **kwargs: sent.append(kwargs))
    return sent


@pytest.fixture
def queue(events, monkeypatch):
    queue = jobs_queue_module.JobsQueue()
    from api.system import jobs as jobs_api
    monkeypatch.setattr(jobs_api, "jobs_queue", queue)
    return queue


def _add(queue, name, **kwargs):
    return queue.feed_jobs_pending_queue(job_name=name, module="sonarr.sync.series", func="update_series",
                                         kwargs={"name": name}, **kwargs)


def _lane_and_step(payload):
    return payload["queue_lane"], payload["flow_step"]


def test_api_returns_lane_and_step(api_client, api_key, queue):
    _add(queue, "flow", queue_lane="search", flow_step="existing")
    _add(queue, "other")

    response = api_client.get(BASE, headers={"X-API-KEY": api_key})

    assert [_lane_and_step(job) for job in response.get_json()["data"]] == [("search", "existing"), (None, None)]


@pytest.mark.parametrize("lane, step", [("translate", "translate"), (None, None)])
def test_events_carry_lane_and_step(queue, events, lane, step):
    job_id = _add(queue, "job", queue_lane=lane, flow_step=step)
    _add(queue, "second")
    queue.move_job_in_pending_queue(job_id, "bottom")
    queue.update_job_name(job_id, "renamed")
    job = next(job for job in queue.jobs_pending_queue if job.job_id == job_id)
    queue.jobs_pending_queue.remove(job)
    queue.jobs_running_queue.append(job)
    queue.update_job_progress(job_id, progress_value=1, progress_max=2)
    queue.update_job_progress_status(job_id, is_progress=True)

    payloads = [event["payload"] for event in events if event["payload"]["job_id"] == job_id]

    assert len(payloads) == 5
    assert {_lane_and_step(payload) for payload in payloads} == {(lane, step)}


def test_run_events_carry_lane_and_step(queue, events, monkeypatch):
    class Module:
        @staticmethod
        def update_series(**kwargs):
            return None

    monkeypatch.setattr(jobs_queue_module.importlib, "import_module", lambda name: Module)
    _add(queue, "job", queue_lane="whisper", flow_step="audio")
    events.clear()

    queue._run_job()

    assert [(event["payload"]["status"], _lane_and_step(event["payload"])) for event in events] == [
        ("running", ("whisper", "audio")), ("completed", ("whisper", "audio"))]
