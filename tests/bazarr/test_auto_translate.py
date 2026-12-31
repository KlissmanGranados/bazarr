# coding=utf-8

import json
from types import SimpleNamespace

import pytest

from app.config import settings
from app.database import TableMovies, database, delete, insert


@pytest.fixture
def temp_movie_record(tmp_path):
    radarr_id = 92001
    video_path = tmp_path / "Movie (2025).mkv"
    video_path.write_bytes(b"placeholder")

    database.execute(delete(TableMovies).where(TableMovies.radarrId == radarr_id))
    database.execute(
        insert(TableMovies).values(
            radarrId=radarr_id,
            movie_file_id=601,
            title="Test Movie",
            path=str(video_path),
            tmdbId=920001,
            imdbId="tt9200001",
            year="2025",
            monitored="True",
            sceneName="Movie.2025",
            audio_language="['English']",
        )
    )
    yield {"radarr_id": radarr_id, "video_path": video_path}
    database.execute(delete(TableMovies).where(TableMovies.radarrId == radarr_id))


def test_parse_auto_translate_pairs_normalizes_and_filters():
    from subtitles.tools.translate.auto_translate import parse_auto_translate_pairs

    pairs = parse_auto_translate_pairs([
        " EN : ES ",
        "en:es",
        "ja:es",
        "en:en",
        "english:es",
        "zz:es",
        "malformed",
        "a:b:c",
        "",
    ])
    assert pairs == [("en", "es"), ("ja", "es")]


def test_incompatible_bitmap_embedded_codec_is_skipped(monkeypatch, temp_movie_record):
    from subtitles.tools.translate import auto_translate

    monkeypatch.setattr(auto_translate, "get_binary", lambda name: "/usr/bin/ffprobe")
    streams = [{"index": index, "codec_type": "subtitle", "codec_name": codec, "tags": {"language": "eng"},
                "disposition": {"forced": 0, "hearing_impaired": 0}}
               for index, codec in ((2, "hdmv_pgs_subtitle"), (3, "dvd_subtitle"))]
    monkeypatch.setattr(
        auto_translate.subprocess,
        "run",
        lambda *a, **kw: SimpleNamespace(stdout=json.dumps({"streams": streams}).encode("utf-8")),
    )

    assert auto_translate.find_embedded_source_track(str(temp_movie_record["video_path"]), "en") is None


def test_en_hi_subtitle_not_mistaken_for_hindi_target(tmp_path):
    from subtitles.tools.translate.auto_translate import find_external_source_subtitle, has_target_subtitle

    video_path = tmp_path / "Show.S01E01.mkv"
    video_path.write_bytes(b"video")
    en_hi_srt = tmp_path / "Show.S01E01.en.hi.srt"
    en_hi_srt.write_text("1\n00:00:01,000 --> 00:00:02,000\n[MUSIC]\n", encoding="utf-8")

    assert has_target_subtitle(str(video_path), "hi") is False
    found_en = find_external_source_subtitle(str(video_path), "en")
    assert found_en is not None
    assert found_en.path == str(en_hi_srt)
    assert found_en.hi is True



def test_parse_auto_translate_pairs_accepts_auto_source_and_rejects_auto_target():
    from subtitles.tools.translate.auto_translate import parse_auto_translate_pairs

    assert parse_auto_translate_pairs(['en:es', 'AUTO:es', 'auto:es', 'en:auto', 'auto:auto']) == [
        ('en', 'es'),
        ('auto', 'es'),
    ]


def test_auto_source_prefers_tagged_external_skips_target_and_accepts_untagged(monkeypatch, temp_movie_record):
    from subtitles.tools.translate import auto_translate

    video_path = temp_movie_record['video_path']
    forced_es = video_path.parent / f'{video_path.stem}.es.forced.srt'
    forced_es.write_text('1\n00:00:01,000 --> 00:00:02,000\nForzado\n', encoding='utf-8')
    untagged_srt = video_path.parent / f'{video_path.stem}.srt'
    untagged_srt.write_text('1\n00:00:01,000 --> 00:00:02,000\nUnknown lang text\n', encoding='utf-8')
    tagged_fr = video_path.parent / f'{video_path.stem}.fr.srt'
    tagged_fr.write_text('1\n00:00:01,000 --> 00:00:02,000\nBonjour\n', encoding='utf-8')
    monkeypatch.setitem(settings.general, 'subfolder', 'current')

    def source():
        return auto_translate.find_external_source_subtitle(str(video_path), 'auto', exclude_code2='es')

    # A forced subtitle is neither the full target nor a source
    assert auto_translate.has_target_subtitle(str(video_path), 'es') is False
    assert auto_translate.has_target_subtitle(str(video_path), 'es', forced=True) is True
    assert (source().path, source().language_code2) == (str(tagged_fr), 'fr')

    tagged_fr.unlink()
    assert (source().path, source().language_code2) == (str(untagged_srt), None)


