"""When somebody speaks in a video is read once, stored, and read again only when the video changes."""
import os
import subprocess
import threading
from datetime import datetime

import numpy as np
import pytest
from sqlalchemy import select

from app.database import TableEpisodes, TableSyncReferences
from app.jobs_queue import JobCanceled
from subtitles.tools import subsyncer as subsyncer_module
from subtitles.tools import sync_reference
from subtitles.tools.subsync_worker import _length, choose_reference
from subtitles.tools.sync_reference import Track, VideoReference, get_speech, pack_speech, unpack_speech

SPEECH = np.array([0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 0], dtype=float)


@pytest.fixture
def db(media_records, monkeypatch):
    monkeypatch.setattr(sync_reference, "database", media_records)
    return media_records


@pytest.fixture
def video(tmp_path):
    path = tmp_path / "ep.mkv"
    path.write_bytes(b"video")
    return path


class Reader:
    """A video with these tracks. Each one speaks at other moments."""
    TRACKS = {"s:0": "subtitles 0, eng", "s:1": "subtitles 1, spa", "a:0": "audio 0, eng"}

    def __init__(self, speech=SPEECH, incomplete=(), chosen="s:0"):
        self.speech, self.incomplete, self.chosen, self.reads = speech, incomplete, chosen, []

    def of(self, stream):
        return np.roll(self.speech, list(self.TRACKS).index(stream))

    def __call__(self, stored):
        tracks = [stream for stream in self.TRACKS if stream not in stored]
        self.reads.append(tracks)
        return ({stream: Track(self.of(stream), self.TRACKS[stream], stream not in self.incomplete)
                 for stream in tracks}, None if stored else self.chosen)


def _rows(db):
    return {row.stream: row for row in db.execute(select(TableSyncReferences)).scalars()}


@pytest.mark.parametrize("length", [1, 7, 8, 9, 300_001])
def test_packing_keeps_every_moment(length):
    speech = (np.random.default_rng(length).random(length) > 0.5).astype(float)
    assert np.array_equal(unpack_speech(pack_speech(speech)), speech)


@pytest.mark.parametrize("media", [{"sonarr_episode_id": 42}, {"radarr_id": 5}])
def test_reads_the_video_once_and_stores_where_it_came_from(db, video, media):
    reader = Reader()
    for _ in range(3):
        assert np.array_equal(get_speech(VideoReference(str(video), **media), reader), SPEECH)

    assert len(reader.reads) == 1
    rows = _rows(db)
    assert {stream: (row.source, row.chosen) for stream, row in rows.items()} == {
        "s:0": ("subtitles 0, eng", True), "s:1": ("subtitles 1, spa", False), "a:0": ("audio 0, eng", False)}
    for row in rows.values():
        assert (row.sonarrEpisodeId, row.radarrId) == (media.get("sonarr_episode_id"), media.get("radarr_id"))
        assert (row.file_size, row.sample_rate) == (5, 100)


@pytest.mark.parametrize("first", [None, "s:0", "a:0"])
def test_any_track_is_ready_after_the_first_read(db, video, first):
    reader = Reader()
    for stream in (first, "a:0", "s:1", "s:0", None):
        speech = get_speech(VideoReference(str(video), stream, sonarr_episode_id=42), reader)
        assert np.array_equal(speech, reader.of(stream or "s:0"))
    assert len(reader.reads) == 1


def test_only_the_track_that_failed_is_read_again(db, video):
    reader = Reader(incomplete=["a:0"])
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    assert set(_rows(db)) == {"s:0", "s:1"}

    reader.incomplete = ()
    for _ in range(2):
        get_speech(VideoReference(str(video), "a:0", sonarr_episode_id=42), reader)

    assert reader.reads[1:] == [["a:0"]]
    assert {stream: row.chosen for stream, row in _rows(db).items()} == {"s:0": True, "s:1": False, "a:0": False}


def test_everything_is_read_again_when_the_chosen_track_failed(db, video):
    reader = Reader(incomplete=["s:0"])
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    assert {stream: row.chosen for stream, row in _rows(db).items()} == {"s:1": False, "a:0": False}

    reader.incomplete, reader.chosen = (), "s:1"
    for _ in range(2):
        assert np.array_equal(get_speech(VideoReference(str(video), sonarr_episode_id=42), reader), reader.of("s:1"))

    assert [len(read) for read in reader.reads] == [3, 3]
    assert [stream for stream, row in _rows(db).items() if row.chosen] == ["s:1"]


