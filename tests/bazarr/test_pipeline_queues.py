# coding=utf-8

import pytest

from app.config import settings
from app.jobs_queue import JobsQueue


def _make_queue(monkeypatch, concurrent_jobs=5):
    monkeypatch.setitem(settings.general, 'concurrent_jobs', concurrent_jobs)
    monkeypatch.setattr('app.jobs_queue.event_stream', lambda **_kw: None)
    return JobsQueue()


def test_lane_priority_order_search_before_translate_before_whisper(monkeypatch):
    q = _make_queue(monkeypatch, concurrent_jobs=1)

    w_id = q.feed_jobs_pending_queue('[Whisper] Ep 1', 'm', 'f1', queue_lane='whisper', media_key=('episode', 1))
    t_id = q.feed_jobs_pending_queue('[Translate] Ep 2', 'm', 'f2', queue_lane='translate', media_key=('episode', 2))
    s_id = q.feed_jobs_pending_queue('[Search] Ep 3', 'm', 'f3', queue_lane='search', media_key=('episode', 3))

    assert all(isinstance(x, int) for x in (w_id, t_id, s_id))

    first = q._reserve_next_runnable_job()
    assert first.job_id == s_id
    q.jobs_running_queue.remove(first)

    second = q._reserve_next_runnable_job()
    assert second.job_id == t_id
    q.jobs_running_queue.remove(second)

    third = q._reserve_next_runnable_job()
    assert third.job_id == w_id


def test_lane_concurrency_limits_search_2_translate_1_whisper_1(monkeypatch):
    q = _make_queue(monkeypatch, concurrent_jobs=6)

    s1 = q.feed_jobs_pending_queue('[Search] 1', 'm', 's1', queue_lane='search', media_key=('episode', 1))
    s2 = q.feed_jobs_pending_queue('[Search] 2', 'm', 's2', queue_lane='search', media_key=('episode', 2))
    s3 = q.feed_jobs_pending_queue('[Search] 3', 'm', 's3', queue_lane='search', media_key=('episode', 3))
    t1 = q.feed_jobs_pending_queue('[Translate] 4', 'm', 't1', queue_lane='translate', media_key=('episode', 4))
    t2 = q.feed_jobs_pending_queue('[Translate] 5', 'm', 't2', queue_lane='translate', media_key=('episode', 5))
    w1 = q.feed_jobs_pending_queue('[Whisper] 6', 'm', 'w1', queue_lane='whisper', media_key=('episode', 6))
    w2 = q.feed_jobs_pending_queue('[Whisper] 7', 'm', 'w2', queue_lane='whisper', media_key=('episode', 7))

    r1 = q._reserve_next_runnable_job()
    r2 = q._reserve_next_runnable_job()
    r3 = q._reserve_next_runnable_job()
    r4 = q._reserve_next_runnable_job()
    r5 = q._reserve_next_runnable_job()

    assert [r1.job_id, r2.job_id] == [s1, s2]
    # 3rd search is blocked (max 2), so translate (1) and whisper (1) run next
    assert r3.job_id == t1
    assert r4.job_id == w1
    # All 3 lanes are now at capacity (search=2, translate=1, whisper=1)
    assert r5 is None

    # Releasing one search slot unblocks s3
    q.jobs_running_queue.remove(r1)
    r6 = q._reserve_next_runnable_job()
    assert r6.job_id == s3

    # Releasing translate slot unblocks t2; releasing whisper slot unblocks w2
    q.jobs_running_queue.remove(r3)
    assert q._reserve_next_runnable_job().job_id == t2
    q.jobs_running_queue.remove(r4)
    assert q._reserve_next_runnable_job().job_id == w2


def test_media_key_deduplication_and_stage_handoff(monkeypatch):
    q = _make_queue(monkeypatch, concurrent_jobs=4)

    s_id = q.feed_jobs_pending_queue('[Search] Ep 10', 'm', 'stage_search', queue_lane='search', media_key=('episode', 10))
    assert isinstance(s_id, int)

    # Duplicate media_key in another lane is rejected while pending
    assert q.feed_jobs_pending_queue('[Whisper] Ep 10', 'm', 'stage_whisper', queue_lane='whisper', media_key=('episode', 10)) is False

    # Move search job to running
    running = q._reserve_next_runnable_job()
    assert running.job_id == s_id

    # Unrelated caller cannot enqueue another stage for ('episode', 10)
    assert q.feed_jobs_pending_queue('[Translate] Ep 10', 'm', 'stage_translate', queue_lane='translate', media_key=('episode', 10)) is False

    # Handoff from the running job itself succeeds, but waits in pending until running finishes
    t_id = q.feed_jobs_pending_queue(
        '[Translate] Ep 10',
        'm',
        'stage_translate',
        queue_lane='translate',
        media_key=('episode', 10),
        allow_handoff_from_job_id=s_id,
    )
    assert isinstance(t_id, int)
    assert q._reserve_next_runnable_job() is None

    # Once search job exits running queue, translate stage becomes runnable
    q.jobs_running_queue.remove(running)
    next_job = q._reserve_next_runnable_job()
    assert next_job.job_id == t_id


def test_two_jobs_of_one_media_have_their_own_slot_but_never_run_together(monkeypatch):
    q = _make_queue(monkeypatch)

    upgrade_id = q.feed_jobs_pending_queue('[Search] Upgrade Ep 10', 'm', 'upgrade', queue_lane='search',
                                           media_key=('episode', 10, 'upgrade'))
    flow_id = q.feed_jobs_pending_queue('[Search] Ep 10', 'm', 'flow', queue_lane='search', media_key=('episode', 10))
    assert isinstance(upgrade_id, int) and isinstance(flow_id, int)

    first = q._reserve_next_runnable_job()
    assert first.job_id == flow_id
    assert q._reserve_next_runnable_job() is None

    q.jobs_running_queue.remove(first)
    assert q._reserve_next_runnable_job().job_id == upgrade_id


