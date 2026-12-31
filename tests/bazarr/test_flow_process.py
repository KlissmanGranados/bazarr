# coding=utf-8
"""Process: timing sync, translate and fixes as chained steps on the obtained subtitle (D13, S18, S19, S23, S24).

Only the boundaries are faked: providers, the translator, the audio engine, the sync engine and the command runner.
``journal`` keeps what happened in the order it happened.
"""
import os
from types import SimpleNamespace

import pytest

# imported here, not while a test runs: it starts Bazarr, which saves the settings of that moment to disk
from api.subtitles import subtitles as api_subtitles
from app.config import settings
from app.events import delivery
from app.jobs_queue import JobCanceled, JobsQueue
from subtitles import processing, sync
from subtitles.tools import pipeline, pipeline_status
from subtitles.tools.translate import main as translate_main
from subtitles.tools.translate.auto_translate import EmbeddedSubtitleTrack
from subtitles.tools.translate.core import post_translation

LABEL = 'Show S01E01'
SRT = '1\n00:00:01,000 --> 00:00:02,000\n<i>Hello</i>\n'
SYNCED = '\n2\n00:00:05,000 --> 00:00:06,000\nsynced\n'
# (lane, step id) of each kind of job; the first search job is named after the first step of the order
SEARCH, TRANSLATE = ('search', 'existing'), ('translate', 'translate')
SYNC, AUDIO = (None, 'sync'), ('whisper', 'audio')


class World:
    def __init__(self, monkeypatch, tmp_path, media_type):
        self.monkeypatch = monkeypatch
        self.tmp_path = tmp_path
        self.media_type = media_type
        self.video = self.path('mkv')
        open(self.video, 'wb').write(b'x')
        self.online = {}  # language -> score
        self.embedded = set()
        self.transcription = (SRT, 'ja')
        self.sync_error = None
        self.translation_error = None
        self.journal = []
        self.commands = []  # (args, env)
        self.events = []
        self.history = []
        self.jobs = []
        self.errors = []
        self.results = []

        for key, value in (('subfolder', 'current'), ('use_m49_language_tag', False), ('use_postprocessing', True),
                           ('postprocessing_cmd', 'run {{subtitles}} {{subtitles_language_code2}} {{score}}'),
                           ('use_postprocessing_threshold', False), ('use_postprocessing_threshold_movie', False),
                           ('subzero_mods', 'remove_tags'), ('chmod_enabled', False)):
            monkeypatch.setitem(settings.general, key, value)
        monkeypatch.setitem(settings.translator, 'use_postprocessing', True)
        monkeypatch.setitem(settings.translator, 'postprocessing_mode', 'global')
        monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es'])
        monkeypatch.setitem(settings.translator, 'translator_type', 'google_translate')
        monkeypatch.setitem(settings.translator, 'fallback_translators', [])
        monkeypatch.setitem(settings.whisperai, 'endpoint', 'http://whisper:9000')
        monkeypatch.setitem(settings.whisperai, 'engines', ['local'])
        for key in ('use_subsync_threshold', 'use_subsync_movie_threshold'):
            monkeypatch.setitem(settings.subsync, key, True)
        monkeypatch.setitem(settings.subsync, 'subsync_threshold', 90)
        monkeypatch.setitem(settings.subsync, 'subsync_movie_threshold', 90)
        self.configure()

        metadata = SimpleNamespace(title='Show', season=1, episode=1, path=self.video, sonarrSeriesId=7,
                                   audio_language="['Japanese']")
        monkeypatch.setattr(pipeline, '_load_media_context', lambda _t, _id: (metadata, self.video, LABEL))
        monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
        monkeypatch.setattr(pipeline, '_notify_postprocess', lambda *_a, **_kw: None)
        monkeypatch.setattr(pipeline, '_load_search_fields', lambda _t, _id: {'profile_id': 1})
        monkeypatch.setattr(pipeline, '_keeps_original_format', lambda _run: False)
        monkeypatch.setattr(pipeline, 'find_embedded_source_track', self._find_embedded)
        monkeypatch.setattr(pipeline, 'extract_embedded_track', self._extract)
        monkeypatch.setattr(pipeline, '_transcribe_with_whisper_service', lambda **_kw: self.transcription)
        monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', self._feed)
        monkeypatch.setattr('app.get_providers.get_providers', lambda: ['opensubtitlescom'])
        monkeypatch.setattr('subtitles.download.generate_subtitles', self._generate)

        monkeypatch.setattr(api_subtitles, 'postprocess_subtitles', lambda *_a: None)

        row = SimpleNamespace(sonarrSeriesId=7, sonarrEpisodeId=1, radarrId=1, season=1, episode=1, imdbId='tt1',
                              tvdbId=1, tmdbId=1)
        database = SimpleNamespace(execute=lambda *_a: SimpleNamespace(first=lambda: row))
        monkeypatch.setattr(processing, 'database', database)
        monkeypatch.setattr('app.database.database', database)
        for name in ('event_stream', 'set_chmod'):
            monkeypatch.setattr(processing, name, lambda *_a, **_kw: None)
        monkeypatch.setattr(processing.event_tracker, 'track_subtitles', lambda **_kw: None)
        monkeypatch.setattr(processing, 'notify_sonarr', lambda _id: self.journal.append(('notify',)))
        monkeypatch.setattr(processing, 'notify_radarr', lambda _id: self.journal.append(('notify',)))
        monkeypatch.setattr(processing, 'postprocessing', self._command)
        monkeypatch.setattr(post_translation, 'postprocessing', self._command)
        monkeypatch.setattr(post_translation, 'set_chmod', lambda **_kw: None)
        monkeypatch.setattr(delivery, 'emit', self._emit)
        monkeypatch.setattr('subtitles.indexer.series.store_subtitles', lambda *_a: None)
        monkeypatch.setattr('subtitles.indexer.movies.store_subtitles_movie', lambda *_a: None)
        monkeypatch.setattr('sonarr.history.history_log', lambda action, *_a, **_kw: self.history.append(action))
        monkeypatch.setattr('radarr.history.history_log_movie', lambda action, *_a, **_kw: self.history.append(action))

        monkeypatch.setattr(sync, '_create_subsyncer', self._syncer)
        for name in ('update_job_name', 'update_job_progress'):
            monkeypatch.setattr(sync.jobs_queue, name, lambda **_kw: None)
        monkeypatch.setattr(translate_main.TranslatorFactory, 'create_translator', self._translator)

    # --- setup ---------------------------------------------------------------------------------------------------

    def configure(self, process=('sync', 'translate', 'fixes'), disabled=(), **options):
        flow = {'obtain_order': ['existing', 'search', 'audio'], 'process_order': list(process)}
        for step in ('existing', 'search', 'audio', 'sync', 'translate', 'fixes'):
            flow[f'{step}_enabled'] = step not in disabled
            flow[f'{step}_wait_for'] = []
        flow.update(options)
        for key, value in flow.items():
            self.monkeypatch.setitem(settings.flow, key, value)

    def path(self, suffix):
        return str(self.tmp_path / f'Show - S01E01.{suffix}')

    def write(self, suffix):
        with open(self.path(suffix), 'w', encoding='utf-8') as handle:
            handle.write(SRT)
        return self.path(suffix)

    def read(self, suffix):
        with open(self.path(suffix), encoding='utf-8') as handle:
            return handle.read()

    def state(self, suffix):
        """(synced, fixed) as the content of the file shows."""
        content = self.read(suffix)
        return 'synced' in content, '<i>' not in content

    # --- boundaries ----------------------------------------------------------------------------------------------

    def name(self, path):
        return os.path.basename(path).replace('Show - S01E01.', '')

    def _emit(self, event):
        self.events.append(event)
        self.journal.append(('event', event.name, self.name(event.subtitle_path) if event.subtitle_path else None))

    def _command(self, args, path, env=None):
        self.commands.append((args, env))
        self.journal.append(('command', self.name(args[1])))

    def _syncer(self):
        world = self

        class Syncer:
            sync_result = error = None
            rewritten = False

            def sync(self, srt_path, **_kwargs):
                world.journal.append(('sync', world.name(srt_path)))
                if world.sync_error:
                    self.error = world.sync_error
                    return
                with open(srt_path, 'a', encoding='utf-8') as handle:
                    handle.write(SYNCED)
                self.rewritten = True
                self.sync_result = {'sync_was_successful': True}

        return Syncer()

    def _translator(self, _type, source_srt_file, dest_srt_file, **_kwargs):
        def run(job_id=None):
            self.journal.append(('translate', self.name(source_srt_file), self.name(dest_srt_file)))
            if self.translation_error:
                raise self.translation_error
            with open(source_srt_file, encoding='utf-8') as source, \
                    open(dest_srt_file, 'w', encoding='utf-8') as dest:
                dest.write(source.read())
            return dest_srt_file

        return SimpleNamespace(translate=run)

    def _generate(self, _video, languages, *_args, hold=None, is_upgrade=False, **_kwargs):
        code, hi, forced = languages[0]
        if code not in self.online:
            return
        score = self.online[code]
        path = self.write(f'{code}.srt')
        subtitle = SimpleNamespace(
            provider_name='opensubtitlescom', uploader='someone', release_info='release', storage_path=path, id='s1',
            language=SimpleNamespace(forced=forced == 'True', hi=hi == 'True', alpha3={'es': 'spa', 'en': 'eng'}[code],
                                     basename={'es': 'spa', 'en': 'eng'}[code]),
            score=score, matches=set())
        self.monkeypatch.setattr(processing, '_get_download_code3', lambda s: s.language.alpha3)
        yield processing.process_subtitle(subtitle=subtitle,
                                          media_type='series' if self.media_type == 'episode' else 'movie',
                                          audio_language='Japanese', path=self.video, max_score=100,
                                          is_upgrade=is_upgrade, hold=hold)

    def _find_embedded(self, _video, code2, exclude_code2=None, hi=None):
        if code2 not in self.embedded or hi:
            return None
        return EmbeddedSubtitleTrack(stream_index=2, codec_name='subrip', extension='.srt', ffmpeg_format='srt',
                                     language_code2=code2, hi=False)

    def _extract(self, _video, _track, tmpdir, code, **_kwargs):
        path = os.path.join(tmpdir, f'{code}.srt')
        with open(path, 'w', encoding='utf-8') as handle:
            handle.write(SRT)
        return path

    def _feed(self, **job):
        self.jobs.append(job)
        return len(self.jobs)

    # --- running -------------------------------------------------------------------------------------------------

    def enqueue(self, targets=('es',), **options):
        pipeline.enqueue_subtitle_pipeline(self.media_type, 1, target_languages=list(targets), **options)

    def drain(self, limit=None):
        done = len(self.results) + len(self.errors)
        while done < len(self.jobs) and (limit is None or done < limit):
            job = self.jobs[done]
            done += 1
            try:
                self.results.append(getattr(pipeline, job['func'])(**job['kwargs'], job_id=done))
            except RuntimeError as error:
                self.errors.append(error)

    def run(self, targets=('es',), **options):
        self.enqueue(targets, **options)
        self.drain()
        return self

    # --- observations --------------------------------------------------------------------------------------------

    @property
    def lanes(self):
        return [(job['queue_lane'], job['flow_step']) for job in self.jobs]

    def of(self, *kinds):
        return [entry for entry in self.journal if entry[0] in kinds]

    def named(self, name):
        return [event for event in self.events if event.name == name]

    @property
    def outcome(self):
        return pipeline_status._last_outcome(self.media_type, 1)


