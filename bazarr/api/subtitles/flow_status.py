# coding=utf-8

from flask_restx import Namespace, Resource, reqparse

from subtitles.tools.pipeline_status import get_flow_status

from ..utils import authenticate

api_ns_subtitles_flow_status = Namespace(
    'Subtitles Flow Status',
    description='Current subtitle flow step and reasons for episodes and movies',
)


@api_ns_subtitles_flow_status.route('subtitles/flow-status')
class SubtitlesFlowStatus(Resource):
    get_request_parser = reqparse.RequestParser()
    get_request_parser.add_argument('type', type=str, required=True, choices=['episode', 'movie'],
                                    help='Media type from ["episode", "movie"]')
    get_request_parser.add_argument('id[]', type=int, required=True, action='append',
                                    help='sonarrEpisodeId or radarrId values')

    @authenticate
    @api_ns_subtitles_flow_status.doc(parser=get_request_parser)
    @api_ns_subtitles_flow_status.response(200, 'Success')
    @api_ns_subtitles_flow_status.response(400, 'Invalid request')
    @api_ns_subtitles_flow_status.response(401, 'Not Authenticated')
    def get(self):
        """Return the current subtitle flow state for the given episodes or movies"""
        args = self.get_request_parser.parse_args()
        statuses = get_flow_status(args['type'], args['id[]'])
        return {'data': list(statuses.values())}
