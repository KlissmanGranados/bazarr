# coding=utf-8

import logging
import os


from subliminal_patch.core import get_subtitle_path
from subzero.language import Language

from .core.post_translation import extract_audio_language_info, run_post_translation_hook
from .core.translator_utils import (
    convert_language_codes,
    format_translation_job_name,
    get_translation_extension,
    validate_translation_params,
)
from .services.translator_factory import TranslatorFactory
from languages.get_languages import alpha3_from_alpha2
from app.config import settings
from app.jobs_queue import jobs_queue, JobCanceled
from app.events import publish, services
from utilities.helper import get_target_folder


def extract_and_translate_embedded(subtitles_id, media_type, video_path, from_lang, to_lang, forced, hi,
                                   sonarr_series_id, sonarr_episode_id, radarr_id, metadata,
                                   original_format=False, job_id=None):
    # Extract an embedded subtitles track then translate the resulting external file, both inside a single job.
    # add_job_from_function must remain the first statement: it binds the caller's locals to this signature, so
    # no other local variable can exist yet.
    if not job_id:
        jobs_queue.add_job_from_function(
            format_translation_job_name(
                media_type=media_type,
                from_lang=from_lang,
                to_lang=to_lang,
                provider=resolve_translator_chain()[0],
                metadata=metadata,
                sonarr_series_id=sonarr_series_id,
                sonarr_episode_id=sonarr_episode_id,
                radarr_id=radarr_id,
                video_path=video_path,
            ),
            is_progress=True,
            is_cancellable=True,
        )
        return

    from subtitles.embedded import extract_embedded_subtitle
    subtitles_path = extract_embedded_subtitle(subtitles_id=subtitles_id, media_type=media_type, job_id=job_id)
    if not subtitles_path:
        logging.error(f'BAZARR was unable to extract embedded subtitles track id {subtitles_id}, '
                      f'aborting translation')
        return

    translate_subtitles_file(video_path=video_path, source_srt_file=subtitles_path, from_lang=from_lang,
                             to_lang=to_lang, forced=forced, hi=hi, media_type=media_type,
                             sonarr_series_id=sonarr_series_id, sonarr_episode_id=sonarr_episode_id,
                             radarr_id=radarr_id, metadata=metadata, original_format=original_format,
                             job_id=job_id)


def resolve_translator_chain(primary=None, fallbacks=None):
    """Build deduplicated ordered translator list starting with primary then configured fallbacks."""
    primary_raw = settings.translator.translator_type if primary is None else primary
    normalized_primary = TranslatorFactory.normalize_translator_type(primary_raw) or 'google_translate'

    if fallbacks is None:
        try:
            fallback_entries = settings.translator.get('fallback_translators', []) or []
        except AttributeError:
            fallback_entries = getattr(settings.translator, 'fallback_translators', []) or []
    else:
        fallback_entries = fallbacks

    chain = [normalized_primary]
    if isinstance(fallback_entries, str):
        fallback_entries = [item for item in fallback_entries.split(',') if item.strip()]

    for entry in fallback_entries:
        normalized = TranslatorFactory.normalize_translator_type(entry)
        if normalized and normalized not in chain:
            chain.append(normalized)
    return chain


TRANSLATED_SUBTITLE_MARKER = 'Translated'
WHISPER_SUBTITLE_MARKER = 'Whisper'


def _resolve_marked_subtitle_file(video_path, lang_obj, dest_extension, forced, hi, marker):
    video_root, video_ext = os.path.splitext(video_path)
    # Insert `.<marker>` immediately before the language code while preserving a dummy
    # extension when video_path has none so get_subtitle_path does not strip `.<marker>`.
    marked_video_path = f'{video_root}.{marker}{video_ext or ".mkv"}'
    dest_srt_file_if_alongside_video = get_subtitle_path(
        marked_video_path,
        language=lang_obj if isinstance(lang_obj, Language) else lang_obj.subzero_language(),
        extension=dest_extension,
        forced_tag=forced,
        hi_tag=hi,
        m49_language_tag=settings.general.use_m49_language_tag,
    )
    dest_dir_for_srt = get_target_folder(video_path)
    if dest_dir_for_srt:
        return os.path.join(dest_dir_for_srt, os.path.basename(dest_srt_file_if_alongside_video))
    return dest_srt_file_if_alongside_video