def test_a_changed_video_leaves_nothing_of_the_earlier_one(db, video):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    video.write_bytes(b"another video")
    reader.TRACKS = {"a:0": "audio 0, jpn"}
    reader.chosen = "a:0"
    get_speech(VideoReference(str(video), "a:0", sonarr_episode_id=42), reader)
    assert {stream: (row.source, row.chosen) for stream, row in _rows(db).items()} == {"a:0": ("audio 0, jpn", True)}


def _grow(db, video):
    video.write_bytes(b"another video")


def _touch(db, video):
    os.utime(video, (1, 1))


def _import_again(db, video):
    db.query(TableEpisodes).update({"episode_file_id": 99})


def _new_version(db, video):
    db.query(TableSyncReferences).update({"version": 0})


def _corrupt(db, video):
    db.query(TableSyncReferences).update({"speech": b"nothing"})


@pytest.mark.parametrize("change", [_grow, _touch, _import_again, _new_version, _corrupt])
def test_a_change_replaces_the_reference(db, video, change):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    change(db, video)
    reader.speech = 1 - SPEECH

    for _ in range(2):
        assert np.array_equal(get_speech(VideoReference(str(video), sonarr_episode_id=42), reader), 1 - SPEECH)

    assert len(reader.reads) == 2
    assert len(_rows(db)) == 3


def test_a_renamed_video_keeps_its_reference(db, video, tmp_path):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    renamed = video.rename(tmp_path / "renamed.mkv")
    get_speech(VideoReference(str(renamed), sonarr_episode_id=42), reader)
    assert len(reader.reads) == 1


def test_media_are_not_mixed(db, video):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    get_speech(VideoReference(str(video), radarr_id=5), reader)
    assert len(reader.reads) == 2


def test_reading_again_on_request_happens_once_per_request(db, video):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    asked = datetime.now().timestamp()
    for _ in range(3):  # three subtitles of the same video
        get_speech(VideoReference(str(video), sonarr_episode_id=42), reader, newer_than=asked)
    get_speech(VideoReference(str(video), "a:0", sonarr_episode_id=42), reader, newer_than=asked)
    assert [len(read) for read in reader.reads] == [3, 3]


def test_a_video_replaced_while_it_is_read_is_not_stored(db, video):
    def read(stored):
        video.write_bytes(b"replaced meanwhile")
        return Reader()(stored)

    get_speech(VideoReference(str(video), sonarr_episode_id=42), read)
    assert db.execute(select(TableSyncReferences.id)).all() == []


def test_a_read_that_failed_half_way_is_used_but_not_stored(db, video):
    reader = Reader(incomplete=list(Reader.TRACKS))
    for _ in range(2):
        assert np.array_equal(get_speech(VideoReference(str(video), sonarr_episode_id=42), reader), SPEECH)
    assert len(reader.reads) == 2
    assert db.execute(select(TableSyncReferences.id)).all() == []


def test_a_failing_database_does_not_stop_the_sync(db, video, monkeypatch):
    class Broken:
        def execute(self, *args):
            raise RuntimeError("database is locked")

    monkeypatch.setattr(sync_reference, "database", Broken())
    assert np.array_equal(get_speech(VideoReference(str(video), sonarr_episode_id=42), Reader()), SPEECH)


def test_simultaneous_jobs_read_a_video_one_at_a_time(video):
    inside, most = [], []

    def work():
        with VideoReference(str(video), sonarr_episode_id=42).reserved():
            inside.append(1)
            most.append(len(inside))
            threading.Event().wait(0.02)
            inside.pop()

    threads = [threading.Thread(target=work) for _ in range(5)]
    [thread.start() for thread in threads]
    [thread.join() for thread in threads]
    assert most == [1] * 5
    assert sync_reference._locks == {}


def test_a_waiting_job_can_be_canceled(video):
    canceled = threading.Event()
    canceled.set()
    with VideoReference(str(video), sonarr_episode_id=42).reserved():
        with pytest.raises(JobCanceled):
            with VideoReference(str(video), sonarr_episode_id=42).reserved(canceled):
                pass
    assert sync_reference._locks == {}


def _stream(kind, position, codec="subrip", title="", lang="eng", **disposition):
    return {"codec_type": kind, "index": position, "position": position, "codec_name": codec,
            "tags": {"title": title, "language": lang}, "disposition": disposition}


