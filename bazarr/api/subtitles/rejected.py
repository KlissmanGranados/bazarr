# coding=utf-8

from flask_restx import Namespace, Resource, inputs, reqparse

from app.config import settings
from subtitles.rejected import (delete_rejected_subtitles, dismiss_rejected_syncs, get_rejected_syncs,
                                list_rejected_syncs)
from subtitles.sync import sync_subtitles

from ..utils import authenticate
from .subtitles import postprocess_subtitles

api_ns_subtitles_rejected = Namespace('Subtitles Rejected',
                                      description='Subtitles whose synchronization was rejected or failed')


def _retry(row, video_path, subtitles_path):
    """Synchronize this file again with the current settings."""
    is_episode = bool(row.sonarrEpisodeId)
    media_type, media_id = ('episode', row.sonarrEpisodeId) if is_episode else ('movie', row.radarrId)
    sync_subtitles(video_path=video_path, srt_path=subtitles_path, srt_lang=row.language, forced=False, hi=row.hi,
                   percent_score=0,  # always sync when requested manually
                   sonarr_series_id=row.sonarrSeriesId, sonarr_episode_id=row.sonarrEpisodeId, radarr_id=row.radarrId,
                   max_offset_seconds=str(settings.subsync.max_offset_seconds), reference=video_path, force_sync=True,
                   callback=lambda: postprocess_subtitles(subtitles_path, media_type, row, media_id))


@api_ns_subtitles_rejected.route('subtitles/rejected')
class SubtitlesRejected(Resource):
    patch_request_parser = reqparse.RequestParser()
    patch_request_parser.add_argument('action', type=str, required=True, choices=['retry', 'dismiss', 'delete'],
                                      help='Action from ["retry", "dismiss", "delete"]. "delete" removes the files')
    patch_request_parser.add_argument('id[]', type=int, required=True, action='append',
                                      help='Ids of the rejected subtitles')
    patch_request_parser.add_argument('blacklist', type=inputs.boolean, required=False, default=False,
                                      help='With "delete", also blacklist the files a provider delivered and search '
                                           'their replacement')

    @authenticate
    @api_ns_subtitles_rejected.response(200, 'Success')
    @api_ns_subtitles_rejected.response(401, 'Not Authenticated')
    def get(self):
        """List the subtitles whose synchronization was rejected or failed"""
        return {'data': list_rejected_syncs()}

    @authenticate
    @api_ns_subtitles_rejected.doc(parser=patch_request_parser)
    @api_ns_subtitles_rejected.response(204, 'Success')
    @api_ns_subtitles_rejected.response(400, 'Invalid request')
    @api_ns_subtitles_rejected.response(401, 'Not Authenticated')
    def patch(self):
        """Synchronize again, dismiss or delete rejected subtitles"""
        args = self.patch_request_parser.parse_args()
        ids = list(dict.fromkeys(args['id[]']))
        if args['action'] == 'retry':
            for rejected in get_rejected_syncs(ids):
                _retry(*rejected)
        elif args['action'] == 'dismiss':
            dismiss_rejected_syncs(ids)
        else:
            delete_rejected_subtitles(ids, blacklist=args['blacklist'])
        return '', 204