def _resolve_dest_srt_file(video_path, lang_obj, dest_extension, forced, hi):
    return _resolve_marked_subtitle_file(
        video_path, lang_obj, dest_extension, forced, hi, marker=TRANSLATED_SUBTITLE_MARKER
    )


def resolve_whisper_subtitle_path(video_path, lang_obj, dest_extension='.srt', forced=False, hi=False):
    return _resolve_marked_subtitle_file(
        video_path, lang_obj, dest_extension, forced, hi, marker=WHISPER_SUBTITLE_MARKER
    )


def _cleanup_partial_output(dest_path, existed_before):
    if existed_before or not dest_path or not os.path.exists(dest_path):
        return
    try:
        os.remove(dest_path)
    except OSError as cleanup_err:
        logging.debug(f'Unable to remove partial translation output {dest_path}: {cleanup_err}')


def _file_state(path):
    try:
        stat = os.stat(path)
    except (OSError, TypeError):
        return None
    return stat.st_mtime_ns, stat.st_size


def translate_subtitles_file(video_path, source_srt_file, from_lang, to_lang, forced, hi,
                             media_type, sonarr_series_id, sonarr_episode_id, radarr_id, metadata,
                             original_format=False, job_id=None, hold=None):
    """``hold`` is given by the subtitle flow, which may still process the translated file: it is offered the
    post-translation command and the event, and when it takes them they are not run here.
    """
    # add_job_from_function binds caller locals directly to this signature, so no local variables may exist first.
    if not job_id:
        jobs_queue.add_job_from_function(
            format_translation_job_name(
                media_type=media_type,
                from_lang=from_lang,
                to_lang=to_lang,
                provider=resolve_translator_chain()[0],
                metadata=metadata,
                sonarr_series_id=sonarr_series_id,
                sonarr_episode_id=sonarr_episode_id,
                radarr_id=radarr_id,
                video_path=video_path,
            ),
            is_progress=True,
            is_cancellable=True,
        )
        return

    used_translator = None
    last_attempted_translator = None
    try:
        logging.debug(f'Translation request: video={video_path}, source={source_srt_file}, from={from_lang}, to={to_lang}')

        validate_translation_params(video_path, source_srt_file, from_lang, to_lang)
        lang_obj, orig_to_lang = convert_language_codes(to_lang, forced, hi)

        logging.debug(f'BAZARR is translating in {lang_obj} this subtitles {source_srt_file}')

        chain = resolve_translator_chain()
        target_alpha3 = alpha3_from_alpha2(to_lang)
        errors = []
        result = None
        dest_srt_file = None

        for idx, candidate in enumerate(chain):
            last_attempted_translator = candidate
            jobs_queue.update_job_name(
                job_id=job_id,
                new_job_name=format_translation_job_name(
                    media_type=media_type,
                    from_lang=from_lang,
                    to_lang=to_lang,
                    provider=candidate,
                    metadata=metadata,
                    sonarr_series_id=sonarr_series_id,
                    sonarr_episode_id=sonarr_episode_id,
                    radarr_id=radarr_id,
                    video_path=video_path,
                ),
            )
            # Recompute extension and output path per provider so formats like Gemini (.srt only) work cleanly.
            dest_extension = get_translation_extension(source_srt_file, original_format, candidate)
            candidate_dest = _resolve_dest_srt_file(video_path, lang_obj, dest_extension, forced, hi)
            existed_before = os.path.exists(candidate_dest)
            state_before = _file_state(candidate_dest)
            logging.debug(f'Trying translator {candidate} -> {candidate_dest} '
                          f'(original_format={original_format}, ext={dest_extension})')

            try:
                translator = TranslatorFactory.create_translator(
                    candidate,
                    source_srt_file=source_srt_file,
                    dest_srt_file=candidate_dest,
                    lang_obj=lang_obj,
                    from_lang=from_lang,
                    to_lang=target_alpha3,
                    media_type=media_type,
                    video_path=video_path,
                    orig_to_lang=orig_to_lang,
                    forced=forced,
                    hi=hi,
                    sonarr_series_id=sonarr_series_id,
                    sonarr_episode_id=sonarr_episode_id,
                    radarr_id=radarr_id
                )
                logging.debug(f'Created translator instance: {translator.__class__.__name__}')
                attempt_result = translator.translate(job_id=job_id)
                if attempt_result is False:
                    raise RuntimeError(f'{translator.__class__.__name__} returned a failed translation result')
                services.mark_available('translator', candidate)
                used_translator = candidate
                dest_srt_file = attempt_result if isinstance(attempt_result, str) and attempt_result else candidate_dest
                result = attempt_result
                # A translator may answer without writing anything, for a source with no lines
                written = _file_state(dest_srt_file) not in (None, state_before)
                if idx > 0:
                    logging.info(f"Translation succeeded with fallback provider '{candidate}' for {source_srt_file} "
                                 f"(primary was '{chain[0]}')")
                break
            except JobCanceled:
                _cleanup_partial_output(candidate_dest, existed_before)
                raise
            except Exception as attempt_err:
                _cleanup_partial_output(candidate_dest, existed_before)
                errors.append(f'{candidate}: {attempt_err}')
                if services.is_unreachable(attempt_err):
                    services.mark_unavailable('translator', candidate, attempt_err)
                if idx + 1 < len(chain):
                    logging.warning(f"Translation provider '{candidate}' failed for {source_srt_file} ({attempt_err}); "
                                    f"falling back to '{chain[idx + 1]}'")
        else:
            raise RuntimeError(f"All translation providers failed for {source_srt_file}: {'; '.join(errors)}")

        logging.debug(f'BAZARR saved translated subtitles to {dest_srt_file}')
        hook = dict(
            video_path=video_path,
            dest_srt_file=dest_srt_file,
            from_lang=from_lang,
            orig_to_lang=orig_to_lang,
            forced=forced,
            hi=hi,
            translator_type=used_translator,
            media_type=media_type,
            sonarr_series_id=sonarr_series_id,
            sonarr_episode_id=sonarr_episode_id,
            radarr_id=radarr_id,
        )
        event = None
        if written:
            # The values the post-translation command gets
            audio_language, audio_code2, audio_code3 = extract_audio_language_info(metadata)
            event = dict(video_path=video_path, subtitle_path=dest_srt_file, language=orig_to_lang, hi=bool(hi),
                         forced=bool(forced), service=used_translator,
                         score=getattr(settings.translator, 'default_score', 50),
                         extra={'episode_language': audio_language, 'episode_language_code2': audio_code2,
                                'episode_language_code3': audio_code3})
        if not (hold and hold(dest_srt_file, written, hook, event)):
            run_post_translation_hook(metadata=metadata, **hook)
            if event:
                publish('subtitle.translated', media_type, sonarr_episode_id if media_type != 'movie' else radarr_id,
                        **event)
        if metadata is not None:
            from api.subtitles.subtitles import postprocess_subtitles
            # Manual API translations include metadata for library refresh; automated fallback
            # re-indexes the translated sidecar in the download workflow instead.
            postprocess_subtitles(dest_srt_file, media_type, metadata,
                                  sonarr_episode_id if media_type == 'episode' else radarr_id)
        return result

    except JobCanceled:
        logging.info(f'Translation canceled by user: {source_srt_file}')
        raise

    except Exception as e:
        e.service = last_attempted_translator
        logging.error(f'Translation failed: {str(e)}', exc_info=True)
        raise

    finally:
        final_provider = used_translator or last_attempted_translator or settings.translator.translator_type or 'google_translate'
        jobs_queue.update_job_name(
            job_id=job_id,
            new_job_name=format_translation_job_name(
                media_type=media_type,
                from_lang=from_lang,
                to_lang=to_lang,
                provider=final_provider,
                metadata=metadata,
                sonarr_series_id=sonarr_series_id,
                sonarr_episode_id=sonarr_episode_id,
                radarr_id=radarr_id,
                video_path=video_path,
            ),
        )