def _choose(streams, seconds=None, preferred=None, duration=1000):
    """Choose among streams; ``seconds`` says how much each subtitles track speaks."""
    found, _ = choose_reference(
        {"streams": streams, "format": {"duration": str(duration)}},
        lambda subs: [(np.ones(100 * (seconds or {}).get(s["position"], 300)), s) for s in subs],
        lambda track: np.ones(1), preferred), None
    return found[1]["codec_type"], found[1]["position"]


AUDIO = _stream("audio", 0)


@pytest.mark.parametrize("streams,seconds,expected", [
    ([AUDIO, _stream("subtitle", 0), _stream("subtitle", 1)], {0: 200, 1: 400}, ("subtitle", 1)),
    # a forced track that ends later must not win, whether it is flagged or only named so
    ([AUDIO, _stream("subtitle", 0, forced=1), _stream("subtitle", 1)], {0: 900, 1: 300}, ("subtitle", 1)),
    ([AUDIO, _stream("subtitle", 0, title="Signs & Songs"), _stream("subtitle", 1)], {0: 900}, ("subtitle", 1)),
    ([AUDIO, _stream("subtitle", 0, title="Forzados")], {0: 900}, ("audio", 0)),
    ([AUDIO, _stream("subtitle", 0, codec="hdmv_pgs_subtitle")], None, ("audio", 0)),
    ([AUDIO, _stream("subtitle", 0)], {0: 10}, ("audio", 0)),  # says too little
    ([_stream("subtitle", 0)], {0: 10}, ("subtitle", 0)),  # but there is nothing else
    ([AUDIO], None, ("audio", 0)),
])
def test_prefers_complete_subtitles_then_audio(streams, seconds, expected):
    assert _choose(streams, seconds) == expected


def test_audio_is_the_original_language_then_the_default_then_the_first():
    dub, original = _stream("audio", 0, lang="spa", default=1), _stream("audio", 1)
    assert _choose([dub, original], preferred="a:1") == ("audio", 1)
    assert _choose([original, dub]) == ("audio", 0)
    assert _choose([_stream("audio", 0), _stream("audio", 1)]) == ("audio", 0)
    assert _choose([_stream("audio", 0, title="Director's commentary", default=1), _stream("audio", 1)],
                   preferred="a:0") == ("audio", 1)


def test_a_video_without_tracks_says_so():
    with pytest.raises(ValueError, match="no audio or text subtitles"):
        _choose([])
    with pytest.raises(ValueError, match="no audio or text subtitles"):
        _choose([_stream("audio", 0, title="Commentary")])


# The real worker, on a small video made with ffmpeg

def _srt(path, starts, shift=0.0):
    def stamp(seconds):
        ms = round(seconds * 1000)
        return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"

    path.write_text("\n".join(f"{i}\n{stamp(s + shift)} --> {stamp(s + shift + 1.5)}\nLine number {i}\n"
                              for i, s in enumerate(starts, 1)))
    return path


def _binary(name):
    import shutil
    return shutil.which(name)


@pytest.fixture
def real(db, tmp_path, monkeypatch):
    if not _binary("ffmpeg") or not _binary("ffprobe"):
        pytest.skip("ffmpeg is not installed")
    starts = np.cumsum(np.random.default_rng(3).uniform(2, 9, 60))
    embedded = _srt(tmp_path / "embedded.txt", starts)
    partial = _srt(tmp_path / "partial.txt", [1, starts[-1] + 5])
    video = tmp_path / "ep.mkv"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", f"anullsrc=r=8000:d={starts[-1] + 20}",
                    "-f", "srt", "-i", partial, "-f", "srt", "-i", embedded, "-map", "0", "-map", "1", "-map", "2",
                    "-c:s", "srt", video], check=True)
    monkeypatch.setattr(subsyncer_module, "get_binary", _binary)
    monkeypatch.setattr(subsyncer_module, "history_log", lambda **kwargs: None)
    monkeypatch.setattr(subsyncer_module.SubSyncer, "_audio_stream_for_original_language",
                        classmethod(lambda cls, **kwargs: None))
    for name in ("debug", "force_audio", "use_original_language", "auto_use_original_language"):
        monkeypatch.setitem(subsyncer_module.settings.subsync, name, False)
    runs = []
    run = subsyncer_module.SubSyncer._run_in_subprocess

    def counted(self, args, reference=None):
        runs.append("read" if reference else "sync")
        return run(self, args, reference=reference)

    monkeypatch.setattr(subsyncer_module.SubSyncer, "_run_in_subprocess", counted)

    def sync(name, shift, reference=None, **media):
        subtitles = _srt(tmp_path / f"{name}.srt", starts, shift)
        syncer = subsyncer_module.SubSyncer()
        syncer.sync(video_path=str(video), srt_path=str(subtitles), srt_lang="es", hi=False, forced=False,
                    max_offset_seconds="60", no_fix_framerate=False, gss=False, reference=reference, force_sync=True,
                    quality_min_score=0.0, quality_max_offset_seconds=30, quality_max_framerate_deviation=0.1, **media)
        assert syncer.error is None
        return syncer, subtitles.read_text()

    return sync, runs


