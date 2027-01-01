# coding=utf-8

from flask_restx import Namespace, Resource, inputs, reqparse

from app.config import settings
from subtitles.rejected import (count_failures, delete_rejected_subtitles, dismiss_rejected_syncs,
                                get_rejected_syncs, ids_up_to, list_rejected_syncs)
from subtitles.sync import sync_subtitles

from ..utils import authenticate
from .subtitles import postprocess_subtitles

api_ns_subtitles_rejected = Namespace('Subtitles Rejected',
                                      description='What failed: subtitles that could not be synchronized, and '
                                                  'other jobs')


def _retry(row, video_path, subtitles_path):
    """Synchronize this file again with the current settings."""
    is_episode = bool(row.sonarrEpisodeId)
    media_type, media_id = ('episode', row.sonarrEpisodeId) if is_episode else ('movie', row.radarrId)
    sync_subtitles(video_path=video_path, srt_path=subtitles_path, srt_lang=row.language, forced=False, hi=row.hi,
                   percent_score=0,  # always sync when requested manually
                   sonarr_series_id=row.sonarrSeriesId, sonarr_episode_id=row.sonarrEpisodeId, radarr_id=row.radarrId,
                   max_offset_seconds=str(settings.subsync.max_offset_seconds), reference=video_path, force_sync=True,
                   callback=lambda: postprocess_subtitles(subtitles_path, media_type, row, media_id))


_an_id = inputs.int_range(1, 2 ** 31 - 1)
_NO_TARGET = 'Either "id[]" or "up_to" is required'


def _add_target(parser):
    """Let the request say which failures it is about."""
    parser.add_argument('id[]', type=_an_id, required=False, action='append', default=[],
                        help='Ids of the failures. "retry" and "delete" skip the jobs, which have no file')
    parser.add_argument('up_to', type=_an_id, required=False, default=None,
                        help='Instead of "id[]": every failure listed when "last_id" was this one')
    parser.add_argument('except[]', type=_an_id, required=False, action='append', default=[],
                        help='With "up_to", the ids to leave out')


def _target_ids(args):
    if bool(args['id[]']) == (args['up_to'] is not None):
        return None
    return list(dict.fromkeys(args['id[]'])) or ids_up_to(args['up_to'], args['except[]'])


@api_ns_subtitles_rejected.route('subtitles/rejected')
class SubtitlesRejected(Resource):
    get_request_parser = reqparse.RequestParser()
    get_request_parser.add_argument('start', type=inputs.natural, required=False, default=0,
                                    help='Paging start integer')
    get_request_parser.add_argument('length', type=inputs.positive, required=False, default=None,
                                    help='Paging length integer, everything by default')

    patch_request_parser = reqparse.RequestParser()
    patch_request_parser.add_argument('action', type=str, required=True, choices=['retry', 'dismiss', 'delete'],
                                      help='Action from ["retry", "dismiss", "delete"]. "delete" removes the files')
    _add_target(patch_request_parser)
    patch_request_parser.add_argument('blacklist', type=inputs.boolean, required=False, default=False,
                                      help='With "delete", also blacklist the files a provider delivered and search '
                                           'their replacement')

    @authenticate
    @api_ns_subtitles_rejected.doc(parser=get_request_parser)
    @api_ns_subtitles_rejected.response(200, 'Success')
    @api_ns_subtitles_rejected.response(401, 'Not Authenticated')
    def get(self):
        """List what failed, newest first"""
        args = self.get_request_parser.parse_args()
        return list_rejected_syncs(start=args['start'], length=args['length'])

    @authenticate
    @api_ns_subtitles_rejected.doc(parser=patch_request_parser)
    @api_ns_subtitles_rejected.response(204, 'Success')
    @api_ns_subtitles_rejected.response(400, 'Invalid request')
    @api_ns_subtitles_rejected.response(401, 'Not Authenticated')
    def patch(self):
        """Synchronize again, dismiss or delete what failed"""
        args = self.patch_request_parser.parse_args()
        ids = _target_ids(args)
        if ids is None:
            return _NO_TARGET, 400
        if args['action'] == 'retry':
            for rejected in get_rejected_syncs(ids):
                _retry(*rejected)
        elif args['action'] == 'dismiss':
            dismiss_rejected_syncs(ids)
        else:
            delete_rejected_subtitles(ids, blacklist=args['blacklist'])
        return '', 204


@api_ns_subtitles_rejected.route('subtitles/rejected/count')
class SubtitlesRejectedCount(Resource):
    get_request_parser = reqparse.RequestParser()
    _add_target(get_request_parser)

    @authenticate
    @api_ns_subtitles_rejected.doc(parser=get_request_parser)
    @api_ns_subtitles_rejected.response(200, 'Success')
    @api_ns_subtitles_rejected.response(400, 'Invalid request')
    @api_ns_subtitles_rejected.response(401, 'Not Authenticated')
    def get(self):
        """Count what an action on these failures would reach now"""
        ids = _target_ids(self.get_request_parser.parse_args())
        return (_NO_TARGET, 400) if ids is None else count_failures(ids)
