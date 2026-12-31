# coding=utf-8

import json
import os
from dataclasses import dataclass, field
from datetime import datetime, timezone

from languages.get_languages import alpha3_from_alpha2, language_from_alpha2

from .catalog import EVENTS


@dataclass
class Event:
    """Something that happened. Paths are the local ones, as the post-processing commands receive them."""

    name: str
    time: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    media_type: str | None = None  # 'episode', 'movie' or None
    series_id: int | None = None  # Sonarr series id
    episode_id: int | None = None  # Sonarr episode id
    radarr_id: int | None = None
    title: str | None = None
    language: str | None = None  # two-letter code, without the hi/forced suffix
    hi: bool = False
    forced: bool = False
    directory: str | None = None  # derived from video_path when not given
    video_path: str | None = None
    subtitle_path: str | None = None
    service: str | None = None  # provider, translator or audio engine
    score: float | None = None
    message: str | None = None
    manual: bool = False  # caused by a manual search pick or an upload
    extra: dict = field(default_factory=dict)
    language_name: str | None = None  # looked up from language when not given
    language_code3: str | None = None  # looked up from language when not given

    def __post_init__(self):
        if self.name not in EVENTS:
            raise ValueError(f'Unknown event: {self.name}')
        if self.directory is None and self.video_path:
            self.directory = os.path.dirname(self.video_path)

    def payload(self) -> dict:
        """JSON-serializable representation with a stable set of keys."""
        return {
            'event': self.name,
            'time': self.time.isoformat(),
            'media_type': self.media_type,
            'title': self.title,
            'message': self.message or self._default_message(),
            'series_id': self.series_id,
            'episode_id': self.episode_id,
            'radarr_id': self.radarr_id,
            'language': self.language,
            'hi': self.hi,
            'forced': self.forced,
            'directory': self.directory,
            'video_path': self.video_path,
            'subtitle_path': self.subtitle_path,
            'service': self.service,
            'score': self.score,
            'manual': self.manual,
            'extra': json.loads(json.dumps(self.extra, default=str)),
        }

    def variables(self) -> dict[str, str]:
        """Template variables, named like the post-processing command placeholders."""
        # the download commands get the language, name and codes, without the hi or forced modifier
        plain = self.name in ('subtitle.downloaded', 'subtitle.upgraded')
        modifier = '' if plain else ' HI' if self.hi else ' forced' if self.forced else ''
        suffix = '' if plain else ':hi' if self.hi else ':forced' if self.forced else ''
        name = self._language_name()
        code3 = self.language_code3 or (alpha3_from_alpha2(self.language) if self.language else None)
        code2 = f'{self.language}{suffix}' if self.language else None
        code3 = f'{code3}{suffix}' if code3 else None

        values = {
            'event': self.name,
            'media_type': self.media_type,
            'title': self.title,
            'message': self.message or self._default_message(),
            'directory': self.directory,
            'episode': self.video_path,
            'episode_name': os.path.splitext(os.path.basename(self.video_path))[0] if self.video_path else None,
            'subtitles': self.subtitle_path,
            'subtitles_language': f'{name}{modifier}' if name else None,
            'subtitles_language_code2': code2,
            'subtitles_language_code3': code3,
            'subtitles_language_code2_dot': code2.replace(':', '.') if code2 else None,
            'subtitles_language_code3_dot': code3.replace(':', '.') if code3 else None,
            'score': self.score,
            'provider': self.service,
            'series_id': self.series_id,
            'episode_id': self.radarr_id if self.media_type == 'movie' else self.episode_id,
            **{key: self.extra.get(key) for key in (
                'episode_language', 'episode_language_code2', 'episode_language_code3', 'subtitle_id', 'uploader',
                'release_info')},
        }
        return {key: '' if value is None else str(value) for key, value in values.items()}

    def _language_name(self) -> str | None:
        if self.language_name or not self.language:
            return self.language_name
        return language_from_alpha2(self.language)

    def _default_message(self) -> str:
        definition = EVENTS[self.name]
        language = self._language_name() or self.language or ''
        language += ' HI' if self.hi else ' forced' if self.forced else ''
        subtitles = f'{language} subtitles'.strip()
        source = f' from {self.service}' if self.service else ''
        score = f' with a score of {self.score}%' if self.score is not None else ''

        text = {
            'subtitle.downloaded': f'{subtitles} downloaded{source}{score}.',
            'subtitle.upgraded': f'{subtitles} upgraded{source}{score}.',
            'subtitle.translated': f'{subtitles} translated{f" by {self.service}" if self.service else ""}.',
            'subtitle.generated': f'{subtitles} generated from audio{f" by {self.service}" if self.service else ""}.',
            'subtitle.extracted': f'{subtitles} extracted.',
            'subtitle.uploaded': f'{subtitles} uploaded.',
            'subtitle.modified': f'{subtitles} modified.',
            'subtitle.deleted': f'{subtitles} deleted.',
            'flow.no_result': f'no {subtitles} found.',
            'step.failed': f'a subtitle flow step failed{f" ({self.service})" if self.service else ""}.',
            'service.unavailable': f'{self.service or "A service"} is unavailable.',
            'queue.finished': definition.description,
            'import.nothing_missing': 'no missing subtitles on import.',
        }[self.name]

        if definition.about_media and self.title:
            return f'{self.title}: {text}'
        return text[:1].upper() + text[1:]
