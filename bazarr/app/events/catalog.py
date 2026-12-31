# coding=utf-8

from dataclasses import dataclass


@dataclass(frozen=True)
class EventDefinition:
    id: str
    label: str
    description: str
    about_media: bool = True

    @property
    def media_server(self) -> bool:
        """Whether media-server and scan destinations can receive it: only subtitle file changes."""
        return self.id.startswith('subtitle.')


EVENTS = {definition.id: definition for definition in (
    EventDefinition('subtitle.downloaded', 'Subtitle downloaded', 'A subtitle was downloaded from a provider.'),
    EventDefinition('subtitle.upgraded', 'Subtitle upgraded', 'A subtitle was replaced by a better one.'),
    EventDefinition('subtitle.translated', 'Subtitle translated', 'A subtitle was translated.'),
    EventDefinition('subtitle.generated', 'Subtitle generated', 'A subtitle was generated from audio.'),
    EventDefinition('subtitle.extracted', 'Subtitle extracted', 'An embedded subtitle was extracted to a file.'),
    EventDefinition('subtitle.uploaded', 'Subtitle uploaded', 'A subtitle was uploaded manually.'),
    EventDefinition('subtitle.modified', 'Subtitle modified', 'A subtitle was synchronized or modified.'),
    EventDefinition('subtitle.deleted', 'Subtitle deleted', 'A subtitle file was deleted.'),
    EventDefinition('flow.no_result', 'No subtitle found', 'The subtitle flow ended without a result.'),
    EventDefinition('step.failed', 'Step failed', 'A step of the subtitle flow failed.'),
    EventDefinition('service.unavailable', 'Service unavailable',
                    'A provider, translator or audio engine is unavailable.', about_media=False),
    EventDefinition('queue.finished', 'Queue finished', 'All queued jobs have finished.', about_media=False),
    EventDefinition('import.nothing_missing', 'Nothing missing on import',
                    'An imported item has no missing subtitles.'),
)}