@pytest.fixture
def world(monkeypatch, tmp_path):
    pipeline_status.clear_stage_outcomes()
    yield World(monkeypatch, tmp_path, 'episode')
    pipeline_status.clear_stage_outcomes()


def announced(name, event='subtitle.downloaded'):
    """What closes a downloaded file: its command, the refresh and its event."""
    return [('command', name), ('notify',), ('event', event, name)]


def translated(name):
    return [('command', name), ('event', 'subtitle.translated', name)]


# --- the order of sync and translate, fixes before and after ----------------------------------------------------

def test_default_order_synchronizes_the_source_translates_it_and_fixes_the_translation(world):
    world.online = {'en': 50}

    world.run()

    assert world.lanes == [SEARCH, SYNC, TRANSLATE]
    assert [job['func'] for job in world.jobs][1] == 'run_pipeline_sync_stage'
    assert world.journal == [('sync', 'en.srt'), *announced('en.srt'), ('translate', 'en.srt', 'Translated.es.srt'),
                             *translated('Translated.es.srt')]
    assert world.state('en.srt') == (True, False)
    assert world.state('Translated.es.srt') == (True, True)
    assert world.named('subtitle.modified') == []
    assert world.history == [1]
    assert (world.outcome['stage'], world.outcome['status']) == ('translate', 'completed')


