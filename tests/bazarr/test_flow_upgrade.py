# coding=utf-8
"""Upgrades go through the flow: the upgrade task decides what, the flow's search step does it."""
import logging
from types import SimpleNamespace
from unittest import mock

import pytest
from subzero.language import Language

from app.config import settings
from app.jobs_queue import JobCanceled, JobsQueue
from subtitles import download, upgrade
from subtitles.tools import pipeline, pipeline_status

OLD = b'old subtitle'
NEW = b'better subtitle'


class Upgrade:
    """One episode or movie with a subtitle on disk; runs the upgrade task and then the flow jobs it queued."""

    def __init__(self, monkeypatch, tmp_path, media_type):
        self.monkeypatch = monkeypatch
        self.media_type = media_type
        self.media_id = 5 if media_type == 'episode' else 7
        self.video = tmp_path / 'Show - S01E02.mkv'
        self.video.write_bytes(b'video')
        self.previous = tmp_path / 'Show - S01E02.es.srt'
        self.previous.write_bytes(OLD)
        self.written = tmp_path / 'Show - S01E02.es.ass'  # what a better subtitle is saved as
        self.better = False
        self.searches, self.history, self.stored, self.notified, self.events, self.attempts = [], [], [], [], [], []
        self.queue = JobsQueue()

        for key, value in (('upgrade_subs', True), ('use_sonarr', media_type == 'episode'),
                           ('use_radarr', media_type == 'movie'), ('minimum_score', 90), ('minimum_score_movie', 70),
                           ('enabled_providers', ['opensubtitlescom']), ('chmod_enabled', False),
                           ('subzero_mods', '')):
            monkeypatch.setitem(settings.general, key, value)
        monkeypatch.setitem(settings.embeddedsubtitles, 'prefer_embedded', False)
        self.configure()

        metadata = SimpleNamespace(title='Show', season=1, episode=2, path=str(self.video), sonarrSeriesId=3,
                                   audio_language="['Japanese']")
        monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, str(self.video), 'Show'))
        monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
        monkeypatch.setattr(pipeline, '_load_search_fields', lambda _t, _id: pytest.fail('upgrade reloaded fields'))
        monkeypatch.setattr(pipeline, 'jobs_queue', self.queue)
        monkeypatch.setattr(pipeline, 'translate_subtitles_file', lambda **_kw: pytest.fail('translated'))
        monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda *_a, **_kw: pytest.fail('existing'))
        monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', lambda **_kw: pytest.fail('audio'))

        selection = mock.MagicMock()
        selection.execute.return_value.all.side_effect = lambda: self.rows
        monkeypatch.setattr(upgrade, 'database', selection)
        monkeypatch.setattr(upgrade, '_language_still_desired', lambda *_a: True)
        monkeypatch.setattr(upgrade, '_is_hi_required', lambda *_a: True)
        monkeypatch.setattr(upgrade, 'get_upgradable_episode_subtitles', lambda: self.upgradable)
        monkeypatch.setattr(upgrade, 'get_upgradable_movies_subtitles', lambda: self.upgradable)
        monkeypatch.setattr(upgrade, 'get_audio_profile_languages', lambda _a: [{'name': 'Japanese'}])
        monkeypatch.setattr(upgrade, 'get_providers', lambda: ['opensubtitlescom'])
        monkeypatch.setattr(upgrade.path_mappings, 'path_replace', lambda path: path)
        monkeypatch.setattr(upgrade.path_mappings, 'path_replace_movie', lambda path: path)
        task_queue = mock.MagicMock()
        task_queue.get_job.return_value.cancel_event.is_set.return_value = False
        task_queue.add_job_from_function.side_effect = self._run_selection
        monkeypatch.setattr(upgrade, 'jobs_queue', task_queue)

        monkeypatch.setattr('sonarr.history.history_log', lambda *a, **kw: self.history.append((a, kw)))
        monkeypatch.setattr('radarr.history.history_log_movie', lambda *a, **kw: self.history.append((a, kw)))
        monkeypatch.setattr('subtitles.indexer.series.store_subtitles', self.stored.append)
        monkeypatch.setattr('subtitles.indexer.movies.store_subtitles_movie', self.stored.append)
        monkeypatch.setattr('app.notifier.send_notifications', lambda *a: self.notified.append(a))
        monkeypatch.setattr('app.notifier.send_notifications_movie', lambda *a: self.notified.append(a))
        monkeypatch.setattr('app.event_handler.event_stream', lambda **kw: self.events.append(kw['type']))
        monkeypatch.setattr('app.database.database',
                            mock.MagicMock(**{'execute.return_value.first.return_value':
                                              SimpleNamespace(sonarrSeriesId=3)}))
        monkeypatch.setattr('subtitles.wanted_state.record_failed_subtitle_attempts',
                            lambda *a: self.attempts.append(a))
        self.rows = [self.row()]
        self.upgradable = {10: None}

    def configure(self, disabled=()):
        self.monkeypatch.setitem(settings.flow, 'order', ['existing', 'search', 'translate', 'audio'])
        for step in ('existing', 'search', 'translate', 'audio'):
            self.monkeypatch.setitem(settings.flow, f'{step}_enabled', step not in disabled)

    def row(self, **overrides):
        values = dict(id=10, language='es', audio_language="['Japanese']", video_path=str(self.video),
                      path=str(self.video), sceneName='Show.S01E02', score=50, score_out_of=120, profileId=4,
                      subtitles_path=str(self.previous), external_subtitles=str(self.previous))
        if self.media_type == 'episode':
            values.update(seriesTitle='Show', season=1, episode=2, title='Pilot', sonarrEpisodeId=5,
                          sonarrSeriesId=3)
        else:
            values.update(title='Show', radarrId=7)
        values.update(overrides)
        return SimpleNamespace(**values)

    def _run_selection(self, *_args, **_kwargs):
        runner = upgrade.upgrade_episodes_subtitles if self.media_type == 'episode' \
            else upgrade.upgrade_movies_subtitles
        runner(job_id='selection')

    @property
    def jobs(self):
        return list(self.queue.jobs_pending_queue)

    def run_jobs(self):
        return [getattr(pipeline, job.func)(**job.kwargs, job_id=job.job_id) for job in self.jobs]

    def fake_providers(self):
        """Run the real generate_subtitles with a provider that has a better subtitle only when ``better`` is set."""
        video = mock.MagicMock(original_path=str(self.video))  # hashable, as providers key results by video
        subtitle = SimpleNamespace(language=Language('spa'), storage_path=str(self.written), matches=set(),
                                   format='ass', mods=None)
        patch = self.monkeypatch.setattr
        patch('subtitles.pool._update_pool', lambda *_a: False)
        patch(download, 'get_profiles_list', lambda **_kw: {'originalFormat': False, 'items': []})
        patch(download, '_get_pool_excluding', lambda *_a: SimpleNamespace(providers=['opensubtitlescom']))

        def language_objects(languages, language_items_by_object=None):
            if language_items_by_object is not None:
                language_items_by_object[Language('spa')] = languages[0]
            return [Language('spa')]

        patch(download, '_get_language_obj', language_objects)
        patch(download, '_set_forced_providers', lambda **_kw: None)
        patch(download, '_get_scores', lambda *_a: (0, 120, {}))
        patch(download, 'get_video', lambda *_a, **_kw: video)
        patch(download, 'get_target_folder', lambda *_a: None)
        patch(download, 'subliminal', mock.MagicMock())

        def search(**kwargs):
            self.searches.append(kwargs['min_score'])
            return {video: [subtitle] if self.better else []}

        def save(*_a, **_kw):
            self.written.write_bytes(NEW)
            return [subtitle]

        patch(download, 'download_best_subtitles', search)
        patch(download, 'save_subtitles', save)
        patch(download, 'process_subtitle',
              lambda **kw: SimpleNamespace(message='upgraded', subs_path=str(self.written), is_upgrade=kw['is_upgrade']))


