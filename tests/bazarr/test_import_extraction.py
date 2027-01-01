# coding=utf-8
"""Every text subtitle of an imported video is saved next to it with a single read, before the flow runs."""

import json
import os
import subprocess
from types import SimpleNamespace

import pytest

import app.jobs_queue as queue_module
from app.config import settings
from app.jobs_queue import EXTRACTION_ROLE, JobsQueue
from subliminal_patch.core import search_external_subtitles
from subtitles.embedded import EmbeddedSubtitlesExtractionError
from subtitles.origin import _from_file_name
from subtitles.tools import import_extraction, pipeline, pipeline_status
from subtitles.tools.translate import auto_translate
from utilities.binaries import get_binary

SRT = '1\n00:00:01,000 --> 00:00:02,000\n{}\n\n'


@pytest.fixture
def world(tmp_path, monkeypatch):
    """A real video with: English, English SDH, forced Spanish, a commentary, one without language and an ASS one."""
    tracks = [('eng', 'English', 0, 'srt'), ('eng', 'English SDH', 0, 'srt'), ('spa', 'Forced', 'forced', 'srt'),
              ('eng', 'Director commentary', 0, 'srt'), (None, '', 0, 'srt'), ('fre', 'French', 0, 'ass')]
    command = [get_binary('ffmpeg'), '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=16x16:d=3']
    for index, _ in enumerate(tracks):
        source = tmp_path / f'source{index}.txt'
        source.write_text(SRT.format(f'track {index}'))
        command += ['-f', 'srt', '-i', str(source)]
    command += ['-map', '0:v']
    for index, (language, title, disposition, codec) in enumerate(tracks):
        command += ['-map', f'{index + 1}:0', f'-c:s:{index}', codec, f'-metadata:s:s:{index}', f'title={title}',
                    f'-disposition:s:{index}', str(disposition)]
        if language:
            command += [f'-metadata:s:s:{index}', f'language={language}']
    folder = tmp_path / 'movie'
    folder.mkdir()
    video = folder / 'Movie.mkv'
    subprocess.run([*command, str(video)], check=True)

    queue = JobsQueue()
    monkeypatch.setattr(queue_module, 'event_stream', lambda *a, **k: None)
    monkeypatch.setattr(import_extraction, 'jobs_queue', queue)
    monkeypatch.setattr(import_extraction, '_extracted', {})
    monkeypatch.setattr(import_extraction, '_index', lambda *media: indexed.append(media))
    monkeypatch.setattr(import_extraction.path_mappings, 'path_replace_movie', lambda path: path)
    monkeypatch.setattr(pipeline, '_is_excluded', lambda *a: world.excluded)
    monkeypatch.setattr(pipeline, '_load_media_context',
                        lambda *a: (SimpleNamespace(title='Movie'), str(world.video), 'Movie'))
    monkeypatch.setitem(settings.general, 'subfolder', 'current')
    monkeypatch.setitem(settings.general, 'use_m49_language_tag', False)
    monkeypatch.setitem(settings.general, 'default_und_embedded_subtitles_lang', '')
    monkeypatch.setitem(settings.flow, 'extract_on_import', True)
    reads = []
    real = auto_translate._run_extraction
    monkeypatch.setattr(auto_translate, '_run_extraction', lambda *a: reads.append(a[0]) or real(*a))
    indexed = []
    world = SimpleNamespace(video=video, folder=folder, queue=queue, reads=reads, indexed=indexed, excluded=False)
    return world


EXPECTED = ['Movie.Track01.en.srt', 'Movie.Track02.en.hi.srt', 'Movie.Track03.es.forced.srt',
            'Movie.Track04.Commentary.en.srt', 'Movie.Track05.srt', 'Movie.Track06.fr.ass']


def _files(world):
    return sorted(name for name in os.listdir(world.folder) if not name.endswith('.mkv'))


def _extract(**kwargs):
    return import_extraction.extract_imported_subtitles('movie', 5, **kwargs)


def test_saves_every_text_track_with_one_read(world, emitted):
    _extract()

    assert _files(world) == EXPECTED
    for index, name in enumerate(EXPECTED):
        assert f'track {index}' in (world.folder / name).read_text()
    assert len(world.reads) == 1
    assert world.indexed == [('movie', 5)]
    assert [event.name for event in emitted] == ['subtitle.extracted']