def test_sync_after_translate_adjusts_the_translated_file(world):
    world.configure(process=['translate', 'sync', 'fixes'])
    world.online = {'en': 50}

    world.run()

    assert world.lanes == [SEARCH, TRANSLATE, SYNC]
    assert world.journal == [*announced('en.srt'), ('translate', 'en.srt', 'Translated.es.srt'),
                             ('sync', 'Translated.es.srt'), *translated('Translated.es.srt')]
    assert world.state('en.srt') == (False, False)
    assert world.state('Translated.es.srt') == (True, True)
    # the stage is the last step that ran
    assert (world.outcome['stage'], world.outcome['status']) == ('fixes', 'completed')


def test_fixes_before_translate_change_the_source_and_not_the_translation_again(world):
    world.configure(process=['fixes', 'translate', 'sync'])
    world.online = {'en': 50}

    world.run()

    assert world.lanes == [SEARCH, TRANSLATE, SYNC]
    assert world.journal == [*announced('en.srt'), ('translate', 'en.srt', 'Translated.es.srt'),
                             ('sync', 'Translated.es.srt'), *translated('Translated.es.srt')]
    assert world.state('en.srt') == (False, True)
    assert world.state('Translated.es.srt') == (True, True)


# --- what is synchronized (S24) ---------------------------------------------------------------------------------

@pytest.mark.parametrize('score, threshold_on, synced', [(50, True, True), (95, True, False), (95, False, True)])
def test_a_download_is_synchronized_below_the_threshold(world, monkeypatch, score, threshold_on, synced):
    monkeypatch.setitem(settings.subsync, 'use_subsync_threshold', threshold_on)
    world.online = {'es': score}

    world.run()

    assert world.lanes == ([SEARCH, SYNC] if synced else [SEARCH])
    assert world.journal == ([('sync', 'es.srt')] if synced else []) + announced('es.srt')
    assert world.state('es.srt') == (synced, True)
    assert (world.outcome['stage'], world.outcome['status']) == ('fixes', 'resolved')


def test_a_movie_follows_the_movie_threshold(monkeypatch, tmp_path):
    movie = World(monkeypatch, tmp_path, 'movie')
    monkeypatch.setitem(settings.subsync, 'subsync_movie_threshold', 40)
    movie.online = {'es': 50}

    movie.run()

    assert movie.lanes == [SEARCH]
    assert movie.journal == announced('es.srt')


def test_a_subtitle_generated_from_audio_is_always_synchronized(world, monkeypatch):
    monkeypatch.setitem(settings.subsync, 'subsync_threshold', 0)

    world.run(targets=('ja',))

    assert world.lanes == [SEARCH, AUDIO, SYNC]
    assert world.journal == [('sync', 'Whisper.ja.srt'), ('event', 'subtitle.generated', 'Whisper.ja.srt')]
    assert world.state('Whisper.ja.srt') == (True, True)
    assert world.outcome['status'] == 'resolved_by_whisper'


def test_the_translation_of_a_transcription_waits_for_its_sync(world):
    world.run()

    assert world.lanes == [SEARCH, AUDIO, SYNC, ('translate', 'translate')]
    assert world.journal == [('sync', 'Whisper.ja.srt'), ('event', 'subtitle.generated', 'Whisper.ja.srt'),
                             ('translate', 'Whisper.ja.srt', 'Translated.es.srt'),
                             *translated('Translated.es.srt')]
    assert world.state('Translated.es.srt') == (True, True)


def test_an_extracted_subtitle_is_fixed_and_never_synchronized(world):
    world.embedded = {'es'}

    world.run()

    assert world.lanes == [SEARCH]
    assert world.journal == [('event', 'subtitle.extracted', 'es.srt')]
    assert world.state('es.srt') == (False, True)


@pytest.mark.parametrize('process', [['sync', 'translate', 'fixes'], ['fixes', 'translate', 'sync']])
def test_a_source_already_on_disk_is_never_touched(world, process):
    world.configure(process=process)
    world.write('en.srt')

    world.run()

    assert world.lanes == [SEARCH, TRANSLATE]
    assert world.read('en.srt') == SRT
    assert world.of('sync') == []
    # its translation is a file the flow wrote, so it is fixed when Fixes comes after Translate
    assert world.state('Translated.es.srt') == (False, process[-1] == 'fixes')


@pytest.mark.parametrize('disabled, state', [(['sync'], (False, True)), (['fixes'], (True, False)),
                                             (['sync', 'fixes'], (False, False))])
def test_a_process_step_that_is_off_does_nothing(world, disabled, state):
    world.configure(disabled=disabled)
    world.online = {'es': 50}

    world.run()

    assert world.lanes == ([SEARCH] if 'sync' in disabled else [SEARCH, SYNC])
    assert world.state('es.srt') == state
    assert world.journal[-3:] == announced('es.srt')


def test_one_source_serving_two_targets_is_synchronized_once(world, monkeypatch):
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    world.online = {'en': 50}

    world.run(targets=('es', 'fr'))

    assert world.lanes == [SEARCH, SYNC, TRANSLATE]
    assert world.of('sync') == [('sync', 'en.srt')]
    assert world.read('en.srt').count('synced') == 1
    assert [world.state(f'Translated.{code}.srt') for code in ('es', 'fr')] == [(True, True)] * 2
    assert [entry[2] for entry in world.of('event')] == ['en.srt', 'Translated.es.srt', 'Translated.fr.srt']
    assert len(world.commands) == 3


def test_a_direct_subtitle_and_a_translation_each_get_their_steps(world, monkeypatch):
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    world.online = {'es': 50, 'en': 50}

    world.run(targets=('es', 'fr'))

    assert world.lanes == [SEARCH, SYNC, TRANSLATE]
    assert world.of('sync') == [('sync', 'es.srt'), ('sync', 'en.srt')]
    assert world.state('es.srt') == (True, True)
    assert world.state('Translated.fr.srt') == (True, True)
    assert sorted(entry[2] for entry in world.of('event')) == ['Translated.fr.srt', 'en.srt', 'es.srt']


def test_a_forced_subtitle_is_never_synchronized(world):
    world.online = {'es': 50}

    world.run(targets=('es:forced',))

    assert world.lanes == [('search', 'existing')]
    assert world.journal == announced('es.srt')
    assert world.state('es.srt') == (False, True)


# --- failures and cancel -----------------------------------------------------------------------------------------

def test_a_failed_sync_leaves_the_file_and_announces_it_once(world):
    world.sync_error = RuntimeError('engine crashed')
    world.online = {'es': 50}

    world.run()

    assert world.journal == [('sync', 'es.srt'), ('event', 'step.failed', None), *announced('es.srt')]
    assert world.state('es.srt') == (False, True)
    [failed] = world.named('step.failed')
    assert (failed.extra, failed.message) == ({'step': 'sync'}, 'The Timing sync step failed: engine crashed')
    assert world.named('flow.no_result') == []
    assert world.outcome['status'] == 'resolved'


