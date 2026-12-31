# coding=utf-8
"""The subtitle flow runs its steps in the configured order, skipping the disabled ones."""
import os
from types import SimpleNamespace
from unittest import mock

import pytest

from app import config as app_config
from app.config import settings
from app.jobs_queue import JobCanceled, JobsQueue
from subtitles.tools import pipeline, pipeline_status
from subtitles.tools.translate.auto_translate import EmbeddedSubtitleTrack

OBTAIN = ['existing', 'search', 'audio']
PROCESS = ['sync', 'translate', 'fixes']
STEPS = OBTAIN + PROCESS
SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello\n'
LABEL = 'Show S01E01'


class FlowRun:
    """A media item with scripted sources; runs the flow jobs one after another like the queue would."""

    def __init__(self, monkeypatch, tmp_path):
        self.monkeypatch = monkeypatch
        self.tmp_path = tmp_path
        self.video = str(tmp_path / 'Show - S01E01.mkv')
        (tmp_path / 'Show - S01E01.mkv').write_bytes(b'x')
        self.embedded = set()  # languages with an embedded text track
        self.online = set()  # languages the providers have
        self.transcription = (SRT, 'ja')
        self.providers = True  # False: every provider is throttled
        self.translation_error = None
        self.broken = {}  # call kind -> error raised instead of answering
        self.calls = []
        self.jobs = []
        self.results = []
        self.errors = []

        for key, value in (('subfolder', 'current'), ('use_m49_language_tag', False)):
            monkeypatch.setitem(settings.general, key, value)
        monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es'])
        monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
        monkeypatch.setitem(settings.whisperai, 'engines', ['local'])
        self.configure()

        metadata = SimpleNamespace(title='Show', season=1, episode=1, path=self.video, sonarrSeriesId=7,
                                   audio_language="['Japanese']")
        monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, self.video, LABEL))
        monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
        monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
        monkeypatch.setattr(pipeline, 'find_embedded_source_track', self._find_embedded)
        monkeypatch.setattr(pipeline, 'extract_and_persist_embedded_subtitle', self._extract)
        monkeypatch.setattr(pipeline, '_search_online_without_whisper', self._search)
        monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', self._transcribe)
        monkeypatch.setattr(pipeline, 'translate_subtitles_file', self._translate)
        monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', self._feed)

    def configure(self, obtain=None, process=None, disabled=(), enabled=(), **wait_for):
        """Timing sync and Fixes are off unless ``enabled``: these tests are about getting the subtitle."""
        disabled = (*disabled, *(step for step in ('sync', 'fixes') if step not in enabled))
        flow = {'obtain_order': list(obtain or OBTAIN), 'process_order': list(process or PROCESS)}
        for step in STEPS:
            flow[f'{step}_enabled'] = step not in disabled
            flow[f'{step}_wait_for'] = wait_for.get(step, ['sync'] if step == 'translate' else [])
        for key, value in flow.items():
            self.monkeypatch.setitem(settings.flow, key, value)

    def write(self, name):
        path = self.tmp_path / f'Show - S01E01.{name}'
        path.write_text(SRT, encoding='utf-8')
        return str(path)

    def _find_embedded(self, _video, code2, exclude_code2=None, hi=None):
        tracks = [token for token in (code2, f'{code2}:hi') if token in self.embedded
                  and (hi is None or token.endswith(':hi') == hi)]
        if not tracks:
            return None
        return EmbeddedSubtitleTrack(stream_index=2, codec_name='subrip', extension='.srt', ffmpeg_format='srt',
                                     language_code2=code2, hi=tracks[0].endswith(':hi'))

    def _extract(self, _video, track, lang_code2=None, job_id=None, media=None):
        self.calls.append(('extract', lang_code2))
        self._break('extract')
        return self.write(f"{lang_code2}{'.hi' if track.hi else ''}.srt")

    def _search(self, media_type, media_id, video_path, lang_code2, metadata, job_id=None, forced=False, hi=False,
                asked=None):
        flags = tuple(flag for flag, wanted in (('forced', forced), ('hi', hi)) if wanted)
        self.calls.append(('online', lang_code2, *flags))
        self._break('online')
        if asked is not None and self.providers:
            asked.add(lang_code2)
        token = ':'.join((lang_code2, *flags))
        return self.write(f"{token.replace(':', '.')}.srt") if token in self.online else None

    def _transcribe(self, **_kwargs):
        self.calls.append(('transcribe',))
        self._break('transcribe')
        return self.transcription

    def _translate(self, **kwargs):
        self.calls.append(('translate', kwargs['from_lang'], kwargs['to_lang']))
        if self.translation_error:
            raise self.translation_error
        return self.write(f"Translated.{kwargs['to_lang']}.srt")

    def _break(self, kind):
        if kind in self.broken:
            raise self.broken[kind]

    def _feed(self, **job):
        self.jobs.append(job)
        return len(self.jobs)

    def run(self, targets=('es',), **options):
        pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=list(targets), **options)
        done = 0
        while done < len(self.jobs):
            job = self.jobs[done]
            done += 1
            try:
                self.results.append(getattr(pipeline, job['func'])(**job['kwargs'], job_id=done))
            except RuntimeError as error:
                self.errors.append(error)
        return self

    @property
    def queued(self):
        return [(job['job_name'], job['queue_lane'], job['func']) for job in self.jobs]

    @property
    def online_calls(self):
        return [call[1] for call in self.calls if call[0] == 'online']

    @property
    def outcome(self):
        return pipeline_status._last_outcome('episode', 1)


