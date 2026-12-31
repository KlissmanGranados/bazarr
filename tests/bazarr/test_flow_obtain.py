# coding=utf-8
"""Obtain: two rounds per missing target with audio at its place, and the hand-over to Translate (D13)."""
import os
from types import SimpleNamespace

import pytest

from app.config import settings
from subtitles.tools import pipeline

from test_flow_engine import AUDIO_JOB, LABEL, SEARCH_JOB, SRT, flow, queue, translate_job  # noqa: F401

pytestmark = pytest.mark.usefixtures('media_records')


@pytest.fixture
def recorded(monkeypatch):
    calls = []
    monkeypatch.setattr('subtitles.wanted_state.record_failed_subtitle_attempts',
                        lambda media_type, media_id, languages: calls.append(languages))
    return calls


def of(emitted, name):
    return [event for event in emitted if event.name == name]


def obtained(flow, job=-1):
    """(file suffix, language, origin, score) of what the job was handed."""
    return [(os.path.basename(item['path']).replace('Show - S01E01.', ''), item['language'], item['origin'],
             item['score']) for item in flow.jobs[job]['kwargs'].get('flow_obtained', [])]


def files(flow):
    return sorted(name.replace('Show - S01E01.', '') for name in os.listdir(flow.tmp_path) if name.endswith('.srt'))


# --- the second round ------------------------------------------------------------------------------------------

@pytest.mark.parametrize('where, calls, origin', [
    ('disk', [('online', 'es'), ('translate', 'en', 'es')], 'disk'),
    ('embedded', [('online', 'es'), ('extract', 'en'), ('translate', 'en', 'es')], 'extracted'),
    ('online', [('online', 'es'), ('online', 'en'), ('translate', 'en', 'es')], 'downloaded'),
])
def test_the_second_round_finds_a_source_and_hands_it_over(flow, where, calls, origin):
    if where == 'disk':
        flow.write('en.srt')
    elif where == 'embedded':
        flow.embedded = {'en'}
    else:
        flow.online = {'en'}

    flow.run()

    assert flow.queued == [SEARCH_JOB, translate_job('en')]
    assert flow.calls == calls
    assert obtained(flow) == [('en.srt', 'en', origin, None)]
    assert files(flow) == ['Translated.es.srt', 'en.srt']
    assert flow.jobs[1]['flow_step'] == 'translate'
    assert (flow.outcome['stage'], flow.outcome['status']) == ('translate', 'completed')


@pytest.mark.parametrize('disabled, calls', [
    # without "existing" neither a file on disk nor an embedded track is a source
    (['existing'], [('online', 'es'), ('online', 'en'), ('translate', 'en', 'es')]),
    # without "search" no provider is asked, for the target or for a source
    (['search'], [('translate', 'en', 'es')]),
    (['audio'], [('online', 'es'), ('translate', 'en', 'es')]),
])
def test_a_step_that_is_off_takes_part_in_neither_round(flow, disabled, calls):
    flow.configure(disabled=disabled)
    flow.write('en.srt')
    flow.online = {'en'}

    flow.run()

    assert flow.calls == calls
    assert flow.queued == [SEARCH_JOB, translate_job('en')]