def test_a_failed_modification_leaves_the_file_and_announces_it_once(world, monkeypatch):
    def broken(**_kwargs):
        raise RuntimeError('bad cue')

    monkeypatch.setattr(pipeline, 'subtitles_apply_mods', broken)
    world.online = {'es': 95}

    world.run()

    assert world.read('es.srt') == SRT
    assert world.journal == [('event', 'step.failed', None), *announced('es.srt')]
    assert [event.extra for event in world.named('step.failed')] == [{'step': 'fixes'}]
    assert [str(error) for error in world.errors] == ['bad cue']


def test_a_failed_translation_keeps_the_processed_source(world):
    world.translation_error = RuntimeError('translator down')
    world.online = {'en': 50}

    world.run(trigger='manual')

    assert world.journal[:4] == [('sync', 'en.srt'), *announced('en.srt')]
    assert [event.extra for event in world.named('step.failed')] == [{'step': 'translate'}]
    assert [event.extra for event in world.named('flow.no_result')] == [{'targets': ['es']}]
    assert not os.path.exists(world.path('Translated.es.srt'))
    assert world.outcome['status'] == 'no_result'


# --- upgrade -----------------------------------------------------------------------------------------------------

def test_an_upgrade_is_synchronized_and_fixed_in_its_own_slot(world, monkeypatch):
    monkeypatch.setattr('app.event_handler.event_stream', lambda **_kw: None)
    previous = world.write('es.old.srt')
    world.online = {'es': 50}
    upgrade = {'target': 'es', 'minimum_score': 10, 'previous_subtitles_path': previous, 'upgraded_from_id': 1,
               'profile_id': 1}

    pipeline.enqueue_subtitle_upgrade('episode', 1, [upgrade])
    world.drain()

    assert world.lanes == [('search', 'search'), SYNC]
    assert [job['media_key'] for job in world.jobs] == [('episode', 1, 'upgrade')] * 2
    assert world.journal == [('sync', 'es.srt'), *announced('es.srt', 'subtitle.upgraded')]
    assert world.state('es.srt') == (True, True)
    assert world.history == [3]
    assert world.outcome is None


# --- the command keeps its arguments and environment (S11) ------------------------------------------------------

@pytest.mark.parametrize('held', [True, False])
def test_the_commands_get_the_same_arguments_whenever_they_run(world, held):
    world.configure(disabled=[] if held else ['sync', 'fixes'])
    world.online = {'en': 50}

    world.run()

    source, translation = world.path('en.srt'), world.path('Translated.es.srt')
    (download_args, download_env), (translate_args, translate_env) = world.commands
    assert (download_args, download_env) == (['run', source, 'en', '50.0'], None)
    assert translate_args == ['run', translation, 'es', str(settings.translator.default_score)]
    assert translate_env == post_translation.build_post_translation_env(
        video_path=world.video, dest_srt_file=translation, from_lang='en', translated_language='Spanish',
        translated_language_code2='es', translated_language_code3='spa', episode_language='Japanese',
        episode_language_code2='ja', episode_language_code3='jpn', score=settings.translator.default_score,
        provider='google_translate', series_id=7, episode_id=1)


# --- the queue ---------------------------------------------------------------------------------------------------

@pytest.fixture
def queue(world, monkeypatch):
    real = JobsQueue()
    monkeypatch.setitem(settings.general, 'concurrent_jobs', 5)
    monkeypatch.setitem(settings.subsync, 'concurrent_syncs', 1)
    monkeypatch.setattr('app.jobs_queue.event_stream', lambda **_kw: None)
    monkeypatch.setattr(pipeline, 'jobs_queue', real)
    return real


def test_a_flow_sync_counts_against_the_concurrent_syncs_and_keeps_the_media_busy(world, queue):
    world.online = {'es': 50}
    world.enqueue()
    search = queue._reserve_next_runnable_job()
    pipeline.run_pipeline_search_stage(**search.kwargs, job_id=search.job_id)

    assert pipeline.has_active_job('episode', 1)
    queue.jobs_running_queue.remove(search)
    other = queue.feed_jobs_pending_queue('Syncing', 'subtitles.sync', 'sync_subtitles', kwargs={'srt_path': '/x.srt'})

    first = queue._reserve_next_runnable_job()
    assert (first.func, first.is_sync, first.queue_lane, first.flow_step) == (
        'run_pipeline_sync_stage', True, None, 'sync')
    assert queue._reserve_next_runnable_job() is None
    assert other


def test_an_outside_translation_waits_while_the_flow_synchronizes_its_source(world, queue):
    world.online = {'es': 50}
    world.enqueue()
    search = queue._reserve_next_runnable_job()
    pipeline.run_pipeline_search_stage(**search.kwargs, job_id=search.job_id)
    queue.jobs_running_queue.remove(search)
    queue.feed_jobs_pending_queue('Translate', 'm', 'translate', kwargs={'source_srt_file': world.path('es.srt')})

    assert queue._reserve_next_runnable_job().is_sync
    assert queue._reserve_next_runnable_job() is None


def test_the_queue_is_not_finished_while_the_flow_sync_is_pending(world, queue):
    world.online = {'es': 50}
    world.enqueue()

    queue._run_job()

    assert [job.flow_step for job in queue.jobs_pending_queue] == ['sync']
    assert world.named('queue.finished') == []

    queue._run_job()

    [finished] = world.named('queue.finished')
    assert finished.extra == {'finished': 2, 'failed': 0, 'cancelled': 0}


@pytest.fixture
def statuses(world, queue, monkeypatch):
    """The flow status of the media, which still misses the subtitle until the test says otherwise."""
    monkeypatch.setattr(pipeline_status, 'jobs_queue', queue)
    missing = {1: ['es']}
    monkeypatch.setattr(pipeline_status, 'get_missing_languages_map', lambda *_a: missing)

    def read():
        status = pipeline_status.get_flow_status('episode', [1])[1]
        return status['state'], status['step'], status['last']['stage'], status['last']['status']

    read.missing = missing
    return read


def test_the_flow_status_shows_a_waiting_sync_and_a_running_fix(world, queue, statuses, monkeypatch):
    seen = []
    real = pipeline.subtitles_apply_mods

    def spy(**kwargs):
        seen.append(statuses()[:2])
        return real(**kwargs)

    monkeypatch.setattr(pipeline, 'subtitles_apply_mods', spy)
    world.online = {'es': 50}
    world.enqueue()
    queue._run_job()

    # the subtitle is on disk, found by the search; nothing is said about a sync that has not run
    assert statuses() == ('queued', 'sync', 'search', 'resolved')

    queue._run_job()

    assert seen == [('running', 'fixes')]


