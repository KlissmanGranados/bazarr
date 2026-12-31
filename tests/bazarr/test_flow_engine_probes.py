"""Independent probes of the flow engine (T5a)."""
import pytest
import requests

from subtitles.tools import pipeline

from test_flow_engine import flow, queue  # noqa: F401  (pytest fixtures)


def _drain(queue):
    while queue.jobs_pending_queue:
        job = queue._reserve_next_runnable_job()
        queue._run_job(job_instance=job, reserved=True)


# S3, D2: a step that cannot produce the subtitle, failing included, never ends the flow
def test_audio_engine_error_still_runs_the_following_steps(flow, queue, monkeypatch):
    def down(**_kwargs):
        raise requests.exceptions.ConnectionError('engine down')

    monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', down)
    monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    flow.configure(obtain=['audio', 'existing', 'search'])
    flow.online = {'es'}

    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    _drain(queue)

    assert flow.online_calls == ['es']
    assert len(queue.jobs_failed_queue) == 1


# S3, D2: a step waiting for another one runs after it
def test_a_step_dependency_reorders_the_run(flow):
    flow.configure(disabled=["translate"], search=["audio"])
    flow.monkeypatch.setattr(pipeline, '_audio_languages', lambda _metadata: [])
    flow.transcription = (None, None)

    flow.run()

    assert [c[0] for c in flow.calls][:2] == ['transcribe', 'online']


# S4: only the sync of the file the step consumes holds it
def test_a_sync_of_another_file_does_not_hold_the_translation(flow, queue):
    flow.write('en.srt')
    flow.monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    search = queue._reserve_next_runnable_job()
    queue.feed_jobs_pending_queue('Syncing', 'subtitles.sync', 'sync_subtitles', kwargs={'srt_path': '/x/other.srt'})
    pipeline.run_pipeline_search_stage(**search.kwargs, job_id=search.job_id)
    queue.jobs_running_queue.remove(search)

    assert queue._reserve_next_runnable_job().is_sync
    assert queue._reserve_next_runnable_job().queue_lane == 'translate'


# S20: the first enabled step of a group waits for nothing
def test_translate_first_does_not_wait_for_a_sync(flow, queue):
    source = flow.write('en.srt')
    flow.configure(process=['translate', 'sync', 'fixes'], translate=['sync'])
    flow.monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    lookup = queue._reserve_next_runnable_job()
    queue.feed_jobs_pending_queue('Syncing', 'subtitles.sync', 'sync_subtitles', kwargs={'srt_path': source})
    pipeline.run_pipeline_search_stage(**lookup.kwargs, job_id=lookup.job_id)
    queue.jobs_running_queue.remove(lookup)

    assert queue._reserve_next_runnable_job().is_sync
    assert queue._reserve_next_runnable_job().queue_lane == 'translate'


# S3, D3: one flow job per media; removing the pending stage frees it
def test_removing_the_pending_stage_frees_the_media(flow, queue):
    flow.write('en.srt')
    flow.monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    assert pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    search = queue._reserve_next_runnable_job()
    assert pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es']) is False
    pipeline.run_pipeline_search_stage(**search.kwargs, job_id=search.job_id)
    queue.jobs_running_queue.remove(search)
    assert pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es']) is False

    assert queue.remove_job_from_pending_queue(queue.jobs_pending_queue[0].job_id)

    assert pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