def test_the_same_video_is_not_read_again(world):
    assert _extract() and _extract()
    assert len(world.reads) == 1


def test_a_replaced_video_renews_only_its_own_files(world):
    (world.folder / 'Movie.en.srt').write_text('downloaded')
    (world.folder / 'Movie.Track99.de.srt').write_text('of the previous video')
    (world.folder / 'Movie.Track01.en.srt').write_text('of the previous video')
    (world.folder / 'Movie 2.Track01.en.srt').write_text('of another video')

    _extract()

    assert _files(world) == sorted([*EXPECTED, 'Movie.en.srt', 'Movie 2.Track01.en.srt'])
    assert (world.folder / 'Movie.en.srt').read_text() == 'downloaded'
    assert 'track 0' in (world.folder / 'Movie.Track01.en.srt').read_text()


def test_the_files_of_a_replaced_video_with_another_name_are_removed(world):
    (world.folder / 'Old.Track01.en.srt').write_text('old')
    (world.folder / 'Old.en.srt').write_text('downloaded')
    _extract(replaced_video=str(world.folder / 'Old.mkv'))
    assert _files(world) == sorted([*EXPECTED, 'Old.en.srt'])


def test_a_read_cut_short_saves_nothing(world, tmp_path, monkeypatch):
    fake = tmp_path / 'ffmpeg'
    fake.write_text('#!/bin/sh\nfor out; do :; done\necho half > "$out"\necho "Input/output error" >&2\n')
    fake.chmod(0o755)
    monkeypatch.setattr(auto_translate, 'get_binary',
                        lambda name: str(fake) if name == 'ffmpeg' else get_binary(name))
    with pytest.raises(EmbeddedSubtitlesExtractionError, match='could not be read to the end'):
        _extract()
    assert _files(world) == []


def test_a_video_that_cannot_be_inspected_is_a_failure(world):
    world.video.write_bytes(b'not a video')
    with pytest.raises(EmbeddedSubtitlesExtractionError, match='could not inspect'):
        _extract()


def test_a_video_without_text_tracks_is_not_read(world, monkeypatch):
    streams = {'streams': [{'index': 2, 'codec_type': 'subtitle', 'codec_name': 'hdmv_pgs_subtitle'}]}
    monkeypatch.setattr(auto_translate.subprocess, 'run',
                        lambda *a, **k: SimpleNamespace(stdout=json.dumps(streams).encode()))
    assert _extract() == []
    assert world.reads == []


def test_bazarr_recognizes_the_files(world):
    _extract()
    found = {name: (language and (language.alpha3, language.forced, language.hi))
             for name, language in search_external_subtitles(str(world.video)).items()}
    assert found == {
        'Movie.Track01.en.srt': ('eng', False, False), 'Movie.Track02.en.hi.srt': ('eng', False, True),
        'Movie.Track03.es.forced.srt': ('spa', True, False), 'Movie.Track05.srt': None,
        'Movie.Track06.fr.ass': ('fra', False, False)}  # not the commentary
    assert {_from_file_name(f'/x/{name}')['kind'] for name in EXPECTED} == {'extracted'}
    assert _from_file_name('/x/Movie.Translated.es.srt')['kind'] == 'translated'
    assert _from_file_name('/x/Movie.en.srt')['kind'] == 'unknown'


def test_the_flow_uses_the_files(world):
    _extract()
    video = str(world.video)

    def source(language, **kwargs):
        found = auto_translate.find_external_source_subtitle(video, language, **kwargs)
        return found and os.path.basename(found.path)

    assert source('en') == 'Movie.Track01.en.srt'
    assert source('auto', exclude_code2='es') == 'Movie.Track01.en.srt'
    assert auto_translate.has_target_subtitle(video, 'fr')
    assert auto_translate.has_target_subtitle(video, 'es', forced=True)
    assert not auto_translate.has_target_subtitle(video, 'es')
    for name in EXPECTED[:4] + EXPECTED[5:]:
        if name != 'Movie.Track04.Commentary.en.srt':
            os.remove(world.folder / name)
    assert source('en') is None
    assert source('auto', exclude_code2='es') == 'Movie.Track05.srt'