@pytest.mark.parametrize('case, expected', [('download', ('search', 'resolved')),
                                            ('translation', ('translate', 'completed')),
                                            ('audio', ('audio', 'resolved_by_whisper')),
                                            ('source', ('search', 'queued_translate'))])
def test_a_removed_sync_job_leaves_a_status_the_screen_knows(world, queue, statuses, case, expected):
    if case == 'translation':
        world.configure(process=['translate', 'sync', 'fixes'])
    if case in ('translation', 'source'):
        world.online = {'en': 50}
    if case == 'download':
        world.online = {'es': 50}
    target = 'ja' if case == 'audio' else 'es'
    world.enqueue(targets=(target,))
    for _ in range({'download': 1, 'source': 1, 'translation': 2, 'audio': 2}[case]):
        queue._run_job()
    [waiting] = queue.jobs_pending_queue

    assert waiting.flow_step == 'sync'
    assert statuses()[2:] == expected

    queue.remove_job_from_pending_queue(waiting.job_id)
    statuses.missing.clear()

    assert statuses() == ('resolved', None, *expected)


# --- the chain stops: what is on disk is still announced ----------------------------------------------------------

@pytest.fixture
def inline_threads(monkeypatch):
    """What the queue runs in the background for a removed job runs right away."""
    monkeypatch.setattr('app.jobs_queue.Thread',
                        lambda target, **_kw: SimpleNamespace(start=target))


def closed(world, name):
    """How many times the command and the event of a file fired."""
    return (len([e for e in world.of('command') if e[1] == name]),
            len([e for e in world.of('event') if e[2] == name and e[1] != 'step.failed']))


def stopping_case(world, case):
    """Leave the sync job of a download, or of a translation, to be queued next; return the file it holds."""
    if case == 'download':
        world.online = {'es': 50}
        return 'es.srt', 1
    world.configure(process=['translate', 'sync', 'fixes'])
    world.online = {'en': 50}
    return 'Translated.es.srt', 2


@pytest.mark.parametrize('remove', ['one', 'all'])
@pytest.mark.parametrize('case', ['download', 'translation'])
def test_a_removed_sync_job_still_announces_the_file_once(world, queue, inline_threads, case, remove):
    name, jobs = stopping_case(world, case)
    world.enqueue()
    for _ in range(jobs):
        queue._run_job()
    [waiting] = queue.jobs_pending_queue
    assert closed(world, name) == (0, 0)

    if remove == 'one':
        queue.remove_job_from_pending_queue(waiting.job_id)
    else:
        queue.empty_jobs_queue('pending')

    assert closed(world, name) == (1, 1)
    assert world.of('sync') == []
    assert world.state(name)[0] is False


@pytest.mark.parametrize('case', ['download', 'translation'])
def test_a_cancelled_sync_job_still_announces_the_file_once(world, queue, monkeypatch, case):
    name, jobs = stopping_case(world, case)

    def cancelled(**_kwargs):
        raise JobCanceled()

    monkeypatch.setattr(sync, '_create_subsyncer', lambda: SimpleNamespace(sync=cancelled))
    world.enqueue()
    for _ in range(jobs + 1):
        queue._run_job()

    assert [job.status for job in queue.jobs_canceled_queue] == ['canceled']
    assert closed(world, name) == (1, 1)
    assert world.outcome['stage'] != 'sync'


def test_a_cancel_between_translate_and_fixes_announces_both_files_once(world, queue, monkeypatch):
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    world.configure(disabled=['sync'])
    world.online = {'es': 50, 'en': 50}
    real = world._translator

    def translator(*args, **kwargs):
        engine = real(*args, **kwargs)

        def run(job_id=None):
            result = engine.translate(job_id=job_id)
            queue.cancel_running_job(job_id)
            return result

        return SimpleNamespace(translate=run)

    monkeypatch.setattr(translate_main.TranslatorFactory, 'create_translator', translator)
    world.enqueue(targets=('es', 'fr'))
    queue._run_job()
    queue._run_job()

    assert [job.status for job in queue.jobs_canceled_queue] == ['canceled']
    assert closed(world, 'es.srt') == (1, 1)
    assert closed(world, 'Translated.fr.srt') == (1, 1)
    assert world.state('Translated.fr.srt') == (False, False)


def test_a_refused_hand_off_announces_the_file(world):
    world.online = {'es': 50}
    world.enqueue()
    world.monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', lambda **_kw: False)

    world.drain()

    assert closed(world, 'es.srt') == (1, 1)


def test_a_job_that_crashes_announces_the_file(world, monkeypatch):
    world.online = {'es': 50}
    world.enqueue()
    world.drain(limit=1)

    def crash(*_args):
        raise RuntimeError('database gone')

    monkeypatch.setattr(pipeline, '_load_media_context', crash)
    world.drain()

    assert closed(world, 'es.srt') == (1, 1)


def test_a_chain_that_resumes_announces_nothing_twice(world, queue, inline_threads):
    world.online = {'es': 50}
    world.enqueue()
    queue._run_job()
    [waiting] = queue.jobs_pending_queue
    queue.remove_job_from_pending_queue(waiting.job_id)

    pipeline.run_pipeline_sync_stage(**waiting.kwargs, job_id=99)

    assert closed(world, 'es.srt') == (1, 1)


# --- the name and flags of a file with remove_HI ------------------------------------------------------------------

