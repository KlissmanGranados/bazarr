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
from subtitles.tools.subsync_worker import choose_reference
from subtitles.tools.sync_reference import VideoReference, get_speech, pack_speech, unpack_speech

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
    def __init__(self, speech=SPEECH, complete=True):
        self.speech, self.complete, self.reads = speech, complete, 0

    def __call__(self):
        self.reads += 1
        return self.speech, "subtitles 0, eng", self.complete


@pytest.mark.parametrize("length", [1, 7, 8, 9, 300_001])
def test_packing_keeps_every_moment(length):
    speech = (np.random.default_rng(length).random(length) > 0.5).astype(float)
    assert np.array_equal(unpack_speech(pack_speech(speech)), speech)


@pytest.mark.parametrize("media", [{"sonarr_episode_id": 42}, {"radarr_id": 5}])
def test_reads_the_video_once_and_stores_where_it_came_from(db, video, media):
    reader = Reader()
    for _ in range(3):
        assert np.array_equal(get_speech(VideoReference(str(video), **media), reader), SPEECH)

    assert reader.reads == 1
    row = db.execute(select(TableSyncReferences)).scalar_one()
    assert (row.sonarrEpisodeId, row.radarrId) == (media.get("sonarr_episode_id"), media.get("radarr_id"))
    assert (row.stream, row.source, row.file_size, row.sample_rate) == ("auto", "subtitles 0, eng", 5, 100)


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

    assert reader.reads == 2
    assert len(db.execute(select(TableSyncReferences.id)).all()) == 1


def test_a_renamed_video_keeps_its_reference(db, video, tmp_path):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    renamed = video.rename(tmp_path / "renamed.mkv")
    get_speech(VideoReference(str(renamed), sonarr_episode_id=42), reader)
    assert reader.reads == 1


def test_tracks_and_media_are_not_mixed(db, video):
    reader = Reader()
    for stream in (None, "a:0", "s:0"):
        get_speech(VideoReference(str(video), stream, sonarr_episode_id=42), reader)
    get_speech(VideoReference(str(video), radarr_id=5), reader)
    assert reader.reads == 4


def test_reading_again_on_request_happens_once_per_request(db, video):
    reader = Reader()
    get_speech(VideoReference(str(video), sonarr_episode_id=42), reader)
    asked = datetime.now().timestamp()
    for _ in range(3):  # three subtitles of the same video
        get_speech(VideoReference(str(video), sonarr_episode_id=42), reader, newer_than=asked)
    assert reader.reads == 2


def test_a_video_replaced_while_it_is_read_is_not_stored(db, video):
    def read():
        video.write_bytes(b"replaced meanwhile")
        return SPEECH, "audio 0, eng", True

    get_speech(VideoReference(str(video), sonarr_episode_id=42), read)
    assert db.execute(select(TableSyncReferences.id)).all() == []


def test_a_read_that_failed_half_way_is_used_but_not_stored(db, video):
    reader = Reader(complete=False)
    for _ in range(2):
        assert np.array_equal(get_speech(VideoReference(str(video), sonarr_episode_id=42), reader), SPEECH)
    assert reader.reads == 2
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
    row = db.execute(select(TableSyncReferences)).scalar_one()
    assert (row.stream, row.source.split(",")[0]) == ("auto", "subtitles 1")
    assert len(row.speech) < 4000


def test_a_stored_reference_still_rejects_a_bad_alignment(real):
    sync, _ = real
    syncer, _ = sync("far", 45, sonarr_series_id=7, sonarr_episode_id=42)
    assert syncer.sync_result["sync_was_successful"] is False
    assert [reason["code"] for reason in syncer.rejections] == ["offset"]


def test_an_explicit_track_is_read_and_stored_apart(real, db):
    sync, runs = real
    sync("explicit", 7.5, reference="s:1", sonarr_series_id=7, sonarr_episode_id=42)
    assert runs == ["read", "sync"]
    row = db.execute(select(TableSyncReferences)).scalar_one()
    assert (row.stream, row.source.split(",")[0]) == ("s:1", "subtitles 1")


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
    (None, EXIT_CODE), (None, READ_ERROR), ("s:1", EXIT_CODE), ("s:1", READ_ERROR),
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


def test_the_source_is_the_track_that_was_read(real, tmp_path):
    subsyncer = subsyncer_module.SubSyncer()
    subsyncer.ffmpeg_path, subsyncer.vad = os.path.dirname(_binary("ffmpeg")), "subs_then_webrtc"
    result = subsyncer._run_in_subprocess(
        [str(tmp_path / "ep.mkv"), "--ffmpegpath", subsyncer.ffmpeg_path, "--vad", subsyncer.vad,
         "--reference-stream", "s:9"], reference={"output": str(tmp_path / "v.npy"), "choose": False})
    assert result["source"].startswith("audio 0")
    assert result["complete"] is True


def test_migration_matches_the_model():
    import importlib.util

    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    path = os.path.join(os.path.dirname(__file__), "..", "..", "migrations", "versions", "e2b6f4a8c091_.py")
    spec = importlib.util.spec_from_file_location("references_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with sa.create_engine("sqlite://").connect() as connection, \
            Operations.context(MigrationContext.configure(connection)):
        migration.upgrade()
        migration.upgrade()  # init_db may already have created the table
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
