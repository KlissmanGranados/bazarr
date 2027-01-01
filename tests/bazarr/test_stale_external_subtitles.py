"""One subtitles file is indexed once, and a HI file in an equal language still covers the wanted one."""
import pytest
from sqlalchemy import select
from subliminal_patch import core
from subzero.language import Language

import app.database as app_database
from app.database import (TableEpisodes, TableEpisodesSubtitles, TableMovies, TableMoviesSubtitles, TableShows)
from subtitles.indexer import movies as movies_indexer
from subtitles.indexer import series as series_indexer
from subtitles.indexer.profile_requirements import calculate_missing_subtitles


@pytest.fixture(params=["series", "movies"])
def library(request, memory_session, monkeypatch, tmp_path):
    """A media item with a video on disk, and functions to index it and to read or add its subtitles rows."""
    is_series = request.param == "series"
    module = series_indexer if is_series else movies_indexer
    video = tmp_path / "video.mkv"
    video.write_bytes(b"")
    subtitles_file = tmp_path / "video.es-MX.hi.srt"
    subtitles_file.write_text("1\n00:00:01,000 --> 00:00:02,000\nHola\n")

    if is_series:
        memory_session.add(TableShows(path=str(tmp_path), sonarrSeriesId=1, title="Show"))
        memory_session.commit()
        for episode in (1, 2):
            memory_session.add(TableEpisodes(sonarrEpisodeId=episode, sonarrSeriesId=1, path=str(video), season=1,
                                             episode=episode, title="Pilot"))
        table, media_column = TableEpisodesSubtitles, "sonarrEpisodeId"
    else:
        for movie in (1, 2):
            memory_session.add(TableMovies(radarrId=movie, path=str(video if movie == 1 else tmp_path / "other.mkv"),
                                           title="Film", tmdbId=movie))
        table, media_column = TableMoviesSubtitles, "radarrId"
    memory_session.commit()

    monkeypatch.setattr(app_database, "database", memory_session)
    monkeypatch.setattr(module, "database", memory_session)
    monkeypatch.setattr(module.settings.general, "use_embedded_subs", False)
    monkeypatch.setattr(module.settings.general, "subfolder", "current")
    monkeypatch.setattr(module, "list_missing_subtitles" if is_series else "list_missing_subtitles_movies",
                        lambda **kwargs: None)
    store = module.store_subtitles if is_series else module.store_subtitles_movie

    class Library:
        path = str(subtitles_file)

        @staticmethod
        def add(media_id=1, **values):
            extra = {"sonarrSeriesId": 1} if is_series else {}
            memory_session.add(table(**{"forced": False, **values, media_column: media_id, **extra}))
            memory_session.commit()

        @staticmethod
        def index():
            store(1)

        @staticmethod
        def rows(media_id=1):
            return sorted(memory_session.execute(
                select(table.path, table.language, table.forced, table.hi)
                .where(getattr(table, media_column) == media_id)).all(), key=str)

    return Library


def test_indexing_replaces_the_row_of_a_file_whose_hi_flag_changed(library):
    library.add(path=library.path, language="ea", hi=False, size=1)

    library.index()

    assert library.rows() == [(library.path, "ea", False, True)]


def test_indexing_replaces_the_row_of_a_file_whose_language_changed(library):
    library.add(path=library.path, language="es", hi=True, size=1)

    library.index()

    assert library.rows() == [(library.path, "ea", False, True)]


def test_indexing_keeps_embedded_tracks_and_other_media(library):
    library.add(path=None, language="ea", hi=False, embedded_track_id=3)
    library.add(media_id=2, path=library.path, language="ea", hi=False, size=1)

    library.index()

    assert library.rows() == [(library.path, "ea", False, True), (None, "ea", False, False)]
    assert library.rows(media_id=2) == [(library.path, "ea", False, False)]


LATIN_AS_SPANISH = core._LanguageEquals([(Language("spa", "MX"), Language("spa"))])


def _missing(profile_hi, subtitles):
    profile = [{"language": "es", "forced": "False", "hi": profile_hi, "audio_exclude": "False",
                "audio_only_include": "False"}]
    return calculate_missing_subtitles(profile, None, subtitles, lambda language: False, LATIN_AS_SPANISH)


@pytest.mark.parametrize("profile_hi, forced, hi, expected", [
    ("False", False, False, []),
    ("False", False, True, []),
    ("True", False, True, []),
    ("Excluded", False, True, ["es"]),
    ("False", True, False, ["es"]),
])
def test_equal_language_covers_the_wanted_one(profile_hi, forced, hi, expected):
    assert _missing(profile_hi, [{"code2": "ea", "forced": forced, "hi": hi}]) == expected