@pytest.mark.parametrize('held', [False, True])
def test_the_flow_saves_a_download_under_the_name_remove_hi_gives_it(monkeypatch, tmp_path, held):
    from unittest import mock

    from subliminal_patch.core import Episode
    from subliminal_patch.subtitle import Subtitle
    from subtitles import download
    from subzero.language import Language

    for key, value in (('subzero_mods', 'remove_HI'), ('utf8_encode', False), ('chmod_enabled', False),
                       ('single_language', False), ('use_m49_language_tag', False)):
        monkeypatch.setitem(settings.general, key, value)
    monkeypatch.setitem(settings.embeddedsubtitles, 'prefer_embedded', False)
    monkeypatch.setitem(settings.flow, 'fixes_enabled', True)
    video = Episode(str(tmp_path / 'v.mkv'), 'Show', 1, 1)
    video.original_path = video.name
    subtitle = Subtitle(Language.rebuild(Language('eng'), hi=True))
    subtitle.content = b'1\n00:00:01,000 --> 00:00:02,000\n[DOOR SLAMS] Hello\n'
    subtitle.matches = set()
    saved = []

    with mock.patch.object(download, 'get_profiles_list', return_value={'originalFormat': False, 'items': []}), \
            mock.patch.object(download, '_get_pool_excluding') as pool, \
            mock.patch.object(download, '_get_language_obj', return_value=[Language('eng')]), \
            mock.patch.object(download, '_set_forced_providers'), \
            mock.patch.object(download, '_get_scores', return_value=(0, 100, {})), \
            mock.patch.object(download, 'get_video', return_value=video), \
            mock.patch.object(download, 'get_target_folder', return_value=None), \
            mock.patch.object(download, 'download_best_subtitles', return_value={video: [subtitle]}), \
            mock.patch.object(download, 'process_subtitle',
                              side_effect=lambda subtitle, **_kw: saved.append(subtitle)), \
            mock.patch.object(download, 'subliminal'):
        pool.return_value.providers = ['someprovider']
        list(download.generate_subtitles(video.name, ['en'], 'English', None, 'Show', 'series', 1,
                                         **({'hold': lambda **_kw: True} if held else {})))

    [result] = saved
    assert os.path.basename(result.storage_path) == 'v.en.srt'
    assert os.listdir(tmp_path) == ['v.en.srt']
    assert result.language.hi is False
    # the flow leaves the text to its Fixes step
    with open(result.storage_path) as handle:
        assert ('DOOR' in handle.read()) is held


@pytest.mark.parametrize('stage, label', [('existing', 'Existing subtitles'), ('sync', 'Timing sync'),
                                          ('fixes', 'Fixes'), ('audio', 'Generate from audio')])
def test_a_reason_names_the_step_as_the_screen_does(stage, label):
    reason = pipeline_status._reason_for({'stage': stage, 'status': 'something_else'})

    assert reason == f'Last {label} step: something else'


# --- outside the flow: the two switches --------------------------------------------------------------------------

@pytest.mark.parametrize('sync_on', [True, False])
def test_a_manual_pick_is_synchronized_by_the_step_switch(world, monkeypatch, sync_on):
    queued = []
    monkeypatch.setattr(sync, 'sync_subtitles', lambda **kwargs: queued.append(kwargs))
    monkeypatch.setitem(settings.flow, 'sync_enabled', sync_on)
    monkeypatch.setitem(settings.subsync, 'use_subsync', not sync_on)
    world.online = {'es': 50}

    list(world._generate(None, [('es', 'False', 'False')]))

    assert len(queued) == int(sync_on)
    assert world.of('command') == ([] if sync_on else [('command', 'es.srt')])


def test_removing_hi_in_the_flow_keeps_the_name_of_the_file(world, monkeypatch):
    monkeypatch.setitem(settings.general, 'subzero_mods', 'remove_HI')
    world.configure(disabled=['sync'])
    path = world.write('es.hi.srt')
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write('1\n00:00:01,000 --> 00:00:02,000\n[DOOR] Hello\n')
    monkeypatch.setattr(pipeline, '_search_online_without_whisper', lambda **_kw: None)
    entry = {'path': path, 'language': 'es', 'forced': False, 'hi': True, 'origin': 'extracted', 'score': None,
             'syncable': True, 'source': False, 'new': True, 'done': [], 'media_type': 'episode'}

    pipeline.run_pipeline_search_stage('episode', 1, target_languages=['es:hi'], job_id=1,
                                       flow_done=['existing', 'search'], flow_obtained=[entry])

    assert 'DOOR' not in world.read('es.hi.srt') and 'Hello' in world.read('es.hi.srt')
    assert not os.path.exists(world.path('es.srt'))


@pytest.mark.parametrize('engine', ['ffsubsync', 'lapse'])
def test_an_engine_that_cannot_run_reports_its_failure(monkeypatch, tmp_path, engine):
    from subtitles.tools import lapse, subsyncer

    for key, value in (('engine', engine), ('debug', False), ('lapse_url', ''), ('lapse_path', '/bin/true'),
                       ('use_subsync_threshold', False), ('force_audio', False), ('use_original_language', False),
                       ('auto_use_original_language', False)):
        monkeypatch.setitem(settings.subsync, key, value)
    monkeypatch.setitem(settings.flow, 'sync_enabled', True)
    for name in ('update_job_name', 'update_job_progress'):
        monkeypatch.setattr(sync.jobs_queue, name, lambda **_kw: None)

    def crash(*_args, **_kwargs):
        raise RuntimeError('crashed')

    monkeypatch.setattr(lapse.LapseSyncer, '_run_local', crash)
    monkeypatch.setattr(subsyncer.SubSyncer, '_run_in_subprocess', crash)
    monkeypatch.setattr(subsyncer, 'get_binary', lambda _name: '/bin/true')
    path = tmp_path / 'a.en.srt'
    path.write_text(SRT)
    failures = []

    sync.sync_subtitles(video_path=str(tmp_path / 'a.mkv'), srt_path=str(path), srt_lang='en', forced=False, hi=False,
                        percent_score=0, sonarr_series_id=1, sonarr_episode_id=2, job_id=9,
                        on_failure=failures.append)

    assert [str(error) for error in failures] == ['crashed']
    assert path.read_text() == SRT


@pytest.mark.parametrize('fixes_on, held, mods', [(True, False, ['remove_tags']), (False, False, []),
                                                  (True, True, [])])
def test_a_download_gets_modifications_only_outside_the_flow(monkeypatch, fixes_on, held, mods):
    from unittest import mock

    from subliminal_patch.core import Episode
    from subtitles import download
    from subzero.language import Language

    monkeypatch.setitem(settings.general, 'subzero_mods', 'remove_tags')
    monkeypatch.setitem(settings.general, 'utf8_encode', False)
    monkeypatch.setitem(settings.embeddedsubtitles, 'prefer_embedded', False)
    monkeypatch.setitem(settings.flow, 'fixes_enabled', fixes_on)
    video = Episode('/media/Show/S01E01.mkv', 'Show', 1, 1)
    video.original_path = video.name
    subtitle = SimpleNamespace(format='srt', matches=set(), mods=None)
    saved = []

    def save(_path, subtitles, **_kwargs):
        saved.extend(item.mods for item in subtitles)
        return []

    with mock.patch.object(download, 'get_profiles_list', return_value={'originalFormat': False, 'items': []}), \
            mock.patch.object(download, '_get_pool_excluding') as pool, \
            mock.patch.object(download, '_get_language_obj', return_value=[Language('eng')]), \
            mock.patch.object(download, '_set_forced_providers'), \
            mock.patch.object(download, '_get_scores', return_value=(0, 100, {})), \
            mock.patch.object(download, 'get_video', return_value=video), \
            mock.patch.object(download, 'get_target_folder', return_value=None), \
            mock.patch.object(download, 'download_best_subtitles', return_value={video: [subtitle]}), \
            mock.patch.object(download, 'save_subtitles', side_effect=save), \
            mock.patch.object(download, 'subliminal'):
        pool.return_value.providers = ['someprovider']
        list(download.generate_subtitles(video.name, ['en'], 'English', None, 'Show', 'series', 1,
                                         **({'hold': lambda **_kw: False} if held else {})))

    assert saved == [mods]


