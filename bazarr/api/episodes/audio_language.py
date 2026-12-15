# coding=utf-8

from flask_restx import Resource, Namespace, reqparse

from app.database import TableEpisodes, database, select, update
from app.event_handler import event_stream
from subtitles.tools.translate.auto_translate import _normalize_code2

from ..utils import authenticate

api_ns_episodes_audio_language = Namespace('Episodes Audio Language',
                                           description='Override the audio language of a specific episode')


@api_ns_episodes_audio_language.route('episodes/audio-language')
class EpisodesAudioLanguage(Resource):
    post_request_parser = reqparse.RequestParser()
    post_request_parser.add_argument('episodeid', type=int, required=True, help='Episode ID')
    post_request_parser.add_argument('language', type=str, required=False, default='',
                                     help='Audio language as ISO 639-1 code, or empty to clear the override')

    @authenticate
    @api_ns_episodes_audio_language.expect(post_request_parser)
    @api_ns_episodes_audio_language.response(204, 'Success')
    @api_ns_episodes_audio_language.response(400, 'Invalid audio language')
    @api_ns_episodes_audio_language.response(401, 'Not Authenticated')
    @api_ns_episodes_audio_language.response(404, 'Episode not found')
    def post(self):
        """Set or clear the audio language override of an episode"""
        args = self.post_request_parser.parse_args()
        episode_id = args.get('episodeid')
        language = (args.get('language') or '').strip()

        if language:
            language = _normalize_code2(language)
            if not language:
                return 'Invalid audio language', 400
        else:
            language = None

        exists = database.execute(
            select(TableEpisodes.sonarrEpisodeId).where(TableEpisodes.sonarrEpisodeId == episode_id)).first()
        if not exists:
            return 'Episode not found', 404

        database.execute(
            update(TableEpisodes)
            .values(audio_language_override=language)
            .where(TableEpisodes.sonarrEpisodeId == episode_id))

        event_stream(type='episode', payload=episode_id)

        return '', 204