def test_a_job_with_its_own_slot_lets_the_other_jobs_of_its_lane_go_first(monkeypatch):
    q = _make_queue(monkeypatch, concurrent_jobs=1)
    upgrades = [q.feed_jobs_pending_queue(f'[Search] Upgrade Ep {n}', 'm', f'upgrade{n}', queue_lane='search',
                                          media_key=('episode', n, 'upgrade')) for n in (1, 2)]
    translation = q.feed_jobs_pending_queue('[Translate] Ep 3', 'm', 'translate', queue_lane='translate',
                                            media_key=('episode', 3))
    search = q.feed_jobs_pending_queue('[Search] Ep 4', 'm', 'search', queue_lane='search', media_key=('episode', 4))

    order = []
    while (job := q._reserve_next_runnable_job()) is not None:
        order.append(job.job_id)
        q.jobs_running_queue.remove(job)

    assert order == [search, *upgrades, translation]


def test_a_job_with_its_own_slot_waits_for_every_pending_job_of_its_media(monkeypatch):
    q = _make_queue(monkeypatch, concurrent_jobs=1)
    upgrade = q.feed_jobs_pending_queue('[Search] Upgrade Ep 10', 'm', 'upgrade', queue_lane='search',
                                        media_key=('episode', 10, 'upgrade'))
    other = q.feed_jobs_pending_queue('[Search] Upgrade Ep 11', 'm', 'other', queue_lane='search',
                                      media_key=('episode', 11, 'upgrade'))
    # The next step of the flow of episode 10: it may translate the file the upgrade replaces
    translation = q.feed_jobs_pending_queue('[Translate] Ep 10', 'm', 'translate', queue_lane='translate',
                                            media_key=('episode', 10))

    order = []
    while (job := q._reserve_next_runnable_job()) is not None:
        order.append(job.job_id)
        q.jobs_running_queue.remove(job)

    assert order == [other, translation, upgrade]


def test_a_job_is_not_queued_while_the_key_that_blocks_it_is_active(monkeypatch):
    q = _make_queue(monkeypatch)
    q.feed_jobs_pending_queue('[Search] Ep 10', 'm', 'flow', queue_lane='search', media_key=('episode', 10))

    def upgrade(media_id):
        return q.feed_jobs_pending_queue(f'[Search] Upgrade Ep {media_id}', 'm', f'upgrade{media_id}',
                                         queue_lane='search', media_key=('episode', media_id, 'upgrade'),
                                         blocked_by_media_key=('episode', media_id))

    assert upgrade(10) is False
    assert isinstance(upgrade(11), int)

    running = q._reserve_next_runnable_job()
    assert running.media_key == ('episode', 10)
    assert upgrade(10) is False  # still blocked while that job runs

    q.jobs_running_queue.remove(running)
    assert isinstance(upgrade(10), int)


def _sync_job(q, path):
    return q.feed_jobs_pending_queue(f'Syncing {path}', 'subtitles.sync', 'sync_subtitles', kwargs={'srt_path': path})


def _translate_job(q, path, key='source_path', media_id=1):
    return q.feed_jobs_pending_queue('[Translate] Ep', 'm', 'translate', kwargs={key: path}, queue_lane='translate',
                                     media_key=('episode', media_id))


@pytest.mark.parametrize('key', ['source_path', 'source_srt_file'])
def test_translation_waits_until_its_source_is_synced(monkeypatch, key):
    monkeypatch.setitem(settings.subsync, 'concurrent_syncs', 1)
    q = _make_queue(monkeypatch)
    other_sync = _sync_job(q, '/x/other.en.srt')
    sync = _sync_job(q, '/x/V.en.srt')
    translate = _translate_job(q, '/x/V.en.srt', key)

    running_other = q._reserve_next_runnable_job()
    assert running_other.job_id == other_sync
    # its sync is still pending because only one sync runs at a time
    assert q._reserve_next_runnable_job() is None

    q.jobs_running_queue.remove(running_other)
    running_sync = q._reserve_next_runnable_job()
    assert running_sync.job_id == sync
    assert q._reserve_next_runnable_job() is None

    # finished, failed and canceled syncs all leave the running queue
    q.jobs_running_queue.remove(running_sync)
    assert q._reserve_next_runnable_job().job_id == translate


def test_waiting_translation_does_not_block_other_translations(monkeypatch):
    q = _make_queue(monkeypatch)
    sync = _sync_job(q, '/x/V.en.srt')
    _translate_job(q, '/x/V.en.srt')
    free = _translate_job(q, '/x/W.en.srt', media_id=2)

    assert q._reserve_next_runnable_job().job_id == sync
    assert q._reserve_next_runnable_job().job_id == free


def test_sync_queued_from_a_function_is_recognized(monkeypatch):
    from subtitles import sync as sync_module

    q = _make_queue(monkeypatch)
    monkeypatch.setitem(settings.subsync, 'use_subsync', True)
    monkeypatch.setattr(sync_module, 'jobs_queue', q)
    sync_module.sync_subtitles(video_path='/x/V.mkv', srt_path='/x/V.en.srt', srt_lang='en', forced=False, hi=False,
                               percent_score=80, sonarr_episode_id=1)
    _translate_job(q, '/x/V.en.srt')

    assert q._reserve_next_runnable_job().is_sync
    assert q._reserve_next_runnable_job() is None