def test_a_stored_reference_gives_the_same_result_as_the_video(real, db):
    sync, runs = real
    episode = {"sonarr_series_id": 7, "sonarr_episode_id": 42}

    plain, expected = sync("plain", 7.5, reference="s:1")  # without media ids nothing is stored: the earlier way
    assert runs == ["sync"]
    first, first_text = sync("first", 7.5, **episode)
    second, second_text = sync("second", 7.5, **episode)

    assert runs == ["sync", "read", "sync", "sync"]
    assert abs(plain.sync_result["offset_seconds"] + 7.5) < 0.05
    assert plain.sync_result == first.sync_result == second.sync_result
    assert expected == first_text == second_text
    rows = _rows(db)
    assert {stream: row.chosen for stream, row in rows.items()} == {"a:0": False, "s:0": False, "s:1": True}
    assert rows["s:1"].source.startswith("subtitles 1")
    assert all(len(row.speech) < 4000 for row in rows.values())


def test_a_stored_reference_still_rejects_a_bad_alignment(real):
    sync, _ = real
    syncer, _ = sync("far", 45, sonarr_series_id=7, sonarr_episode_id=42)
    assert syncer.sync_result["sync_was_successful"] is False
    assert [reason["code"] for reason in syncer.rejections] == ["offset"]


def test_another_track_does_not_read_the_video_again(real, db):
    sync, runs = real
    episode = {"sonarr_series_id": 7, "sonarr_episode_id": 42}
    explicit, _ = sync("explicit", 7.5, reference="s:1", **episode)
    chosen, _ = sync("chosen", 7.5, **episode)
    assert runs == ["read", "sync", "sync"]
    assert explicit.sync_result == chosen.sync_result


def _fake_ffmpeg(tmp_path, script):
    """An ffmpeg that does what the real one does, and then what the script says."""
    folder = tmp_path / "bin"
    folder.mkdir()
    (folder / "ffprobe").symlink_to(_binary("ffprobe"))
    ffmpeg = folder / "ffmpeg"
    ffmpeg.write_text(f'#!/bin/sh\nreal="{_binary("ffmpeg")}"\n{script}\n')
    ffmpeg.chmod(0o755)
    return lambda name: str(folder / name)


EXIT_CODE = '"$real" "$@"; exit 1'
READ_ERROR = '"$real" "$@"; echo "Read error at pos. 1234" >&2; exit 0'
STOPS_EARLY = '"$real" -t 60 "$@"'


@pytest.mark.parametrize("reference,script", [
    (None, EXIT_CODE), (None, READ_ERROR), (None, STOPS_EARLY), ("s:1", EXIT_CODE), ("s:1", READ_ERROR),
    ("a:0", EXIT_CODE), ("a:0", READ_ERROR), ("a:0", STOPS_EARLY),
])
def test_what_ffmpeg_could_not_read_is_not_stored(real, db, tmp_path, monkeypatch, caplog, reference, script):
    monkeypatch.setattr(subsyncer_module, "get_binary", _fake_ffmpeg(tmp_path, script))
    subtitles = _srt(tmp_path / "broken.srt", [5, 10, 20])
    subsyncer_module.SubSyncer().sync(
        video_path=str(tmp_path / "ep.mkv"), srt_path=str(subtitles), srt_lang="es", hi=False, forced=False,
        max_offset_seconds="60", no_fix_framerate=False, gss=False, reference=reference, force_sync=True,
        sonarr_series_id=7, sonarr_episode_id=42)
    assert "could not read the whole video" in caplog.text
    assert db.execute(select(TableSyncReferences.id)).all() == []


ONE_BAD_TRACK = 'case "$*" in *"-map 0:1"*) exit 1;; *) exec "$real" "$@";; esac'
FAILS_WITH_OTHERS = '"$real" "$@"; case "$*" in *"-t 1"*) exit 0;; *-map*-map*) exit 1;; esac'