@pytest.fixture
def flow(monkeypatch, tmp_path):
    pipeline_status.clear_stage_outcomes()
    yield FlowRun(monkeypatch, tmp_path)
    pipeline_status.clear_stage_outcomes()


SEARCH_JOB = (f'[Search] {LABEL}', 'search', 'run_pipeline_search_stage')
AUDIO_JOB = (f'[Whisper] {LABEL}', 'whisper', 'run_pipeline_whisper_stage')


def translate_job(source):
    return f'[Translate] {LABEL} ({source}->es)', 'translate', 'run_pipeline_translate_stage'


# --- default order ---------------------------------------------------------------------------------------------

def test_default_order_stops_at_the_online_subtitle(flow):
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.online_calls == ['es']
    assert (flow.outcome['stage'], flow.outcome['status']) == ('search', 'resolved')


def test_default_order_translates_a_source_found_on_disk(flow):
    flow.write('en.srt')

    flow.run()

    assert flow.queued == [SEARCH_JOB, translate_job('en')]
    assert flow.calls == [('online', 'es'), ('translate', 'en', 'es')]
    # the order of Process decides when the source is synchronized, not the queue
    assert flow.jobs[1]['wait_for_sync'] is False


def test_default_order_ends_with_the_audio_engine_and_its_translation(flow):
    flow.run()

    assert flow.queued == [SEARCH_JOB, AUDIO_JOB, translate_job('ja')]
    assert flow.calls == [('online', 'es'), ('online', 'en'), ('transcribe',), ('translate', 'ja', 'es')]
    assert flow.jobs[2]['wait_for_sync'] is False
    assert flow.outcome['status'] == 'completed'


# --- order and on/off ------------------------------------------------------------------------------------------

def test_the_wanted_language_online_beats_a_source_in_another_language(flow):
    flow.embedded = {'en'}
    flow.write('en.srt')
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.calls == [('online', 'es')]


def test_a_failed_translation_ends_the_flow_and_fails_the_job(flow):
    flow.write('en.srt')
    flow.translation_error = RuntimeError('all translation providers failed')

    flow.run()

    assert flow.queued == [SEARCH_JOB, translate_job('en')]
    assert flow.calls == [('online', 'es'), ('translate', 'en', 'es')]
    assert flow.errors == [flow.translation_error]
    assert (flow.outcome['stage'], flow.outcome['status']) == ('translate', 'no_result')


def test_search_disabled_makes_no_online_request_for_target_or_source(flow):
    flow.configure(disabled=['search'])

    flow.run()

    assert flow.online_calls == []
    assert flow.queued == [SEARCH_JOB, AUDIO_JOB, translate_job('ja')]