@pytest.fixture(params=['episode', 'movie'])
def media(request, monkeypatch, tmp_path):
    pipeline_status.clear_stage_outcomes()
    return Upgrade(monkeypatch, tmp_path, request.param)


def test_an_upgradable_subtitle_enqueues_a_flow_search_job(media):
    media.rows = [media.row(language='es:hi')]

    upgrade.upgrade_subtitles()

    [job] = media.jobs
    assert (job.module, job.func) == ('subtitles.tools.pipeline', 'run_pipeline_search_stage')
    assert (job.queue_lane, job.flow_step) == ('search', 'search')
    assert job.media_key == (media.media_type, media.media_id, 'upgrade')
    assert job.job_name.startswith('[Search] Upgrade ') and job.job_name.endswith('(es:hi)')
    assert job.kwargs['trigger'] == 'upgrade'
    assert job.kwargs['target_languages'] == ['es:hi']
    [entry] = job.kwargs['upgrades']
    assert entry['target'] == 'es:hi'
    assert entry['minimum_score'] == (108 if media.media_type == 'episode' else 84)
    assert entry['previous_subtitles_path'] == str(media.previous)
    assert entry['upgraded_from_id'] == 10


@pytest.mark.parametrize('language, flags', [('es', ('False', 'False')), ('es:hi', ('True', 'False')),
                                             ('es:forced', ('False', 'True'))])
