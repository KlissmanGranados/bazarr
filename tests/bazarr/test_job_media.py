"""The jobs API says which episode or movie a job works on, and on which files."""
import pytest

from app import jobs_queue as jobs_queue_module
from app.database import TableEpisodes, TableEpisodesSubtitles, TableMoviesSubtitles
from subtitles import job_media

BASE = "/api/system/jobs"
EPISODE = {"type": "episode", "series_id": 7, "media_id": 42, "title": "Show", "year": "2020", "season": 1,
           "episode": 2, "episode_title": "Pilot"}
MOVIE = {"type": "movie", "series_id": None, "media_id": 5, "title": "Film", "year": "2019", "season": None,
         "episode": None, "episode_title": None}


@pytest.fixture
def db(media_records, monkeypatch):
    monkeypatch.setattr(job_media, "database", media_records)
    return media_records


@pytest.fixture
def listed(db, api_client, api_key, monkeypatch):
    """Queue a job per function and kwargs, and return what the API says of them."""
    monkeypatch.setattr(jobs_queue_module, "event_stream", lambda **kwargs: None)
    queue = jobs_queue_module.JobsQueue()
    from api.system import jobs as jobs_api
    monkeypatch.setattr(jobs_api, "jobs_queue", queue)

    def _listed(*jobs):
        for index, (func, kwargs) in enumerate(jobs):
            queue.feed_jobs_pending_queue(job_name=f"job {index}", module="module", func=func, kwargs=kwargs)
        return api_client.get(BASE, headers={"X-API-KEY": api_key}).get_json()["data"]

    return _listed


@pytest.mark.parametrize("func, kwargs, media, paths", [
    ("sync_subtitles", {"srt_path": "/tv/a.srt", "sonarr_series_id": 7, "sonarr_episode_id": 42, "radarr_id": None},
     EPISODE, ["/tv/a.srt"]),
    ("sync_subtitles", {"srt_path": "/m/a.srt", "sonarr_episode_id": None, "radarr_id": 5}, MOVIE, ["/m/a.srt"]),
    ("run_pipeline_sync_stage", {"media_type": "episode", "media_id": 42, "srt_paths": ["/a.srt", "/b.srt"]},
     EPISODE, ["/a.srt", "/b.srt"]),
    ("run_pipeline_search_stage", {"media_type": "movie", "media_id": 5}, MOVIE, []),
    ("translate_subtitles_file", {"media_type": "episode", "source_srt_file": "/en.srt", "sonarr_episode_id": 42},
     EPISODE, ["/en.srt"]),
    ("manual_upload_subtitle", {"path": "/v.mkv", "sonarrEpisodeId": 42, "radarrId": None}, EPISODE, []),
    ("manual_upload_subtitle", {"path": "/v.mkv", "sonarrEpisodeId": None, "radarrId": 5}, MOVIE, []),
    ("episode_download_subtitles", {"no": 42}, EPISODE, []),
    ("movies_download_subtitles", {"no": 5}, MOVIE, []),
    # the id of a series, not of an episode
    ("list_missing_subtitles", {"no": 42}, None, []),
    ("update_series", {}, None, []),
    # removed from the library meanwhile
    ("sync_subtitles", {"srt_path": "/gone.srt", "sonarr_episode_id": 999}, None, ["/gone.srt"]),
])
def test_a_job_has_its_media_and_files(listed, func, kwargs, media, paths):
    job, = listed((func, kwargs))

    assert (job["media"], job["paths"]) == (media, paths)


def test_extraction_has_the_media_of_its_subtitles(db, listed):
    db.add(TableEpisodesSubtitles(id=3, language="en", hi=False, forced=False, sonarrEpisodeId=42, sonarrSeriesId=7))
    db.add(TableMoviesSubtitles(id=3, language="en", hi=False, forced=False, radarrId=5))
    db.commit()

    jobs = listed(("extract_embedded_subtitle", {"subtitles_id": 3, "media_type": "episode"}),
                  ("extract_embedded_subtitle", {"subtitles_id": 3, "media_type": "movie"}))

    assert [job["media"] for job in jobs] == [EPISODE, MOVIE]


def test_many_jobs_take_few_queries(db, listed, monkeypatch):
    db.add_all(TableEpisodes(sonarrEpisodeId=100 + index, sonarrSeriesId=7, path=f"/{index}.mkv", season=2,
                             episode=index, title=f"Episode {index}") for index in range(1000))
    db.commit()
    queries = []
    execute = db.execute
    monkeypatch.setattr(db, "execute", lambda *args, **kwargs: queries.append(1) or execute(*args, **kwargs))

    jobs = listed(*(("sync_subtitles", {"srt_path": f"/{index}.srt", "sonarr_episode_id": 100 + index})
                    for index in range(1000)))

    assert [job["media"]["episode"] for job in jobs] == list(range(1000))
    assert len(queries) == 2


def test_jobs_are_listed_when_the_database_fails(listed, monkeypatch):
    class Broken:
        @staticmethod
        def execute(*args):
            raise RuntimeError("database is locked")

    monkeypatch.setattr(job_media, "database", Broken)

    job, = listed(("sync_subtitles", {"srt_path": "/a.srt", "sonarr_episode_id": 42}))

    assert (job["job_name"], job["media"], job["paths"]) == ("job 0", None, ["/a.srt"])
