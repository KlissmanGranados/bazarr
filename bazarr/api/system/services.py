# coding=utf-8

from flask_restx import Resource, Namespace

from app.config import settings
from app.events import services
from app.get_providers import list_throttled_providers

from ..utils import authenticate

api_ns_system_services = Namespace('System Services', description='Health of subtitle providers, translator and '
                                                                 'audio engine')

# the pipeline records the local engine as 'whisperai'
AUDIO_ENGINES = {'local': ('whisperai', 'Local Whisper'), 'groq': ('groq', 'Groq'),
                 'antigravity': ('antigravity', 'Antigravity')}


def _row(kind, name, label, states, reason=None, retry=None):
    """A throttled provider is given a reason; anything else is ok unless the events package says it is unavailable."""
    state = states.get((kind, name))
    if reason:
        status = 'throttled'
    elif state:
        status, reason = 'unavailable', state['reason']
    else:
        status = 'ok'
    return {'kind': kind, 'name': name, 'label': label, 'status': status, 'reason': reason,
            'since': state['since'].isoformat() if state else None, 'retry': retry}


@api_ns_system_services.route('system/services')
class SystemServices(Resource):
    @authenticate
    @api_ns_system_services.response(200, 'Success')
    @api_ns_system_services.response(401, 'Not Authenticated')
    def get(self):
        """List the services the subtitle flow depends on and whether they can be used"""
        # Imported here: importing the subtitles package loads the whole subtitle stack
        from subtitles.tools import antigravity_cli
        from subtitles.tools.translate.core.translator_utils import format_provider_display_name
        from subtitles.tools.translate.main import resolve_translator_chain

        # first, since listing the providers also expires the throttles that are over
        throttled = sorted(list_throttled_providers())
        states = {(state['kind'], state['service']): state for state in services.unavailable()}

        rows = [_row('provider', name, name, states, reason,
                     retry if reason and retry != 'now' else None)
                for name, reason, retry in throttled]

        if settings.flow.translate_enabled:
            rows.extend(_row('translator', name, format_provider_display_name(name), states)
                        for name in resolve_translator_chain())

        if settings.flow.audio_enabled:
            rows.extend(_row('audio', *AUDIO_ENGINES[engine], states) for engine in settings.whisperai.engines)

        # Without its command, Antigravity is skipped before any failure can be recorded
        if not antigravity_cli.find_binary():
            for row in rows:
                if row['name'] == 'antigravity' and row['status'] == 'ok':
                    row.update(status='unavailable', reason='The agy command is not installed')

        return {'data': rows}