def test_the_flow_still_ignores_what_it_cannot_use(world):
    tracks = auto_translate.probe_embedded_subtitles(str(world.video), include_unknown_language=True)
    assert [track.stream_index for track in tracks] == [1, 2, 3, 5, 6]


def _changed(world, **kwargs):
    values = {'old_file_id': 1, 'new_file_id': 2, 'old_path': str(world.video), 'new_path': str(world.video)}
    import_extraction.video_changed('movie', 5, **{**values, **kwargs})
    return [job.kwargs for job in world.queue.jobs_pending_queue]


@pytest.mark.parametrize('enabled, excluded, queued', [(True, False, 1), (False, False, 0), (True, True, 0)])
def test_an_import_is_queued_only_when_wanted(world, monkeypatch, enabled, excluded, queued):
    monkeypatch.setitem(settings.flow, 'extract_on_import', enabled)
    monkeypatch.setitem(settings.flow, 'run_on_import', False)
    world.excluded = excluded
    assert len(_changed(world)) == queued


def test_a_new_video_is_queued_once(world):
    _changed(world, old_file_id=None, old_path=None)
    assert len(_changed(world, old_file_id=None, old_path=None)) == 1


def test_a_rename_takes_the_files_along_without_a_read(world):
    _extract()
    (world.folder / 'Movie.en.srt').write_text('downloaded')
    renamed = world.folder / 'Film.mkv'
    world.video.rename(renamed)

    assert _changed(world, new_file_id=1, new_path=str(renamed)) == []

    assert _files(world) == sorted([*(name.replace('Movie', 'Film') for name in EXPECTED), 'Movie.en.srt'])
    assert len(world.reads) == 1


def test_the_off_switch_is_the_default():
    from app.config import validators
    defaults = {name: validator.default for validator in validators for name in validator.names}
    assert defaults['flow.extract_on_import'] is False


def test_the_other_jobs_of_the_media_wait_for_the_extraction(world):
    queue = world.queue
    queue.feed_jobs_pending_queue('flow', 'm', 'flow', queue_lane='search', media_key=('movie', 5))
    queue.feed_jobs_pending_queue('upgrade', 'm', 'upgrade', queue_lane='search', media_key=('movie', 5, 'upgrade'))
    queue.feed_jobs_pending_queue('extract', 'm', 'extract', queue_lane='extract',
                                  media_key=('movie', 5, EXTRACTION_ROLE))
    queue.feed_jobs_pending_queue('extract 6', 'm', 'extract6', queue_lane='extract',
                                  media_key=('movie', 6, EXTRACTION_ROLE))
    queue.feed_jobs_pending_queue('flow 7', 'm', 'flow7', queue_lane='search', media_key=('movie', 7))

    def start():
        job = queue._reserve_next_runnable_job()
        return job and job.func

    def finish():
        queue.jobs_running_queue.popleft()

    settings.general.concurrent_jobs, previous = 4, settings.general.concurrent_jobs
    try:
        assert {start(), start()} == {'flow7', 'extract'}
        assert start() is None  # one video is read at a time, and the flow of 5 waits
        queue.jobs_running_queue.remove(next(j for j in queue.jobs_running_queue if j.func == 'extract'))
        assert {start(), start()} == {'flow', 'extract6'}
        assert start() is None
    finally:
        settings.general.concurrent_jobs = previous


def test_the_extraction_is_not_a_flow_state(world, monkeypatch):
    monkeypatch.setattr(pipeline_status, 'jobs_queue', world.queue)
    _changed(world)
    assert pipeline_status._queue_snapshot('movie') == {}