@pytest.mark.parametrize('fixes_on', [True, False])
def test_a_manual_pick_is_modified_by_the_step_switch(monkeypatch, fixes_on):
    from unittest import mock

    from subtitles import manual

    monkeypatch.setitem(settings.general, 'subzero_mods', 'remove_tags')
    monkeypatch.setitem(settings.flow, 'fixes_enabled', fixes_on)
    subtitle = SimpleNamespace(language=SimpleNamespace(hi=False, forced=False), hearing_impaired=False, mods=None)
    monkeypatch.setattr(manual, 'subtitle_cache', {'picked': subtitle})
    monkeypatch.setattr(manual, 'get_video', lambda *_a, **_kw: None)
    monkeypatch.setattr(manual, 'subliminal', mock.MagicMock())

    manual.manual_download_subtitle('/media/a.mkv', 'English', 'False', 'False', 'picked', 'someprovider', None,
                                    'Show', 'series', False, profile_id=1)

    assert subtitle.mods == (['remove_tags'] if fixes_on else [])


@pytest.mark.parametrize('sync_on', [True, False])
@pytest.mark.parametrize('fixes_on', [True, False])
def test_an_upload_follows_the_step_switches(monkeypatch, emitted, tmp_path, sync_on, fixes_on):
    from io import BytesIO
    from unittest import mock

    from subtitles import upload

    queued, refreshed, saved = [], [], []
    metadata = SimpleNamespace(profileId=None, sonarrSeriesId=7, sonarrEpisodeId=42, radarrId=5, imdbId='tt',
                               season=1, episode=2, tvdbId=1, tmdbId=2, audio_language=None)
    monkeypatch.setattr(upload, 'database', mock.MagicMock(**{'execute.return_value.first.return_value': metadata}))
    for name in ('store_subtitles', 'history_log', 'event_stream'):
        monkeypatch.setattr(upload, name, lambda *a, **kw: None)
    monkeypatch.setattr(upload, 'notify_sonarr', refreshed.append)
    monkeypatch.setattr(upload, 'get_profiles_list', lambda profile_id: {})
    monkeypatch.setattr(upload, 'get_audio_profile_languages', lambda *_a: [])

    def save(_path, subtitles, **_kwargs):
        saved.extend(item.mods for item in subtitles)
        return [SimpleNamespace(storage_path=str(tmp_path / 'v.es.srt'))]

    monkeypatch.setattr(upload, 'save_subtitles', save)
    monkeypatch.setattr(sync.jobs_queue, 'add_job_from_function', lambda name, **_kw: queued.append(name))
    for key, value in (('use_postprocessing', False), ('subzero_mods', 'remove_tags'), ('utf8_encode', False),
                       ('chmod_enabled', False)):
        monkeypatch.setitem(settings.general, key, value)
    monkeypatch.setitem(settings.flow, 'sync_enabled', sync_on)
    monkeypatch.setitem(settings.flow, 'fixes_enabled', fixes_on)
    monkeypatch.setitem(settings.subsync, 'use_subsync', not sync_on)

    upload.manual_upload_subtitle(path=str(tmp_path / 'v.mkv'), language='es', forced=False, hi=False,
                                  media_type='series', subtitle=BytesIO(SRT.encode()), audio_language=None,
                                  sonarrSeriesId=7, sonarrEpisodeId=42, filename='v.srt', job_id=1)

    assert saved == [['remove_tags'] if fixes_on else []]
    assert len(queued) == int(sync_on)
    # without a sync job Sonarr is refreshed right away; with one, when it ends
    assert refreshed == ([] if sync_on else [7])


# --- a subtitle already on disk is never downloaded over ---------------------------------------------------------

MINE = '1\n00:00:01,000 --> 00:00:02,000\n<i>my hand-made subtitle</i>\n'


def mine(world, suffix):
    path = world.path(suffix)
    with open(path, 'w', encoding='utf-8') as handle:
        handle.write(MINE)
    return path


@pytest.mark.parametrize('media_type', ['episode', 'movie'])
@pytest.mark.parametrize('targets', [('es',), ('es', 'fr')])
@pytest.mark.parametrize('order, disabled', [(['existing', 'search', 'audio'], ['existing', 'audio']),
                                             (['search', 'existing', 'audio'], ['audio']),
                                             (['existing', 'search', 'audio'], ['audio'])])
@pytest.mark.parametrize('suffix', ['en.srt', 'en.hi.srt'])
def test_search_never_downloads_over_a_source_on_disk(monkeypatch, tmp_path, media_type, targets, order, disabled,
                                                      suffix):
    pipeline_status.clear_stage_outcomes()
    world = World(monkeypatch, tmp_path, media_type)
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    world.configure(disabled=disabled, obtain_order=order)
    mine(world, suffix)
    world.online = {'en': 50}

    world.run(targets=targets)

    assert world.read(suffix) == MINE
    assert world.of('sync') == []
    assert world.named('subtitle.downloaded') == []
    assert world.history == []
    assert [entry for entry in world.of('command', 'event') if entry[-1] in (suffix, 'en.srt')] == []
    used = 'existing' not in disabled
    assert [entry[1] for entry in world.of('translate')] == ([suffix] * len(targets) if used else [])


@pytest.mark.parametrize('suffix', ['en.vtt', 'en.sub', 'en.ass', 'Translated.en.srt'])
@pytest.mark.parametrize('disabled', [['audio'], ['existing', 'audio']])
def test_a_file_a_download_cannot_write_over_does_not_stop_the_search(world, suffix, disabled):
    # A download is saved as .srt under the plain name, so none of these is written over
    world.configure(disabled=disabled)
    mine(world, suffix)
    world.online = {'en': 50}

    world.run()

    # Translated from the download, or from the file itself when Existing subtitles is on and can read it (the
    # translation then keeps that file's format)
    assert world.read(suffix) == MINE
    assert [entry[2].split('.')[:2] for entry in world.of('translate')] == [['Translated', 'es']]
    if 'existing' in disabled:
        assert os.path.isfile(world.path('en.srt'))