@pytest.mark.parametrize("script,stored", [(ONE_BAD_TRACK, {"a:0", "s:1"}), (FAILS_WITH_OTHERS, {"a:0", "s:0", "s:1"})])
def test_a_bad_track_does_not_spoil_the_others(real, db, tmp_path, monkeypatch, script, stored):
    sync, _ = real
    monkeypatch.setattr(subsyncer_module, "get_binary", _fake_ffmpeg(tmp_path, script))
    sync("first", 7.5, sonarr_series_id=7, sonarr_episode_id=42)
    rows = _rows(db)
    assert set(rows) == stored
    assert rows["s:1"].chosen


ONE_FAILS_ALONE_TOO = '"$real" "$@"; case "$*" in *"-t 1"*) exit 0;; *"-map 0:1"*) exit 1;; esac'


def test_the_track_that_always_fails_is_left_out(real, db, tmp_path, monkeypatch):
    sync, runs = real
    monkeypatch.setattr(subsyncer_module, "get_binary", _fake_ffmpeg(tmp_path, ONE_FAILS_ALONE_TOO))
    for name in ("first", "second"):
        sync(name, 7.5, sonarr_series_id=7, sonarr_episode_id=42)
    assert {stream: row.chosen for stream, row in _rows(db).items()} == {"a:0": False, "s:1": True}
    assert runs == ["read", "sync", "sync"]


def test_a_killed_read_chooses_nothing(real, db, tmp_path, monkeypatch):
    sync, _ = real
    script = '"$real" -t 260 "$@"; kill -9 $$'
    monkeypatch.setattr(subsyncer_module, "get_binary", _fake_ffmpeg(tmp_path, script))
    sync("first", 7.5, sonarr_series_id=7, sonarr_episode_id=42)
    assert _rows(db) == {}


def test_a_replaced_track_keeps_the_chosen_one(db, video):
    """A track without dialogue is replaced by the audio, which is read and stored again."""
    reader = Reader(chosen="a:0")
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    audio = Track(SPEECH, "audio 0, eng", True)
    get_speech(VideoReference(str(video), "s:9", sonarr_episode_id=42), lambda stored: ({"a:0": audio, "s:9": audio}, None))
    assert [stream for stream, row in _rows(db).items() if row.chosen] == ["a:0"]
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    assert len(reader.reads) == 1


@pytest.fixture
def read(tmp_path):
    """Run the worker on a video and return its result and the speech of each track."""
    def _read(video, stream=None, stored=()):
        subsyncer = subsyncer_module.SubSyncer()
        folder = tmp_path / "read"
        folder.mkdir(exist_ok=True)
        result = subsyncer._run_in_subprocess(
            [str(video), "--ffmpegpath", os.path.dirname(_binary("ffmpeg")), "--vad", "subs_then_webrtc"],
            reference={"folder": str(folder), "stream": stream, "stored": list(stored), "preferred_audio": None})
        return result, {track["stream"]: np.load(folder / track["file"]) for track in result["tracks"]}

    return _read


@pytest.mark.parametrize("stream,expected", [
    ({}, 100), ({"duration": "50.5"}, 50.5), ({"duration": "500"}, 100), ({"duration": "N/A"}, 100),
    ({"tags": {"DURATION": "00:01:30.500000000"}}, 90.5),
])
def test_a_track_can_be_shorter_than_the_video(stream, expected):
    assert _length(stream, 100) == expected


def test_a_missing_track_is_replaced_by_the_audio(real, tmp_path, read):
    result, speech = read(tmp_path / "ep.mkv", "s:9")
    tracks = {track["stream"]: track["source"].split(",")[0] for track in result["tracks"]}
    assert tracks == {"a:0": "audio 0", "s:0": "subtitles 0", "s:1": "subtitles 1", "s:9": "audio 0"}
    assert result["chosen"] == "s:1"


def test_speech_that_cannot_be_detected_is_tried_again(real, tmp_path, monkeypatch):
    """ffmpeg does not wait forever for a reader that failed, and that audio is not given for read."""
    from types import SimpleNamespace

    from subtitles.tools import subsync_worker

    detect = subsync_worker._make_detector
    made = []

    def broken_first(args):
        made.append(1)
        if len(made) == 1:
            raise RuntimeError("no detector")
        return detect(args)

    monkeypatch.setattr(subsync_worker, "_make_detector", broken_first)
    args = SimpleNamespace(reference=str(tmp_path / "ep.mkv"), ffmpeg_path=os.path.dirname(_binary("ffmpeg")),
                           vad="webrtc", frame_rate=48000, non_speech_label=0.0)
    with pytest.raises(ValueError, match="nothing could be read"):
        subsync_worker._read_references(args, {"folder": str(tmp_path), "stream": "a:0", "stored": ["s:0", "s:1"]})