def test_the_search_step_passes_the_upgrade_to_the_providers(media, monkeypatch, language, flags):
    calls = []
    monkeypatch.setattr(download, 'generate_subtitles',
                        lambda *a, **kw: calls.append((a, kw)) or iter(()))
    media.rows = [media.row(language=language)]

    upgrade.upgrade_subtitles()
    media.run_jobs()

    [(args, kwargs)] = calls
    assert args[0] == str(media.video)
    assert args[1] == [('es', *flags)]
    assert args[3:5] == ('Show.S01E02', 'Show')
    assert args[5:] == ('series' if media.media_type == 'episode' else 'movie', 4)
    assert kwargs['is_upgrade'] is True
    assert kwargs['forced_minimum_score'] == (108 if media.media_type == 'episode' else 84)
    assert kwargs['previous_subtitles_to_delete'] == str(media.previous)


def test_the_target_on_disk_is_dropped_only_in_a_normal_run(media, monkeypatch):
    searched = []
    monkeypatch.setattr(download, 'generate_subtitles', lambda _p, languages, *_a, **_kw:
                        searched.append(languages) or iter(()))

    pipeline.enqueue_subtitle_pipeline(media.media_type, media.media_id, target_languages=['es'])
    [normal] = media.run_jobs()
    assert searched == [] and normal['status'] == 'resolved'

    media.queue.jobs_pending_queue.clear()
    upgrade.upgrade_subtitles()
    media.run_jobs()

    assert searched == [[('es', 'False', 'False')]]


def test_a_better_subtitle_replaces_the_file_and_is_recorded_as_an_upgrade(media):
    media.fake_providers()
    media.better = True
    media.upgradable = {10: 2}

    upgrade.upgrade_subtitles()
    [result] = media.run_jobs()

    assert not media.previous.exists()
    assert media.written.read_bytes() == NEW
    assert media.searches == [(108 if media.media_type == 'episode' else 84) + 1]
    assert media.stored == [media.media_id]
    [(args, kwargs)] = media.history
    ids = (3, 3, 5) if media.media_type == 'episode' else (3, 7)
    assert args[:len(ids)] == ids
    assert args[-1].is_upgrade is True
    assert kwargs == {'upgraded_from_id': 2}
    assert media.notified == [((3, 5) if media.media_type == 'episode' else (7,)) + ('upgraded',)]
    assert media.events == ['episode-history' if media.media_type == 'episode' else 'movie-history']
    assert result['status'] == 'resolved'


def test_no_better_subtitle_changes_nothing(media):
    media.fake_providers()

    upgrade.upgrade_subtitles()
    media.run_jobs()

    assert len(media.searches) == 1
    assert media.previous.read_bytes() == OLD
    assert not media.written.exists()
    assert (media.history, media.stored, media.notified, media.attempts) == ([], [], [], [])
    assert pipeline_status._last_outcome(media.media_type, media.media_id) is None
    assert len(media.jobs) == 1


def test_a_failing_search_records_no_outcome(media, monkeypatch):
    def broken(*_args, **_kwargs):
        raise RuntimeError('provider down')

    monkeypatch.setattr(pipeline, '_search_online_without_whisper', broken)

    upgrade.upgrade_subtitles()
    with pytest.raises(RuntimeError):
        media.run_jobs()

    assert media.previous.read_bytes() == OLD
    assert media.attempts == []
    assert pipeline_status._last_outcome(media.media_type, media.media_id) is None


def test_a_better_subtitle_leaves_what_the_flow_last_said_about_the_media(media):
    media.fake_providers()
    media.better = True
    pipeline_status.record_stage_outcome(media.media_type, media.media_id, 'search', {'status': 'no_source'})

    upgrade.upgrade_subtitles()
    media.run_jobs()

    assert media.written.read_bytes() == NEW
    assert pipeline_status._last_outcome(media.media_type, media.media_id)['status'] == 'no_source'


def test_a_provider_that_fails_keeps_the_subtitle(media, monkeypatch):
    media.fake_providers()
    media.better = True

    def down(**_kwargs):
        raise RuntimeError('provider down')

    monkeypatch.setattr(download, 'download_best_subtitles', down)

    upgrade.upgrade_subtitles()
    media.run_jobs()

    assert media.previous.read_bytes() == OLD
    assert not media.written.exists()
    assert (media.history, media.stored, media.notified) == ([], [], [])


def test_a_cancelled_upgrade_keeps_the_subtitle(media):
    media.fake_providers()
    media.better = True
    upgrade.upgrade_subtitles()
    job = media.queue._reserve_next_runnable_job()
    job.cancel_event.set()

    with pytest.raises(JobCanceled):
        pipeline.run_pipeline_search_stage(**job.kwargs, job_id=job.job_id)

    assert media.previous.read_bytes() == OLD
    assert not media.written.exists()
    assert (media.history, media.stored, media.notified) == ([], [], [])