@pytest.fixture
def reported(media_records, monkeypatch):
    """The changes of video the syncs report, with Sonarr and Radarr answering ``file_id`` and ``path``."""
    from radarr.sync import movies
    from sonarr.sync import episodes

    changes = []
    monkeypatch.setattr(import_extraction, 'video_changed',
                        lambda *media, **change: changes.append((*media, *change.values())))
    for module, store in ((movies, 'store_subtitles_movie'), (episodes, 'store_subtitles')):
        monkeypatch.setattr(module, 'database', media_records)
        monkeypatch.setattr(module, 'event_stream', lambda *a, **k: None)
        monkeypatch.setattr(module, store, lambda media_id: changes.append('indexed'))
    monkeypatch.setattr(movies, 'get_profile_list', lambda: [])
    monkeypatch.setattr(movies, 'get_tags', lambda: {})
    monkeypatch.setattr(movies, 'get_language_profiles', lambda: [])
    monkeypatch.setattr(movies, 'get_movies_from_radarr_api', lambda **k: {'id': k['radarr_id']})
    monkeypatch.setattr(episodes.get_sonarr_info, 'is_legacy', lambda: True)
    monkeypatch.setattr(episodes, 'get_episodes_from_sonarr_api', lambda **k: (
        {'id': k['episode_id']} if k.get('episode_id') else
        [{'id': i, 'hasFile': True, 'monitored': True, 'title': 'T',
          'episodeFile': {'size': 10 ** 9, 'path': '/p'}} for i in (42, 43)]))

    def answer(file_id, path):
        monkeypatch.setattr(movies, 'movieParser', lambda movie, **k: {
            'radarrId': movie['id'], 'movie_file_id': file_id, 'path': path, 'title': 'Film', 'tmdbId': movie['id'],
            'year': '2019'})
        monkeypatch.setattr(episodes, 'episodeParser', lambda episode, **k: {
            'sonarrEpisodeId': episode['id'], 'sonarrSeriesId': 7, 'episode_file_id': file_id, 'path': path,
            'title': 'T', 'season': 1, 'episode': episode['id']})
    return SimpleNamespace(changes=changes, answer=answer, movies=movies, episodes=episodes)


def test_radarr_imports_are_reported_before_indexing(reported):
    for movie_id in (6, 5):
        reported.answer(9, f'/movies/new{movie_id}.mkv')
        reported.movies.update_one_movie(movie_id, 'updated', defer_search=True)
    assert reported.changes == [('movie', 6, None, 9, None, '/movies/new6.mkv'), 'indexed',
                                ('movie', 5, None, 9, '/movies/m.mkv', '/movies/new5.mkv'), 'indexed']
    reported.changes.clear()
    reported.movies.update_one_movie(5, 'updated', defer_search=True)  # nothing changed
    assert reported.changes == []


def test_sonarr_imports_are_reported_before_indexing(reported):
    reported.answer(9, '/tv/show/new.mkv')
    for episode_id in (42, 43):
        reported.episodes.sync_one_episode(episode_id, defer_search=True)
    assert reported.changes == [('episode', 42, None, 9, '/tv/show/ep.mkv', '/tv/show/new.mkv'), 'indexed',
                                ('episode', 43, None, 9, None, '/tv/show/new.mkv'), 'indexed']


@pytest.mark.parametrize('is_signalr, expected', [(True, {42, 43}), (False, set())])
def test_a_full_sync_of_sonarr_does_not_read_the_library(reported, is_signalr, expected):
    reported.answer(9, '/tv/show/new.mkv')
    reported.episodes.sync_episodes(7, defer_search=True, is_signalr=is_signalr)
    assert {change[1] for change in reported.changes if change != 'indexed'} == expected
    assert reported.changes.count('indexed') == 2


def test_a_video_replaced_during_its_extraction_is_extracted_after_it(world):
    _changed(world, new_file_id=2)
    running = world.queue._reserve_next_runnable_job()
    assert _changed(world, new_file_id=2) == []  # the same import, reported twice
    assert len(_changed(world, old_file_id=2, new_file_id=3)) == 1
    assert len(_changed(world, old_file_id=3, new_file_id=4)) == 1  # the one waiting reads the current video
    assert world.queue._reserve_next_runnable_job() is None
    world.queue.jobs_running_queue.remove(running)
    assert world.queue._reserve_next_runnable_job().func == 'extract_imported_subtitles'


def test_a_rename_finds_the_files_in_a_subfolder_that_moved_with_the_video(world, monkeypatch):
    monkeypatch.setitem(settings.general, 'subfolder', 'relative')
    monkeypatch.setitem(settings.general, 'subfolder_custom', 'subs')
    _extract()
    moved = world.folder.parent / 'film'
    world.folder.rename(moved)
    (moved / 'Movie.mkv').rename(moved / 'Film.mkv')

    _changed(world, new_file_id=1, new_path=str(moved / 'Film.mkv'))

    assert sorted(os.listdir(moved / 'subs')) == [name.replace('Movie', 'Film') for name in EXPECTED]
    assert not world.folder.exists()