def test_has_target_subtitle_recognizes_translated_variants_and_m49(monkeypatch, tmp_path):
    from subtitles.tools.translate.auto_translate import has_target_subtitle

    monkeypatch.setitem(settings.general, "subfolder", "current")
    monkeypatch.setitem(settings.general, "use_m49_language_tag", False)

    for idx, sub_name in enumerate(
        [
            "Movie.Translated.es.srt",
            "Movie.Translated.es.hi.srt",
            "Movie.Translated.es.ass",
            "Movie.translated.es.srt",
        ]
    ):
        case_dir = tmp_path / f"case_{idx}"
        case_dir.mkdir()
        video = case_dir / "Movie.mkv"
        video.write_bytes(b"video")
        (case_dir / sub_name).write_text("1\n00:00:01,000 --> 00:00:02,000\nHola\n", encoding="utf-8")
        assert has_target_subtitle(str(video), "es") is True

    m49_dir = tmp_path / "m49"
    m49_dir.mkdir()
    m49_video = m49_dir / "Movie.mkv"
    m49_video.write_bytes(b"video")
    (m49_dir / "Movie.Translated.es-419.srt").write_text("1\n", encoding="utf-8")
    assert has_target_subtitle(str(m49_video), "ea") is True

    neg_dir = tmp_path / "negative"
    neg_dir.mkdir()
    neg_video = neg_dir / "Movie.mkv"
    neg_video.write_bytes(b"video")
    (neg_dir / "Movie.Translated.es.forced.srt").write_text("1\n", encoding="utf-8")
    (neg_dir / "Movie.Translated.srt").write_text("1\n", encoding="utf-8")
    (neg_dir / "Movie.Translated.en.hi.srt").write_text("1\n", encoding="utf-8")
    assert has_target_subtitle(str(neg_video), "es") is False
    assert has_target_subtitle(str(neg_video), "hi") is False


def test_find_external_source_subtitle_auto_handles_translated_marker_and_prefers_original(monkeypatch, tmp_path):
    from subtitles.tools.translate.auto_translate import find_external_source_subtitle

    monkeypatch.setitem(settings.general, "subfolder", "current")

    video = tmp_path / "Show.mkv"
    video.write_bytes(b"video")
    target_es = tmp_path / "Show.Translated.es.srt"
    target_es_hi = tmp_path / "Show.Translated.es.hi.srt"
    bogus_translated = tmp_path / "Show.Translated.srt"
    target_es.write_text("1\n", encoding="utf-8")
    target_es_hi.write_text("1\n", encoding="utf-8")
    bogus_translated.write_text("1\n", encoding="utf-8")

    # Never pick Movie.Translated.es.srt, Movie.Translated.es.hi.srt, or Movie.Translated.srt as auto source
    assert find_external_source_subtitle(str(video), "auto", exclude_code2="es") is None

    # Even when indexed with missing code2, Movie.Translated.es.srt and Movie.Translated.srt must be skipped
    assert (
        find_external_source_subtitle(
            str(video),
            "auto",
            existing_subtitles=[
                {"path": str(target_es), "code2": None, "forced": False, "hi": False},
                {"path": str(bogus_translated), "code2": None, "forced": False, "hi": False},
            ],
            exclude_code2="es",
        )
        is None
    )

    # Non-target translated subtitle is parsed with its real language code
    translated_fr = tmp_path / "Show.Translated.fr.srt"
    translated_fr.write_text("1\n", encoding="utf-8")
    found_fr = find_external_source_subtitle(str(video), "auto", exclude_code2="es")
    assert found_fr is not None
    assert found_fr.path == str(translated_fr)
    assert found_fr.language_code2 == "fr"
    assert found_fr.is_translated is True

    # When both original and .Translated source exist, prefer original
    original_fr = tmp_path / "Show.fr.srt"
    original_fr.write_text("1\n", encoding="utf-8")
    preferred = find_external_source_subtitle(str(video), "auto", exclude_code2="es")
    assert preferred is not None
    assert preferred.path == str(original_fr)
    assert preferred.language_code2 == "fr"
    assert preferred.is_translated is False
