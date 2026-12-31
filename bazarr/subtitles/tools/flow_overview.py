# coding=utf-8
"""How many missing subtitles of each series are in each state of the subtitle flow."""

from app.database import (TableEpisodes, TableMissingSubtitles, TableShows, database, get_exclusion_clause, select)
from subtitles.tools.pipeline_status import get_flow_status

_QUERY_CHUNK = 900

# Jobs that do not name their step are told apart by their queue lane.
_LANE_STEP = {'search': 'search', 'translate': 'translate', 'whisper': 'audio'}

# Last outcomes that mean the flow ran and could not produce the subtitle.
_NO_RESULT_STATUSES = frozenset(('no_result', 'no_source', 'whisper_empty', 'whisper_unknown_language',
                                 'missing_source', 'missing_video'))


def _episodes_with_missing_subtitles(series_ids):
    """(series id, episode id) pairs, leaving out what the series list leaves out of its missing count."""
    rows = []
    for offset in range(0, len(series_ids), _QUERY_CHUNK):
        rows.extend(database.execute(
            select(TableEpisodes.sonarrSeriesId, TableEpisodes.sonarrEpisodeId)
            .join(TableShows, TableShows.sonarrSeriesId == TableEpisodes.sonarrSeriesId)
            .join(TableMissingSubtitles, (TableMissingSubtitles.media_type == 'series') &
                  (TableMissingSubtitles.media_id == TableEpisodes.sonarrEpisodeId))
            .where(TableEpisodes.sonarrSeriesId.in_(series_ids[offset:offset + _QUERY_CHUNK]),
                   *get_exclusion_clause('series'))
            .distinct()
            .order_by(TableEpisodes.sonarrEpisodeId)
        ).all())
    return rows


def _count_key(status):
    state = status['state']
    if state in ('queued', 'backoff'):
        return state
    last = status['last']
    return 'no_result' if last and last['status'] in _NO_RESULT_STATUSES else 'idle'


def get_series_flow_overview(series_ids) -> list[dict]:
    """Return one entry per requested series with its missing subtitles counted by flow state."""
    series_ids = [int(series_id) for series_id in dict.fromkeys(series_ids)]
    overview = {series_id: {'series_id': series_id, 'missing': 0, 'running': {}, 'queued': 0, 'backoff': 0,
                            'no_result': 0, 'idle': 0}
                for series_id in series_ids}

    rows = _episodes_with_missing_subtitles(series_ids)
    statuses = get_flow_status('episode', [row.sonarrEpisodeId for row in rows])
    for row in rows:
        status = statuses[row.sonarrEpisodeId]
        count = len(status['missing'])
        if not count:
            continue
        entry = overview[row.sonarrSeriesId]
        entry['missing'] += count
        if status['state'] == 'running':
            step = status['step'] or _LANE_STEP.get(status['lane'])
            entry['running'][step] = entry['running'].get(step, 0) + count
        else:
            entry[_count_key(status)] += count

    for entry in overview.values():
        entry['running'] = [{'step': step, 'count': count} for step, count in entry['running'].items()]
    return list(overview.values())