def test_translate_disabled_looks_for_no_source_and_does_not_transcribe_another_language(flow):
    flow.configure(disabled=['translate'])
    flow.write('en.srt')
    flow.embedded = {'en'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.calls == [('online', 'es')]
    assert flow.outcome['status'] == 'no_source'


def test_audio_first_starts_in_the_audio_lane(flow):
    flow.configure(obtain=['audio', 'existing', 'search'])
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [AUDIO_JOB, translate_job('ja')]
    assert flow.online_calls == []


def test_audio_first_without_a_transcription_hands_off_to_the_search_lane(flow):
    flow.configure(obtain=['audio', 'existing', 'search'])
    flow.transcription = (None, None)
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [AUDIO_JOB, SEARCH_JOB]
    assert flow.jobs[1]['allow_handoff_from_job_id'] == 1
    assert flow.outcome['status'] == 'resolved'


def test_audio_first_without_an_engine_starts_with_the_next_step(flow):
    flow.configure(obtain=['audio', 'existing', 'search'])
    flow.monkeypatch.setitem(settings.whisperai, 'endpoint', '')
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]


def test_existing_disabled_extracts_nothing_for_the_target(flow):
    flow.configure(disabled=['existing'])
    flow.embedded = {'es'}
    flow.online = {'es'}

    flow.run()

    assert flow.calls == [('online', 'es')]


@pytest.mark.parametrize('disabled, order', [
    (['existing'], None),
    ([], ['search', 'existing', 'audio']),
])
def test_a_target_already_on_disk_is_always_dropped(flow, disabled, order):
    flow.configure(obtain=order, disabled=disabled)
    flow.write('es.srt')

    flow.run()

    assert flow.calls == []
    assert flow.queued == [SEARCH_JOB]
    assert flow.outcome['status'] == 'resolved'


def test_existing_after_search_extracts_only_when_search_finds_nothing(flow):
    flow.configure(obtain=['search', 'existing', 'audio'])
    flow.embedded = {'es'}

    flow.run()

    assert flow.calls == [('online', 'es'), ('extract', 'es')]
    assert (flow.outcome['stage'], flow.outcome['status']) == ('existing', 'resolved')


def test_every_step_disabled_runs_nothing_and_records_no_result(flow):
    flow.configure(disabled=STEPS)
    flow.write('en.srt')
    flow.embedded = {'es'}
    flow.online = {'es'}

    flow.run()

    assert flow.calls == []
    assert flow.queued == [SEARCH_JOB]
    assert flow.outcome['status'] == 'no_result'


def test_exhausted_steps_record_no_result(flow):
    flow.configure(disabled=['audio'])

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.outcome['status'] == 'no_source'


def test_an_empty_transcription_with_no_step_left_records_it(flow):
    flow.transcription = (None, None)

    flow.run()

    assert flow.queued == [SEARCH_JOB, AUDIO_JOB]
    assert (flow.outcome['stage'], flow.outcome['status']) == ('audio', 'whisper_empty')


def test_a_step_disabled_while_the_audio_job_waited_is_not_run(flow):
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    pipeline.run_pipeline_search_stage(**flow.jobs[0]['kwargs'], job_id=1)
    flow.configure(disabled=['audio'])

    pipeline.run_pipeline_whisper_stage(**flow.jobs[1]['kwargs'], job_id=2)

    assert ('transcribe',) not in flow.calls
    assert len(flow.jobs) == 2


# --- failing steps ---------------------------------------------------------------------------------------------

def test_a_failing_audio_step_goes_on_with_the_following_steps_and_still_fails(flow):
    flow.configure(obtain=['audio', 'existing', 'search'])
    flow.broken = {'transcribe': RuntimeError('engine down')}
    # the source shows up after the job was queued, so only the steps after audio can use it
    original = flow._transcribe

    def transcribe_after_a_source_appears(**kwargs):
        flow.write('en.srt')
        return original(**kwargs)

    flow.monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', transcribe_after_a_source_appears)

    flow.run()

    assert flow.queued == [AUDIO_JOB, SEARCH_JOB, translate_job('en')]
    assert flow.errors == [flow.broken['transcribe']]
    assert flow.outcome['status'] == 'completed'


