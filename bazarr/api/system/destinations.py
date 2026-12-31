# coding=utf-8

from flask import request
from flask_restx import Resource, Namespace, reqparse

from app.events import EVENTS, repository
from app.events.adapters import ADAPTERS
from app.events.delivery import send_test

from ..utils import authenticate

api_ns_system_destinations = Namespace('System Destinations', description='Manage notification destinations')

DESTINATION_FIELDS = {'kind', 'name', 'enabled', 'config', 'events'}

id_parser = reqparse.RequestParser()
id_parser.add_argument('id', type=int, required=True, location='args', help='Destination ID')


def _json_object(allowed):
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        raise ValueError('A JSON object is required')
    unknown = set(body) - allowed
    if unknown:
        raise ValueError(f'Unknown fields: {", ".join(sorted(unknown))}')
    return body


@api_ns_system_destinations.route('system/destinations')
class Destinations(Resource):
    @authenticate
    def get(self):
        """List notification destinations"""
        return {'data': repository.list_destinations()}

    @authenticate
    def post(self):
        """Add a notification destination"""
        try:
            body = _json_object(DESTINATION_FIELDS)
            return repository.create_destination(
                kind=body.get('kind'), name=body.get('name'), config=body.get('config'), events=body.get('events'),
                enabled=body.get('enabled', True)), 201
        except repository.DestinationExists as error:
            return {'message': str(error)}, 409
        except ValueError as error:
            return {'message': str(error)}, 400

    @authenticate
    @api_ns_system_destinations.expect(id_parser)
    def patch(self):
        """Update a notification destination"""
        destination_id = id_parser.parse_args()['id']
        try:
            destination = repository.update_destination(destination_id, _json_object(DESTINATION_FIELDS))
        except repository.DestinationExists as error:
            return {'message': str(error)}, 409
        except ValueError as error:
            return {'message': str(error)}, 400
        if destination is None:
            return {'message': 'Destination not found'}, 404
        return destination

    @authenticate
    @api_ns_system_destinations.expect(id_parser)
    def delete(self):
        """Remove a notification destination"""
        if not repository.delete_destination(id_parser.parse_args()['id']):
            return {'message': 'Destination not found'}, 404
        return '', 204


@api_ns_system_destinations.route('system/destinations/test')
class DestinationTest(Resource):
    @authenticate
    def post(self):
        """Send a test event to a destination configuration, saved or not"""
        try:
            body = _json_object(DESTINATION_FIELDS | {'event'})
            event_id = body.get('event', 'subtitle.downloaded')
            repository.validate_destination(body.get('kind'), body.get('config'), [event_id])
        except ValueError as error:
            return {'message': str(error)}, 400
        failure = ADAPTERS[body['kind']].unavailable() or send_test(body['kind'], body['config'], event_id)
        if failure:
            return {'message': failure}, 502
        return '', 204


@api_ns_system_destinations.route('system/destinations/events')
class DestinationEvents(Resource):
    @authenticate
    def get(self):
        """List the events and which of them each destination kind can receive"""
        return {
            'data': [{'id': e.id, 'label': e.label, 'description': e.description, 'about_media': e.about_media,
                      'media_server': e.media_server} for e in EVENTS.values()],
            'kinds': [{'kind': kind, 'events': [i for i in EVENTS if adapter.applies(i)]}
                      for kind, adapter in ADAPTERS.items()],
        }