def test_without_translate_there_is_no_second_round(flow):
    flow.configure(disabled=['translate', 'audio'])
    flow.write('en.srt')
    flow.embedded = {'en'}
    flow.online = {'en'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.calls == [('online', 'es')]
    assert files(flow) == ['en.srt']


# --- audio at its place ----------------------------------------------------------------------------------------

def test_audio_between_the_other_steps_splits_both_rounds(flow):
    flow.configure(obtain=['existing', 'audio', 'search'])
    flow.transcription = (None, None)

    flow.run()

    assert flow.queued == [SEARCH_JOB, AUDIO_JOB, SEARCH_JOB]
    assert flow.calls == [('transcribe',), ('online', 'es'), ('online', 'en')]


def test_the_steps_before_audio_do_both_rounds_before_it(flow):
    flow.configure(obtain=['existing', 'audio', 'search'])
    flow.embedded = {'en'}
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [SEARCH_JOB, translate_job('en')]
    assert flow.calls == [('extract', 'en'), ('translate', 'en', 'es')]


def test_a_dependency_inside_obtain_changes_the_order(flow):
    flow.configure(search=['audio'])
    flow.online = {'es'}

    flow.run()

    # existing (both rounds), audio, search
    assert flow.queued == [SEARCH_JOB, AUDIO_JOB, translate_job('ja')]
    assert flow.online_calls == []


def test_audio_without_translate_serves_a_target_in_the_audio_language(flow):
    flow.configure(disabled=['translate'])

    flow.run(targets=('ja',))

    assert flow.queued == [SEARCH_JOB, AUDIO_JOB]
    assert flow.calls == [('online', 'ja'), ('transcribe',)]
    assert files(flow) == ['Whisper.ja.srt']
    assert flow.outcome['status'] == 'resolved_by_whisper'


def test_audio_first_without_translate_leaves_another_language_to_the_other_steps(flow):
    flow.configure(obtain=['audio', 'existing', 'search'], disabled=['translate'])
    flow.online = {'es'}

    flow.run()

    assert flow.queued == [SEARCH_JOB]
    assert flow.calls == [('online', 'es')]
    assert files(flow) == ['es.srt']


def test_audio_without_translate_and_an_untagged_track_transcribes_and_translates_nothing(flow, recorded):
    flow.configure(disabled=['translate'])
    flow.monkeypatch.setattr(pipeline, '_audio_languages', lambda _metadata: [])

    flow.run(trigger='wanted')

    assert flow.queued == [SEARCH_JOB, AUDIO_JOB]
    assert flow.calls == [('online', 'es'), ('transcribe',)]
    assert files(flow) == ['Whisper.ja.srt']
    assert flow.outcome['status'] == 'no_result'
    assert recorded == [['es']]


def test_a_transcription_in_another_language_is_the_source_to_translate(flow):
    flow.run()

    assert flow.queued == [SEARCH_JOB, AUDIO_JOB, translate_job('ja')]
    assert obtained(flow) == [('Whisper.ja.srt', 'ja', 'audio', None)]


def test_an_earlier_transcription_is_handed_over_as_a_file_on_disk(flow):
    flow.write('Whisper.ja.srt')

    flow.run()

    assert obtained(flow) == [('Whisper.ja.srt', 'ja', 'disk', None)]


# --- what was obtained -----------------------------------------------------------------------------------------

def test_a_downloaded_source_is_handed_over_with_its_score(flow, monkeypatch):
    real = _REAL_SEARCH

    def generate(_video, languages, *_args, **_kwargs):
        code = languages[0][0]
        if code == 'en':
            path = flow.write('en.srt')
            yield SimpleNamespace(subs_path=path, event_fields={'score': 81.5})

    monkeypatch.setattr(pipeline, '_search_online_without_whisper', real)
    monkeypatch.setattr('app.get_providers.get_providers', lambda: ['opensubtitlescom'])
    monkeypatch.setattr('subtitles.download.generate_subtitles', generate)
    monkeypatch.setattr(pipeline, '_load_search_fields', lambda _t, _id: {'profile_id': 1})
    monkeypatch.setattr(pipeline, '_index_media_subtitles', lambda *_a, **_kw: None)

    flow.run()

    assert obtained(flow) == [('en.srt', 'en', 'downloaded', 81.5)]


def test_a_file_that_the_extraction_found_on_disk_is_handed_over_as_such(flow, monkeypatch):
    monkeypatch.setattr(pipeline, 'extract_and_persist_embedded_subtitle', _REAL_EXTRACT)
    monkeypatch.setattr(pipeline, '_load_existing_subtitles', lambda _t, _id: [])
    flow.configure(disabled=['search'])
    flow.embedded = {'en'}
    flow.write('en.srt')
    monkeypatch.setattr(pipeline, 'find_external_source_subtitle', lambda *_a, **_kw: None)

    flow.run()

    assert obtained(flow) == [('en.srt', 'en', 'disk', None)]


def test_what_was_obtained_travels_through_every_hand_off(flow):
    flow.monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    flow.configure(obtain=['existing', 'audio', 'search'])
    flow.embedded = {'es'}
    flow.transcription = (None, None)

    flow.run(targets=('es', 'fr'))

    assert [job['queue_lane'] for job in flow.jobs] == ['search', 'whisper', 'search']
    assert [obtained(flow, job) for job in (1, 2)] == [[('es.srt', 'es', 'extracted', None)]] * 2


# --- several targets -------------------------------------------------------------------------------------------

def test_a_source_found_for_one_target_serves_the_others(flow):
    flow.monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    flow.embedded = {'en'}

    flow.run(targets=('es', 'fr'))

    assert [job['queue_lane'] for job in flow.jobs] == ['search', 'translate']
    assert flow.calls == [('online', 'es'), ('online', 'fr'), ('extract', 'en'), ('translate', 'en', 'es'),
                          ('translate', 'en', 'fr')]


def test_an_unreadable_source_track_is_extracted_once_for_all_the_targets(flow, recorded):
    flow.monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    flow.embedded = {'en'}
    flow.configure(disabled=['search', 'audio'])
    tries = []

    def unreadable(*_args, **_kwargs):
        tries.append(True)
        raise pipeline.EmbeddedSubtitlesExtractionError('bad track')

    flow.monkeypatch.setattr(pipeline, 'extract_and_persist_embedded_subtitle', _REAL_EXTRACT)
    flow.monkeypatch.setattr(pipeline, 'extract_embedded_track', unreadable)

    flow.run(targets=('es', 'fr'), trigger='wanted')

    assert len(tries) == 1
    assert recorded == [['es', 'fr']]


def test_an_unreadable_track_that_reports_its_failure_is_extracted_once(flow, monkeypatch):
    flow.monkeypatch.setitem(settings.translator, 'auto_translate_pairs', ['en:es', 'en:fr'])
    flow.embedded = {'en'}
    flow.online = {'en'}
    tries = []

    def unreadable(*_args, **_kwargs):
        tries.append(True)
        pipeline._report_step_error(RuntimeError('cannot extract'))

    monkeypatch.setattr(pipeline, 'extract_and_persist_embedded_subtitle', unreadable)

    flow.run(targets=('es', 'fr'))

    assert len(tries) == 1
    assert flow.queued[-1][1] == 'translate'


# --- a failed translation and a source that is not there -------------------------------------------------------

def test_a_failed_translation_ends_the_flow_of_that_subtitle(flow, emitted, recorded):
    flow.write('en.srt')
    flow.translation_error = RuntimeError('translator down')

    flow.run(trigger='wanted')

    assert flow.queued == [SEARCH_JOB, translate_job('en')]
    assert ('transcribe',) not in flow.calls
    [failed] = of(emitted, 'step.failed')
    assert (failed.extra, failed.message) == ({'step': 'translate'}, 'The Translate step failed: translator down')
    [none] = of(emitted, 'flow.no_result')
    assert none.extra == {'targets': ['es']}
    assert recorded == [['es']]
    assert flow.errors == [flow.translation_error]


def test_a_failed_translation_leaves_the_other_targets_alone(flow, emitted, recorded):
    original = flow._translate

    def fail_spanish(**kwargs):
        if kwargs['to_lang'] == 'es':
            raise RuntimeError('no spanish')
        return original(**kwargs)

    flow.monkeypatch.setattr(pipeline, 'translate_subtitles_file', fail_spanish)
    flow.write('en.srt')

    flow.run(targets=('es', 'fr'), trigger='wanted')

    assert [job['queue_lane'] for job in flow.jobs] == ['search', 'translate']
    assert files(flow) == ['Translated.fr.srt', 'en.srt']
    assert [e.extra for e in of(emitted, 'flow.no_result')] == [{'targets': ['es']}]
    assert recorded == [['es']]


def test_a_forced_target_goes_on_after_a_failed_translation_and_the_run_ends_once(flow, emitted, recorded):
    flow.configure(obtain=['existing', 'audio', 'search'])
    flow.embedded = {'en'}
    flow.translation_error = RuntimeError('translator down')

    flow.run(targets=('es', 'es:forced'), trigger='wanted')

    assert [job['queue_lane'] for job in flow.jobs] == ['search', 'translate', 'search']
    assert flow.calls == [('extract', 'en'), ('translate', 'en', 'es'), ('online', 'es', 'forced')]
    assert [e.extra for e in of(emitted, 'flow.no_result')] == [{'targets': ['es', 'es:forced']}]
    assert recorded == [['es', 'es:forced']]
    assert len(of(emitted, 'step.failed')) == 1


def test_a_source_that_is_gone_is_no_failed_translation(flow, emitted):
    flow.configure(obtain=['existing', 'audio', 'search'])
    source = flow.write('en.srt')
    pipeline.enqueue_subtitle_pipeline('episode', 1, target_languages=['es'])
    pipeline.run_pipeline_search_stage(**flow.jobs[0]['kwargs'], job_id=1)
    os.remove(source)
    flow.transcription = (None, None)

    done = 1
    while done < len(flow.jobs):
        job = flow.jobs[done]
        done += 1
        getattr(pipeline, job['func'])(**job['kwargs'], job_id=done)

    assert [job['queue_lane'] for job in flow.jobs] == ['search', 'translate', 'whisper', 'search']
    assert flow.calls == [('transcribe',), ('online', 'es'), ('online', 'en')]
    assert of(emitted, 'step.failed') == []
    assert len(of(emitted, 'flow.no_result')) == 1


# --- flagged targets -------------------------------------------------------------------------------------------

@pytest.mark.parametrize('target', ['es:forced', 'es:hi'])
def test_a_flagged_target_only_takes_the_first_round(flow, target):
    flow.embedded = {'en'}
    flow.write('en.srt')

    flow.run(targets=(target,))

    assert flow.queued == [SEARCH_JOB]
    assert flow.calls == [('online', 'es', target.split(':')[1])]


# --- the hold of a translation ---------------------------------------------------------------------------------

def test_the_translation_is_still_held_for_the_sync_with_the_sync_step_off(flow):
    # the timing sync of a download is still decided by its own setting
    flow.configure(disabled=['sync'])
    flow.write('en.srt')

    flow.run()

    assert flow.jobs[1]['wait_for_sync'] is True


# --- messages and source failures ------------------------------------------------------------------------------

@pytest.mark.parametrize('found', [True, False])
def test_a_source_that_could_not_be_extracted_is_reported_only_without_another(flow, emitted, monkeypatch, found):
    flow.configure(disabled=['audio'])
    flow.embedded = {'en'}
    flow.online = {'en'} if found else set()
    monkeypatch.setattr(pipeline, 'extract_and_persist_embedded_subtitle',
                        lambda *_a, **_kw: pipeline._report_step_error(RuntimeError('cannot extract')))

    flow.run()

    assert [e.message for e in of(emitted, 'step.failed')] == (
        [] if found else ['The Existing subtitles step failed: cannot extract'])


def test_a_failed_search_is_named_as_the_screen_does(flow, emitted):
    flow.configure(disabled=['translate', 'audio'])
    flow.broken = {'online': RuntimeError('boom')}

    flow.run()

    assert [e.message for e in of(emitted, 'step.failed')] == ['The Search online step failed: boom']


_REAL_SEARCH = pipeline._search_online_without_whisper
_REAL_EXTRACT = pipeline.extract_and_persist_embedded_subtitle