@pytest.mark.parametrize('broken, order, disabled, expected_jobs', [
    ('extract', None, ['search', 'translate', 'audio'], [SEARCH_JOB]),
    ('online', ['search', 'existing', 'audio'], ['existing', 'translate', 'audio'], [SEARCH_JOB]),
    ('translate', None, ['audio'], [SEARCH_JOB, translate_job('en')]),
    ('transcribe', ['audio', 'existing', 'search'], [], [AUDIO_JOB, SEARCH_JOB]),
])
def test_every_failing_step_leaves_a_no_result_outcome(flow, broken, order, disabled, expected_jobs):
    flow.configure(obtain=order, disabled=disabled)
    error = RuntimeError(f'{broken} failed')
    flow.broken = {broken: error}
    flow.embedded = {'es'} if broken == 'extract' else set()
    if broken == 'translate':
        flow.write('en.srt')
        flow.translation_error = error

    flow.run()

    assert flow.queued == expected_jobs
    assert flow.errors == [error]
    assert flow.outcome['status'] == ('no_source' if broken == 'transcribe' else 'no_result')


def test_a_failing_step_runs_the_next_one_in_the_same_job(flow):
    flow.broken = {'extract': RuntimeError('unreadable')}
    flow.embedded = {'es'}
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.online_calls == ['es']
    assert flow.errors == [flow.broken['extract']]
    assert flow.outcome['status'] == 'resolved'


@pytest.mark.parametrize('broken, order', [
    ('online', ['search', 'existing', 'audio']),
    ('transcribe', ['audio', 'existing', 'search']),
    ('translate', None),
])
def test_cancel_wins_over_a_step_error(flow, broken, order):
    flow.configure(obtain=order)
    flow.write('en.srt')

    def cancel_then_fail(*_args, **_kwargs):
        flow.monkeypatch.setattr(pipeline.jobs_queue, 'is_cancel_requested', lambda _job_id: True)
        raise RuntimeError('failed while canceling')

    target = {'online': '_search_online_without_whisper', 'transcribe': '_transcribe_with_whisper_service',
              'translate': 'translate_subtitles_file'}[broken]
    flow.monkeypatch.setattr(pipeline, target, cancel_then_fail)
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    if broken == 'translate':
        pipeline.run_pipeline_search_stage(**flow.jobs[0]['kwargs'], job_id=1)
    jobs_before = len(flow.jobs)
    job = flow.jobs[-1]

    with pytest.raises(JobCanceled):
        getattr(pipeline, job['func'])(**job['kwargs'], job_id=jobs_before)

    assert len(flow.jobs) == jobs_before


def test_a_cancel_requested_during_a_step_queues_no_following_job(flow):
    flow.configure(obtain=['existing', 'search', 'audio'])

    def cancel_and_find_nothing(**_kwargs):
        flow.monkeypatch.setattr(pipeline.jobs_queue, 'is_cancel_requested', lambda _job_id: True)

    flow.monkeypatch.setattr(pipeline, '_search_online_without_whisper', cancel_and_find_nothing)
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])

    with pytest.raises(JobCanceled):
        pipeline.run_pipeline_search_stage(**flow.jobs[0]['kwargs'], job_id=1)

    assert len(flow.jobs) == 1


# --- timing sync -----------------------------------------------------------------------------------------------

@pytest.fixture
def queue(monkeypatch):
    monkeypatch.setitem(settings.general, 'concurrent_jobs', 5)
    monkeypatch.setattr('app.jobs_queue.event_stream', lambda **_kw: None)
    return JobsQueue()


@pytest.mark.parametrize('wait_for', [['sync'], []])
def test_a_flow_translation_is_not_held_for_a_sync(flow, queue, wait_for):
    # the order of Process decides when a flow translation runs
    flow.configure(translate=wait_for)
    source = flow.write('en.srt')
    flow.monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    search = queue._reserve_next_runnable_job()
    queue.feed_jobs_pending_queue('Syncing', 'subtitles.sync', 'sync_subtitles', kwargs={'srt_path': source})
    pipeline.run_pipeline_search_stage(**search.kwargs, job_id=search.job_id)
    queue.jobs_running_queue.remove(search)

    assert queue._reserve_next_runnable_job().is_sync
    assert queue._reserve_next_runnable_job().func == 'run_pipeline_translate_stage'


def test_a_translation_outside_the_flow_still_waits_for_the_sync(queue):
    queue.feed_jobs_pending_queue('Syncing', 'subtitles.sync', 'sync_subtitles', kwargs={'srt_path': '/x/V.en.srt'})
    queue.feed_jobs_pending_queue('Translate', 'm', 'translate', kwargs={'source_srt_file': '/x/V.en.srt'})

    assert queue._reserve_next_runnable_job().is_sync
    assert queue._reserve_next_runnable_job() is None


