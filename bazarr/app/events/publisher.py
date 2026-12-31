# coding=utf-8
"""The way the rest of Bazarr reports that something happened."""

import logging

from . import delivery
from .event import Event


def _query_media(media_type: str, media_id: int) -> dict:
    """The series id and the name of a media, as notifications have always written it."""
    import app.database as db

    if media_type == 'episode':
        row = db.database.execute(
            db.select(db.TableShows.title, db.TableShows.year, db.TableEpisodes.sonarrSeriesId,
                      db.TableEpisodes.season, db.TableEpisodes.episode,
                      db.TableEpisodes.title.label('episode_title'))
            .select_from(db.TableEpisodes)
            .join(db.TableShows, db.TableShows.sonarrSeriesId == db.TableEpisodes.sonarrSeriesId)
            .where(db.TableEpisodes.sonarrEpisodeId == media_id)).first()
    else:
        row = db.database.execute(
            db.select(db.TableMovies.title, db.TableMovies.year)
            .where(db.TableMovies.radarrId == media_id)).first()
    if not row:
        return {}

    year = f' ({row.year})' if row.year not in [None, '', '0'] else ''
    if media_type != 'episode':
        return {'title': f'{row.title}{year}'}
    return {'series_id': row.sonarrSeriesId,
            'title': f'{row.title}{year} - S{row.season:02d}E{row.episode:02d} - {row.episode_title}'}


_load_media = _query_media


def publish(name: str, media_type: str | None = None, media_id=None, *, message: str | None = None, **fields) -> None:
    """Emit an event about a media ('episode', 'series' or 'movie'). Never raises and never waits for a delivery.

    ``message`` is what happened; the name of the media is put in front of it. ``fields`` are those of ``Event``.
    """
    try:
        media = {}
        if media_type is not None:
            media_type = 'movie' if media_type == 'movie' else 'episode'
            fields['media_type'] = media_type
        if media_type is not None and media_id is not None:
            media_id = int(media_id)
            fields['radarr_id' if media_type == 'movie' else 'episode_id'] = media_id
            try:
                media = _load_media(media_type, media_id)
            except Exception as error:
                logging.debug(f'BAZARR unable to read the media of event {name}: {type(error).__name__}')
        for key, value in media.items():
            if fields.get(key) is None:
                fields[key] = value
        if message:
            message = f"{media['title']} : {message}" if media.get('title') else message
        delivery.emit(Event(name, message=message, **fields))
    except Exception as error:
        logging.error(f'BAZARR unable to publish event {name}: {type(error).__name__}')


def publish_result(name: str, media_type: str, media_id, result, **fields) -> None:
    """Publish what a download processing returned: the paths and values it gave the post-processing command."""
    publish(name, media_type, media_id, message=getattr(result, 'message', None),
            **{**getattr(result, 'event_fields', {}), **fields})