@pytest.mark.parametrize('suffix', ['en.vtt', 'en.ass'])
def test_a_download_kept_in_its_own_format_is_not_saved_over_a_file_of_that_name(world, monkeypatch, suffix):
    # With a profile that keeps the original format the download could take the extension of the file on disk
    monkeypatch.setattr(pipeline, '_keeps_original_format', lambda _run: True)
    world.configure(disabled=['existing', 'audio'])
    mine(world, suffix)
    world.online = {'en': 50}

    world.run()

    assert world.read(suffix) == MINE
    assert world.named('subtitle.downloaded') == []
    assert not os.path.isfile(world.path('en.srt'))


def test_search_never_downloads_over_the_only_file_of_single_language_mode(world, monkeypatch):
    monkeypatch.setitem(settings.general, 'single_language', True)
    world.configure(disabled=['existing', 'audio'])
    mine(world, 'srt')
    asked = []
    monkeypatch.setattr('subtitles.download.generate_subtitles',
                        lambda _v, languages, *_a, **_kw: asked.append(languages[0][0]) or iter(()))

    world.run()

    assert asked == ['es']
    assert world.read('srt') == MINE


def test_a_file_the_run_downloaded_is_the_source_without_existing_subtitles(world):
    world.configure(disabled=['existing', 'audio'])
    world.online = {'en': 50}

    world.run(targets=('en', 'es'))

    assert [entry[1:] for entry in world.of('translate')] == [('en.srt', 'Translated.es.srt')]
    assert world.history == [1]


# --- fixes of a file whose language is not known -----------------------------------------------------------------

def test_fixes_skips_a_file_whose_language_is_not_known(world, monkeypatch):
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', [])
    world.configure(process=['fixes', 'translate', 'sync'], disabled=['audio'])
    monkeypatch.setattr(pipeline, 'find_embedded_source_track', lambda _v, code2, exclude_code2=None, hi=None: (
        EmbeddedSubtitleTrack(stream_index=2, codec_name='subrip', extension='.srt', ffmpeg_format='srt',
                              language_code2=None, hi=False) if code2 == 'auto' else None))

    world.run()

    assert world.errors == []
    assert world.named('step.failed') == []
    assert world.read('srt') == SRT
    assert [entry[:2] for entry in world.of('translate')] == [('translate', 'srt')]
    assert len(world.named('subtitle.extracted')) == len(world.named('subtitle.translated')) == 1


# --- rules pinned ------------------------------------------------------------------------------------------------

def test_a_download_from_a_blacklisted_provider_is_not_synchronized(world, monkeypatch):
    monkeypatch.setitem(settings.subsync.checker, 'blacklisted_providers', ['opensubtitlescom'])
    world.online = {'es': 50}

    world.run()

    assert world.of('sync') == []
    assert world.journal == announced('es.srt')


def test_a_file_obtained_for_two_targets_is_processed_and_announced_once(world, monkeypatch):
    real, fixed = pipeline.subtitles_apply_mods, []
    monkeypatch.setattr(pipeline, 'subtitles_apply_mods', lambda **kw: fixed.append(kw) or real(**kw))
    world.online = {'es': 50}

    # the provider gives both kinds under the same name
    world.run(targets=('es', 'es:hi'))

    assert world.journal == [('sync', 'es.srt'), *announced('es.srt')]
    assert len(fixed) == 1


def test_a_step_that_failed_is_not_reported_again_by_a_later_job(world, monkeypatch):
    def broken(**_kwargs):
        raise RuntimeError('bad cue')

    monkeypatch.setattr(pipeline, 'subtitles_apply_mods', broken)
    world.configure(process=['fixes', 'translate', 'sync'], obtain_order=['existing', 'audio', 'search'],
                    disabled=['sync'])
    # audio stays on: it keeps Search after the round that finds the source
    world.embedded = {'en'}
    world.online = {'es': 50}

    world.run(targets=('es', 'es:forced'))

    assert [job['queue_lane'] for job in world.jobs] == ['search', 'translate', 'search']
    assert world.of('command')[-1] == ('command', 'es.srt')
    assert [event.extra for event in world.named('step.failed')] == [{'step': 'fixes'}]


def test_a_sync_job_that_finds_no_video_announces_the_file_once(world):
    world.online = {'es': 50}
    world.enqueue()
    world.drain(limit=1)
    os.remove(world.video)

    world.drain()

    assert world.results[-1]['status'] == 'missing_video'
    assert closed(world, 'es.srt') == (1, 1)


def holding_case(world, stage):
    """Make the job of ``stage`` write a file that Process still has to act on; return how many jobs come first."""
    if stage == 'search':
        world.online = {'es': 50}
        return 'es', 'es.srt', 0
    return 'ja', 'Whisper.ja.srt', 1


@pytest.mark.parametrize('stop', ['cancel', 'crash'])
@pytest.mark.parametrize('stage', ['search', 'audio'])
def test_a_search_or_audio_job_that_stops_announces_what_it_wrote(world, monkeypatch, stage, stop):
    target, name, before = holding_case(world, stage)
    world.enqueue(targets=(target,))
    world.drain(limit=before)
    error = JobCanceled() if stop == 'cancel' else RuntimeError('queue gone')

    def stops(*_args, **_kwargs):
        raise error

    # the hand-off to the sync job is where the job stops
    monkeypatch.setattr(pipeline.jobs_queue, 'feed_jobs_pending_queue', stops)
    with pytest.raises(type(error)):
        getattr(pipeline, world.jobs[before]['func'])(**world.jobs[before]['kwargs'], job_id=before + 1)

    assert len([event for event in world.of('event') if event[2] == name]) == 1


@pytest.mark.parametrize('lane', ['whisper', 'search'])
def test_a_removed_search_or_audio_job_announces_what_the_run_wrote(world, queue, inline_threads, monkeypatch,
                                                                    lane):
    monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    world.configure(obtain_order=['existing', 'audio', 'search'])
    world.embedded = {'es'}
    world.transcription = (None, None)
    world.enqueue(targets=('es', 'fr'))
    for _ in range(1 if lane == 'whisper' else 2):
        queue._run_job()
    [waiting] = queue.jobs_pending_queue
    assert waiting.queue_lane == lane
    assert closed(world, 'es.srt') == (0, 0)

    queue.remove_job_from_pending_queue(waiting.job_id)

    assert len([event for event in world.of('event') if event[2] == 'es.srt']) == 1