# --- status ----------------------------------------------------------------------------------------------------

def test_flow_status_names_the_step_of_the_job(flow, queue, monkeypatch):
    monkeypatch.setattr(pipeline_status, 'jobs_queue', queue)
    monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    monkeypatch.setattr(pipeline_status, 'get_missing_languages_map', lambda _t, ids: {i: ['es'] for i in ids})
    monkeypatch.setattr(pipeline_status, 'get_failed_attempt_pairs', lambda *_a: [])
    monkeypatch.setattr(pipeline_status, 'get_adaptive_search_policy', lambda: None)
    flow.configure(obtain=['audio', 'existing', 'search'])
    flow.transcription = (None, None)

    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    status = pipeline_status.get_flow_status('episode', [1])[1]
    assert (status['state'], status['lane'], status['step']) == ('queued', 'whisper', 'audio')

    audio = queue._reserve_next_runnable_job()
    pipeline.run_pipeline_whisper_stage(**audio.kwargs, job_id=audio.job_id)
    queue.jobs_running_queue.remove(audio)
    status = pipeline_status.get_flow_status('episode', [1])[1]
    assert (status['lane'], status['step'], status['last']['stage']) == ('search', 'existing', 'audio')


def test_a_translation_after_the_audio_step_is_the_translate_step(flow, queue, monkeypatch):
    monkeypatch.setattr(pipeline_status, 'jobs_queue', queue)
    monkeypatch.setattr(pipeline, 'jobs_queue', queue)
    monkeypatch.setattr(pipeline_status, 'get_missing_languages_map', lambda _t, ids: {i: ['es'] for i in ids})
    monkeypatch.setattr(pipeline_status, 'get_failed_attempt_pairs', lambda *_a: [])
    monkeypatch.setattr(pipeline_status, 'get_adaptive_search_policy', lambda: None)
    flow.configure(obtain=['audio', 'existing', 'search'], disabled=['existing', 'search'])

    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    audio = queue._reserve_next_runnable_job()
    pipeline.run_pipeline_whisper_stage(**audio.kwargs, job_id=audio.job_id)
    queue.jobs_running_queue.remove(audio)

    status = pipeline_status.get_flow_status('episode', [1])[1]
    assert (status['state'], status['lane'], status['step']) == ('queued', 'translate', 'translate')


@pytest.mark.parametrize('media_type, metadata, label', [
    ('episode', {'seriesTitle': 'Show', 'title': 'Pilot', 'season': 1, 'episode': 2}, 'Show S01E02'),
    ('episode', {'title': 'Pilot', 'season': 1, 'episode': 2}, 'Pilot S01E02'),
    ('movie', {'title': 'Movie'}, 'Movie'),
])
def test_job_names_use_the_series_name(media_type, metadata, label):
    assert pipeline._media_display_label(media_type, 1, metadata=SimpleNamespace(**metadata)) == label


# --- settings --------------------------------------------------------------------------------------------------

@pytest.fixture
def saving(monkeypatch, tmp_path):
    """Run save_settings with the real writer pointed at a scratch config file and a stubbed database."""
    import app.database as app_database

    monkeypatch.setattr(app_database, 'database', mock.MagicMock())
    monkeypatch.setattr(app_config, 'config_yaml_file', os.path.join(str(tmp_path), 'config.yaml'))
    monkeypatch.setitem(settings.general, 'use_whisper_fallback', False)
    monkeypatch.setitem(settings.flow, 'audio_enabled', False)


@pytest.mark.parametrize('value', [True, False])
def test_saving_the_whisper_switch_updates_the_audio_step(saving, value):
    settings.general.use_whisper_fallback = not value
    settings.flow.audio_enabled = not value

    app_config.save_settings([('settings-general-use_whisper_fallback', [str(value).lower()])])

    assert settings.flow.audio_enabled is value


def test_an_unchanged_whisper_switch_leaves_the_audio_step_alone(saving):
    settings.flow.audio_enabled = True

    app_config.save_settings([('settings-general-use_whisper_fallback', ['false'])])

    assert settings.flow.audio_enabled is True


def test_a_posted_audio_step_wins_over_the_whisper_switch(saving):
    app_config.save_settings([('settings-flow-audio_enabled', ['false']),
                              ('settings-general-use_whisper_fallback', ['true'])])

    assert settings.flow.audio_enabled is False
