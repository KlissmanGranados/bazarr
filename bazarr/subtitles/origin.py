# coding=utf-8
"""Where each existing subtitle came from.

Worked out on demand from what Bazarr already records: the latest history entry of the subtitle file and, without
one, the file-name markers of the files the subtitle flow writes itself.
"""

import re

from app.database import (TableEpisodesSubtitles, TableHistory, TableHistoryMovie, TableMoviesSubtitles, database,
                          select)
from subtitles.tools.translate.auto_translate import TRACK_MARKER
from subtitles.tools.translate.main import TRANSLATED_SUBTITLE_MARKER, WHISPER_SUBTITLE_MARKER

_QUERY_CHUNK = 900

# History actions, see sonarr/history.py and radarr/history.py. A sync (5) does not change where a subtitle came from;
# a delete (0) makes the earlier entries stale.
_DELETED = 0
_DOWNLOADED = (1, 2, 3)
_UPLOADED = 4
_TRANSLATED = 6
_EXTRACTED = 7
_GENERATED = 8  # from audio
_ORIGIN_ACTIONS = (_DELETED, *_DOWNLOADED, _UPLOADED, _TRANSLATED, _EXTRACTED, _GENERATED)

_TRANSLATION_SOURCE = re.compile(r'^(.+?) subtitles translated to ')
_UNKNOWN_SOURCES = ('Auto-detected', 'Unknown')

# <video>.<marker>.<language>[.<modifier>].<extension>
_MARKER = re.compile(rf'\.({TRANSLATED_SUBTITLE_MARKER}|{WHISPER_SUBTITLE_MARKER})'
                     r'\.[^./\\]+(?:\.(?:hi|sdh|cc|forced))?\.[^./\\]+$', re.IGNORECASE)
_TRACK = re.compile(rf'\.{TRACK_MARKER}\d+(?:\.[^./\\]+){{1,4}}$', re.IGNORECASE)

_TABLES = {
    'series': (TableEpisodesSubtitles, TableEpisodesSubtitles.sonarrEpisodeId, TableHistory,
               TableHistory.sonarrEpisodeId),
    'movie': (TableMoviesSubtitles, TableMoviesSubtitles.radarrId, TableHistoryMovie, TableHistoryMovie.radarrId),
}


def _origin(kind, provider=None, score=None, translator=None, source_language=None, engine=None):
    return {'kind': kind, 'provider': provider, 'score': score, 'translator': translator,
            'source_language': source_language, 'engine': engine}


def _from_history(entry):
    if entry.action == _UPLOADED:
        return _origin('uploaded')
    if entry.action == _EXTRACTED or entry.provider == 'embeddedsubtitles':
        return _origin('extracted')
    if entry.action == _TRANSLATED:
        match = _TRANSLATION_SOURCE.match(entry.description or '')
        source = match.group(1) if match else None
        return _origin('translated', translator=entry.provider,
                       source_language=None if source in _UNKNOWN_SOURCES else source)
    if entry.action == _GENERATED or entry.provider == 'whisperai':
        return _origin('generated', engine=entry.provider)
    score = round(entry.score * 100 / entry.score_out_of) if entry.score and entry.score_out_of else None
    return _origin('downloaded', provider=entry.provider, score=score)


def _from_file_name(path):
    if _TRACK.search(path):
        return _origin('extracted')
    match = _MARKER.search(path)
    if not match:
        return _origin('unknown')
    return _origin('translated' if match.group(1).lower() == TRANSLATED_SUBTITLE_MARKER.lower() else 'generated')


def _latest_history(media_type, media_ids):
    """Return {(media id, subtitles path): latest entry that says where the file came from, or that it was deleted}."""
    _, _, history_table, history_media_id = _TABLES[media_type]
    history = database.execute(
        select(history_media_id.label('media_id'), history_table.subtitles_path, history_table.action,
               history_table.provider, history_table.subs_id, history_table.language, history_table.score,
               history_table.score_out_of, history_table.description)
        .where(history_media_id.in_(media_ids), history_table.action.in_(_ORIGIN_ACTIONS),
               history_table.subtitles_path.is_not(None))
        .order_by(history_table.timestamp, history_table.id)
    ).all()
    # Both tables keep the path as Sonarr/Radarr see it; the latest entry of a file wins.
    return {(entry.media_id, entry.subtitles_path): entry for entry in history}


def get_provider_subtitles(media_type: str, media_ids: list[int]) -> dict:
    """Return {(media id, subtitles path): history entry} of the files a provider delivered, the only ones that can be
    blacklisted. Each entry has the provider, subs_id and language of the download."""
    found = {}
    for offset in range(0, len(media_ids), _QUERY_CHUNK):
        for key, entry in _latest_history(media_type, media_ids[offset:offset + _QUERY_CHUNK]).items():
            if entry.subs_id and entry.provider and _from_history(entry)['kind'] == 'downloaded' \
                    and entry.action in _DOWNLOADED:
                found[key] = entry
    return found


def get_subtitle_origins(media_type: str, media_ids: list[int]) -> dict[int, dict]:
    """Return {subtitle row id: origin} for every subtitle of the given episodes ('series') or movies ('movie').

    Runs two queries per chunk of media, whatever the number of subtitles.
    """
    subtitle_table, subtitle_media_id, _, _ = _TABLES[media_type]
    origins = {}
    for offset in range(0, len(media_ids), _QUERY_CHUNK):
        chunk = media_ids[offset:offset + _QUERY_CHUNK]
        subtitles = database.execute(
            select(subtitle_table.id, subtitle_media_id.label('media_id'), subtitle_table.path)
            .where(subtitle_media_id.in_(chunk))
        ).all()
        latest = _latest_history(media_type, chunk)

        for subtitle in subtitles:
            entry = latest.get((subtitle.media_id, subtitle.path))
            if not subtitle.path:
                origins[subtitle.id] = _origin('embedded')
            elif entry is None or entry.action == _DELETED:
                origins[subtitle.id] = _from_file_name(subtitle.path)
            else:
                origins[subtitle.id] = _from_history(entry)
    return origins
