# coding=utf-8

from flask_restx import Namespace, Resource, reqparse

from app.config import settings
from app.database import TableEpisodes, TableMovies, TableShows, database, select
from subtitles.tools.translate.auto_translate import parse_auto_translate_pairs

from ..utils import authenticate

api_ns_subtitles_auto_translate = Namespace(
    'Subtitles Auto Translate',
    description='Trigger automatic subtitle translation on demand',
)


@api_ns_subtitles_auto_translate.route('subtitles/auto-translate')
class SubtitlesAutoTranslate(Resource):
    post_request_parser = reqparse.RequestParser()
    post_request_parser.add_argument('type', type=str, required=True, help='Media type from ["episode", "movie", "series"]')
    post_request_parser.add_argument('id', type=int, required=True, help='Media ID (sonarrEpisodeId, radarrId, or sonarrSeriesId)')
    post_request_parser.add_argument('source_language', type=str, required=False, help='Optional source language code2 override or "auto"')
    post_request_parser.add_argument('target_language', type=str, required=False, help='Optional target language code2 override')
    post_request_parser.add_argument('original_format', type=str, required=False, help='Preserve original subtitle format ["True", "False"]')

    @authenticate
    @api_ns_subtitles_auto_translate.doc(parser=post_request_parser)
    @api_ns_subtitles_auto_translate.response(204, 'Success')
    @api_ns_subtitles_auto_translate.response(400, 'Invalid request or no language pairs configured')
    @api_ns_subtitles_auto_translate.response(401, 'Not Authenticated')
    @api_ns_subtitles_auto_translate.response(404, 'Episode, series, or movie not found')
    @api_ns_subtitles_auto_translate.response(409, 'Translation is disabled, or the options cannot be applied')
    def post(self):
        """Queue automatic subtitle translation (external or embedded) for an episode, movie, or series."""
        args = self.post_request_parser.parse_args()
        media_type = (args.get('type') or '').strip().lower()
        media_id = args.get('id')
        source_language = args.get('source_language')
        target_language = args.get('target_language')

        if not getattr(settings.translator, 'auto_translate_manual_enabled', True):
            return 'On-demand automatic translation is disabled in settings', 409

        from subtitles.tools import flow_config, pipeline
        if 'translate' not in flow_config.effective_group_order('process'):
            return 'The Translate step of the subtitle flow is off', 409

        if media_type not in ('episode', 'movie', 'series'):
            return 'Invalid media type; expected episode, movie, or series', 400

        if bool(source_language) != bool(target_language):
            return 'Both source_language and target_language are required when specifying a custom pair', 400

        if source_language and target_language:
            pairs = parse_auto_translate_pairs([f'{source_language}:{target_language}'])
            if not pairs:
                return 'Invalid source_language or target_language pair', 400
        else:
            pairs = parse_auto_translate_pairs()
            if not pairs:
                return 'No automatic translation language pairs configured', 400

        target_langs = list(dict.fromkeys(dst for _, dst in pairs))
        options = {}
        if source_language:
            options['source_language'] = pairs[0][0]
        if args.get('original_format') is not None:
            options['original_format'] = str(args['original_format']).strip().lower() == 'true'

        if media_type == 'series':
            if not database.execute(
                    select(TableShows.sonarrSeriesId).where(TableShows.sonarrSeriesId == media_id)).first():
                return 'Series not found', 404
            kind = 'episode'
            ids = [episode.sonarrEpisodeId for episode in database.execute(
                select(TableEpisodes.sonarrEpisodeId).where(TableEpisodes.sonarrSeriesId == media_id)).all()]
        else:
            id_column = TableEpisodes.sonarrEpisodeId if media_type == 'episode' else TableMovies.radarrId
            if not database.execute(select(id_column).where(id_column == media_id)).first():
                return f'{media_type.capitalize()} not found', 404
            kind, ids = media_type, [media_id]

        # A job already queued for a media would make this request skip it and lose its options
        if options and any(pipeline.has_active_job(kind, item_id) for item_id in ids):
            return 'A subtitle flow job is already queued for this media; try again when it finishes', 409

        # The flow targets what Bazarr reports as missing, unless the caller named a target explicitly.
        if source_language and target_language:
            for item_id in ids:
                pipeline.enqueue_for_languages(kind, item_id, target_langs, trigger='manual', **options)
        else:
            pipeline.enqueue_pipeline_for_missing(kind, ids, trigger='manual', **options)

        return '', 204
