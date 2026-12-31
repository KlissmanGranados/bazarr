# coding=utf-8

from flask_restx import Resource, Namespace

from app.config import settings
from app.events import services
from app.get_providers import list_throttled_providers

from ..utils import authenticate

api_ns_system_services = Namespace('System Services', description='Health of subtitle providers, translator and '
                                                                 'audio engine')

AUDIO_ENGINES = {'whisperai': 'Local Whisper', 'groq': 'Groq', 'antigravity': 'Antigravity'}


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
        from subtitles.tools.translate.core.translator_utils import format_provider_display_name
        from subtitles.tools.translate.services.translator_factory import TranslatorFactory

        # first, since listing the providers also expires the throttles that are over
        throttled = sorted(list_throttled_providers())
        states = {(state['kind'], state['service']): state for state in services.unavailable()}

        rows = [_row('provider', name, name, states, reason,
                     retry if reason and retry != 'now' else None)
                for name, reason, retry in throttled]

        if settings.flow.translate_enabled:
            name = (TranslatorFactory.normalize_translator_type(settings.translator.translator_type)
                    or 'google_translate')
            rows.append(_row('translator', name, format_provider_display_name(name), states))

        if settings.flow.audio_enabled:
            engine = settings.whisperai.engine
            # the pipeline records the local engine as 'whisperai'
            name = engine if engine in ('groq', 'antigravity') else 'whisperai'
            rows.append(_row('audio', name, AUDIO_ENGINES[name], states))

        return {'data': rows}
