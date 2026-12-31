# coding=utf-8

from flask_restx import Resource, Namespace, reqparse, fields, marshal

from app.database import TableEpisodes, TableShows, database, select, get_subtitles_map
from api.swaggerui import subtitles_language_model, audio_language_model
from subtitles.wanted_state import get_missing_languages_map

from ..utils import authenticate, postprocess, add_subtitle_origins, subtitles_with_origin_model

api_ns_episodes = Namespace('Episodes', description='List episodes metadata for specific series or episodes.')


@api_ns_episodes.route('episodes')
class Episodes(Resource):
    get_request_parser = reqparse.RequestParser()
    get_request_parser.add_argument('seriesid[]', type=int, action='append', required=False, default=[],
                                    help='Series IDs to list episodes for')
    get_request_parser.add_argument('episodeid[]', type=int, action='append', required=False, default=[],
                                    help='Episodes ID to list')

    get_subtitles_model = subtitles_with_origin_model(api_ns_episodes)
    get_subtitles_language_model = api_ns_episodes.model('subtitles_language_model', subtitles_language_model)
    get_audio_language_model = api_ns_episodes.model('audio_language_model', audio_language_model)

    get_response_model = api_ns_episodes.model('EpisodeGetResponse', {
        'audio_language': fields.Nested(get_audio_language_model),
        'audio_language_override': fields.String(allow_null=True),
        'episode': fields.Integer(),
        'missing_subtitles': fields.Nested(get_subtitles_language_model),
        'monitored': fields.Boolean(),
        'path': fields.String(),
        'season': fields.Integer(),
        'sonarrEpisodeId': fields.Integer(),
        'sonarrSeriesId': fields.Integer(),
        'subtitles': fields.Nested(get_subtitles_model),
        'title': fields.String(),
        'sceneName': fields.String(),
    })

    @authenticate
    @api_ns_episodes.expect(get_request_parser)
    @api_ns_episodes.response(200, 'Success')
    @api_ns_episodes.response(401, 'Not Authenticated')
    @api_ns_episodes.response(404, 'Series or Episode ID not provided')
    def get(self):
        """List episodes metadata for specific series or episodes"""
        args = self.get_request_parser.parse_args()
        seriesId = args.get('seriesid[]')
        episodeId = args.get('episodeid[]')

        stmt = select(
                TableEpisodes.audio_language,
                TableEpisodes.audio_language_override,
                TableEpisodes.episode,
                TableEpisodes.monitored,
                TableEpisodes.path,
                TableEpisodes.season,
                TableEpisodes.sonarrEpisodeId,
                TableEpisodes.sonarrSeriesId,
                TableEpisodes.title,
                TableEpisodes.sceneName,
                TableShows.profileId
            ).join(TableShows)

        if len(episodeId) > 0:
            stmt_query = database.execute(
                stmt
                .where(TableEpisodes.sonarrEpisodeId.in_(episodeId)))\
                .all()
        elif len(seriesId) > 0:
            stmt_query = database.execute(
                stmt
                .where(TableEpisodes.sonarrSeriesId.in_(seriesId))
                .order_by(TableEpisodes.season.desc(), TableEpisodes.episode.desc()))\
                .all()
        else:
            return "Series or Episode ID not provided", 404

        missing_languages = get_missing_languages_map('series', [x.sonarrEpisodeId for x in stmt_query])
        subtitles_map = get_subtitles_map('series', [x.sonarrEpisodeId for x in stmt_query])
        add_subtitle_origins('series', subtitles_map)

        return marshal([postprocess({
                'audio_language': x.audio_language,
                'audio_language_override': x.audio_language_override,
                'episode': x.episode,
                'missing_subtitles': missing_languages[x.sonarrEpisodeId],
                'monitored': x.monitored,
                'path': x.path,
                'season': x.season,
                'sonarrEpisodeId': x.sonarrEpisodeId,
                'sonarrSeriesId': x.sonarrSeriesId,
                'title': x.title,
                'sceneName': x.sceneName,
                'profileId': x.profileId,  # required to filter desired subtitles when settings.general.embedded_subs_show_desired
                }, subtitles=subtitles_map.get(x.sonarrEpisodeId, [])) for x in stmt_query], self.get_response_model, envelope='data')

    patch_request_parser = reqparse.RequestParser()
    patch_request_parser.add_argument('episodeid', type=int, required=True, help='Episode ID')
    patch_request_parser.add_argument('action', type=str, required=True, choices=['search-missing'],
                                      help='Action to perform from ["search-missing"]')

    @authenticate
    @api_ns_episodes.expect(patch_request_parser)
    @api_ns_episodes.response(204, 'Success')
    @api_ns_episodes.response(400, 'Unknown action')
    @api_ns_episodes.response(401, 'Not Authenticated')
    @api_ns_episodes.response(500, 'Episode file not found. Path mapping issue?')
    def patch(self):
        """Run actions on specific episodes"""
        from subtitles.mass_download import episode_download_subtitles

        args = self.patch_request_parser.parse_args()
        try:
            episode_download_subtitles(args.get('episodeid'))
        except OSError:
            return 'Episode file not found. Path mapping issue?', 500

        return '', 204