def test_only_what_is_not_stored_is_read(real, tmp_path, read):
    result, _ = read(tmp_path / "ep.mkv", "a:0", ["s:0", "s:1"])
    assert ([track["stream"] for track in result["tracks"]], result["chosen"]) == (["a:0"], None)


def test_every_audio_track_is_what_ffsubsync_would_detect(real, tmp_path, read):
    from ffsubsync.speech_transformers import VideoSpeechTransformer

    video = tmp_path / "audio.mkv"
    noise = [arg for seed in (1, 2, 3) for arg in (
        "-f", "lavfi", "-i", f"anoisesrc=d=125:c=pink:seed={seed},volume='lt(mod(t\\,{seed + 3})\\,2)':eval=frame")]
    subprocess.run(["ffmpeg", "-loglevel", "error", *noise, "-map", "0", "-map", "1", "-map", "2", "-metadata:s:a:2",
                    "title=Commentary", "-ac", "2", "-c:a", "aac", video], check=True)

    result, speech = read(video)

    assert (set(speech), result["chosen"]) == ({"a:0", "a:1"}, "a:0")  # a commentary only when it is asked for
    _, commentary = read(video, "a:2", ["a:0", "a:1"])
    assert set(commentary) == {"a:2"}
    for stream, found in {**speech, **commentary}.items():
        expected = VideoSpeechTransformer("webrtc", 100, 48000, 0.0, ffmpeg_path=os.path.dirname(_binary("ffmpeg")),
                                          ref_stream=f"0:{stream}").fit(str(video)).transform()
        assert 0 < found.sum() < len(found)
        assert np.array_equal(found, expected)


def _migration(name):
    import importlib.util

    path = os.path.join(os.path.dirname(__file__), "..", "..", "migrations", "versions", f"{name}.py")
    spec = importlib.util.spec_from_file_location(name, path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_migration_names_the_track_of_the_stored_references():
    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with sa.create_engine("sqlite://").connect() as connection, \
            Operations.context(MigrationContext.configure(connection)):
        connection.execute(sa.text("pragma foreign_keys=off"))  # there are no episodes nor movies here
        _migration("e2b6f4a8c091_").upgrade()
        for episode, movie, stream, source in ((1, None, "auto", "subtitles 1, eng"), (1, None, "s:1", "subtitles 1, eng"),
                                               (1, None, "a:0", "audio 0, eng"), (None, 1, "auto", "audio 2, spa"),
                                               (2, None, "s:1", "subtitles 1, eng")):
            connection.execute(sa.text(
                "insert into table_sync_references (sonarrEpisodeId, radarrId, stream, source, file_size, file_mtime, "
                "speech, sample_rate, version, created_at) values (:e, :m, :stream, :source, 1, 1, '', 100, 1, 0)"),
                {"e": episode, "m": movie, "stream": stream, "source": source})
        _migration("a9d2c5e7f418_").upgrade()
        rows = connection.execute(sa.text(
            "select sonarrEpisodeId, radarrId, stream, chosen from table_sync_references")).all()
    assert set(rows) == {(1, None, "s:1", 1), (1, None, "a:0", 0), (None, 1, "a:2", 1), (2, None, "s:1", 0)}
    assert len(rows) == 4


def test_migration_matches_the_model():
    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    first, second = (_migration(name) for name in ("e2b6f4a8c091_", "a9d2c5e7f418_"))
    with sa.create_engine("sqlite://").connect() as connection, \
            Operations.context(MigrationContext.configure(connection)):
        for migration in (first, first, second, second):  # init_db may already have created the table
            migration.upgrade()
        inspector = sa.inspect(connection)
        columns = {(c["name"], c["nullable"]) for c in inspector.get_columns("table_sync_references")}
        unique = {(u["name"], tuple(u["column_names"])) for u in inspector.get_unique_constraints("table_sync_references")}
    table = TableSyncReferences.__table__
    assert columns == {(c.name, c.nullable) for c in table.columns}
    assert unique == {(u.name, tuple(c.name for c in u.columns)) for u in table.constraints
                      if u.__class__.__name__ == "UniqueConstraint"}


def test_references_go_with_their_media():
    keys = {key.parent.name: key.ondelete for key in TableSyncReferences.__table__.foreign_keys}
    assert keys == {"sonarrEpisodeId": "CASCADE", "radarrId": "CASCADE"}