def test_an_upgrade_whose_video_is_gone_keeps_the_subtitle(media):
    media.fake_providers()
    media.better = True
    upgrade.upgrade_subtitles()
    media.video.unlink()

    media.run_jobs()

    assert media.previous.read_bytes() == OLD
    assert not media.written.exists()
    assert (media.searches, media.history, media.stored, media.notified) == ([], [], [], [])


def test_a_subtitle_deleted_while_the_job_waited_is_not_downloaded_again(media, monkeypatch):
    monkeypatch.setattr(download, 'generate_subtitles', lambda *_a, **_kw: pytest.fail('searched'))

    upgrade.upgrade_subtitles()
    media.previous.unlink()
    media.run_jobs()

    assert media.history == []


def test_every_upgradable_subtitle_of_a_media_goes_in_its_one_job(media, monkeypatch):
    other = media.previous.with_name('Show - S01E02.fr.srt')
    other.write_bytes(OLD)
    searched = []
    monkeypatch.setattr(download, 'generate_subtitles', lambda _p, languages, *_a, **kw:
                        searched.append((languages[0][0], kw['previous_subtitles_to_delete'])) or iter(()))
    media.rows = [media.row(), media.row(id=11, language='fr', subtitles_path=str(other),
                                         external_subtitles=str(other))]
    media.upgradable = {10: None, 11: None}

    upgrade.upgrade_subtitles()

    assert len(media.jobs) == 1
    media.run_jobs()
    assert searched == [('es', str(media.previous)), ('fr', str(other))]


def test_a_media_with_an_active_flow_job_is_skipped(media):
    pipeline.enqueue_subtitle_pipeline(media.media_type, media.media_id, target_languages=['fr'])

    upgrade.upgrade_subtitles()

    [job] = media.jobs
    assert 'upgrades' not in job.kwargs


def test_a_manual_search_during_a_queued_upgrade_is_not_dropped(media, monkeypatch):
    from subtitles.mass_download import movies, series
    monkeypatch.setattr(pipeline, '_is_excluded', lambda *_a: False)
    monkeypatch.setattr(pipeline, 'require_media_file', lambda *_a: None)
    upgrade.upgrade_subtitles()

    if media.media_type == 'episode':
        series.episode_download_specific_subtitles(3, 5, 'fr', 'False', 'False')
    else:
        movies.movie_download_specific_subtitles(7, 'fr', 'False', 'False')

    assert [job.kwargs['target_languages'] for job in media.jobs] == [['es'], ['fr']]


def test_an_import_during_a_queued_upgrade_is_not_dropped(media, monkeypatch):
    monkeypatch.setitem(settings.flow, 'run_on_import', True)
    monkeypatch.setattr(pipeline, '_is_excluded', lambda *_a: False)
    monkeypatch.setattr(pipeline, '_missing_target_languages', lambda *_a: ['fr'])
    upgrade.upgrade_subtitles()

    assert pipeline.trigger_subtitle_pipeline_on_import(media.media_type, media.media_id)
    assert [job.kwargs['target_languages'] for job in media.jobs] == [['es'], ['fr']]


def test_a_request_during_a_running_upgrade_is_queued_and_waits_for_it(media, monkeypatch):
    monkeypatch.setitem(settings.general, 'concurrent_jobs', 5)
    monkeypatch.setattr(pipeline, '_is_excluded', lambda *_a: False)
    upgrade.upgrade_subtitles()
    running = media.queue._reserve_next_runnable_job()

    assert pipeline.enqueue_for_languages(media.media_type, media.media_id, ['fr'])
    assert [job.kwargs['target_languages'] for job in media.jobs] == [['fr']]
    assert media.queue._reserve_next_runnable_job() is None  # never two jobs on one media at the same time

    media.queue.jobs_running_queue.remove(running)
    assert media.queue._reserve_next_runnable_job().kwargs['target_languages'] == ['fr']


def test_an_upgrade_is_queued_once_per_media(media):
    upgrade.upgrade_subtitles()
    upgrade.upgrade_subtitles()

    assert len(media.jobs) == 1


def test_nothing_is_enqueued_when_the_search_step_is_off(media, caplog):
    media.configure(disabled=('search',))
    settings.general.use_sonarr = True
    settings.general.use_radarr = True

    with caplog.at_level(logging.INFO):
        upgrade.upgrade_subtitles()

    assert media.jobs == []
    upgrade.jobs_queue.add_job_from_function.assert_not_called()
    assert caplog.text.count('search step') == 1


def test_a_queued_upgrade_does_nothing_once_the_search_step_is_off(media, monkeypatch):
    monkeypatch.setattr(download, 'generate_subtitles', lambda *_a, **_kw: pytest.fail('searched'))
    upgrade.upgrade_subtitles()
    media.configure(disabled=('search',))

    media.run_jobs()

    assert len(media.jobs) == 1
    assert pipeline_status._last_outcome(media.media_type, media.media_id) is None
