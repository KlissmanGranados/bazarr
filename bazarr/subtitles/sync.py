# coding=utf-8
# fmt: off

import logging

from app.config import settings
from app.events import publish
from app.jobs_queue import jobs_queue, JobCanceled, JobFailed


def sync_subtitles(video_path,
                   srt_path,
                   srt_lang,
                   forced,
                   hi,
                   percent_score,
                   sonarr_series_id=None,
                   sonarr_episode_id=None,
                   radarr_id=None,
                   job_id=None,
                   max_offset_seconds=None,
                   gss=None,
                   no_fix_framerate=None,
                   reference=None,
                   force_sync=False,
                   callback=None,
                   quality_min_score=None,
                   quality_max_offset_seconds=None,
                   quality_max_framerate_deviation=None,
                   manual=False,
                   announce_modified=True,
                   on_failure=None,
                   reference_newer_than=None):
    if not settings.flow.sync_enabled and not force_sync:
        logging.debug('BAZARR automatic syncing is disabled in settings. Skipping sync routine.')
        _run_callback(callback, srt_path)
        return False

    if not job_id:
        jobs_queue.add_job_from_function(f"Syncing {srt_path}", is_progress=True, is_cancellable=True)
        return False

    jobs_queue.update_job_name(job_id=job_id, new_job_name=f"Syncing {srt_path}")

    try:
        return _sync_subtitles(video_path=video_path, srt_path=srt_path, manual=manual,
                               srt_lang=srt_lang, forced=forced, hi=hi,
                               percent_score=percent_score, sonarr_series_id=sonarr_series_id,
                               sonarr_episode_id=sonarr_episode_id, radarr_id=radarr_id, job_id=job_id,
                               max_offset_seconds=max_offset_seconds, gss=gss, no_fix_framerate=no_fix_framerate,
                               reference=reference, force_sync=force_sync, quality_min_score=quality_min_score,
                               quality_max_offset_seconds=quality_max_offset_seconds,
                               quality_max_framerate_deviation=quality_max_framerate_deviation,
                               announce_modified=announce_modified, on_failure=on_failure,
                               reference_newer_than=reference_newer_than)
    finally:
        # always run the callback (ex: post-processing and notifications) once the sync job is done, even if the sync
        # was skipped, failed or canceled, so it isn't lost now that sync runs in its own job
        _run_callback(callback, srt_path)


def _run_callback(callback, srt_path):
    if callback and callable(callback):
        try:
            callback()
        except Exception:
            logging.exception(f'BAZARR an exception occurs while running the post-sync callback for this '
                              f'subtitle file: {srt_path}')


def _sync_subtitles(video_path, srt_path, srt_lang, forced, hi, percent_score, sonarr_series_id, sonarr_episode_id,
                    radarr_id, job_id, max_offset_seconds, gss, no_fix_framerate, reference, force_sync,
                    quality_min_score, quality_max_offset_seconds, quality_max_framerate_deviation, manual=False,
                    announce_modified=True, on_failure=None, reference_newer_than=None):
    if forced:
        logging.debug('BAZARR cannot sync forced subtitles. Skipping sync routine.')
    else:
        logging.debug(f'BAZARR automatic syncing is enabled in settings. We\'ll try to sync this '
                      f'subtitles: {srt_path}.')
        if sync_needed(percent_score, bool(sonarr_episode_id)):
            if max_offset_seconds is None:
                max_offset_seconds = str(settings.subsync.max_offset_seconds)
            if no_fix_framerate is None:
                no_fix_framerate = settings.subsync.no_fix_framerate
            if gss is None:
                gss = settings.subsync.gss
            if quality_min_score is None:
                quality_min_score = settings.subsync.quality_min_score
            if quality_max_offset_seconds is None:
                quality_max_offset_seconds = settings.subsync.quality_max_offset_seconds
            if quality_max_framerate_deviation is None:
                quality_max_framerate_deviation = settings.subsync.quality_max_framerate_deviation

            subsync = _create_subsyncer()
            sync_kwargs = {
                'video_path': video_path,
                'srt_path': srt_path,
                'srt_lang': srt_lang,
                'forced': forced,
                'hi': hi,
                'max_offset_seconds': max_offset_seconds,
                'no_fix_framerate': no_fix_framerate,
                'gss': gss,
                'reference': reference,
                'sonarr_series_id': sonarr_series_id,
                'sonarr_episode_id': sonarr_episode_id,
                'radarr_id': radarr_id,
                'job_id': job_id,
                'force_sync': force_sync,
                'quality_min_score': quality_min_score,
                'quality_max_offset_seconds': quality_max_offset_seconds,
                'quality_max_framerate_deviation': quality_max_framerate_deviation,
                'reference_newer_than': reference_newer_than,
            }
            try:
                subsync.sync(**sync_kwargs)
            except JobCanceled:
                logging.info(f'BAZARR subtitles synchronization canceled by user: {srt_path}')
                if job_id:
                    jobs_queue.update_job_name(job_id=job_id, new_job_name=f"Sync canceled {srt_path}")
                raise
            except Exception as exc:
                logging.exception(f'BAZARR an unhandled exception occurs during the synchronization process for this '
                                  f'subtitle file: {srt_path}')
                success = False
                error = exc
                if on_failure:
                    on_failure(exc)
            else:
                # sync() swallows its own errors and leaves sync_result unset; only an accepted alignment is a success
                success = bool(subsync.sync_result and subsync.sync_result.get('sync_was_successful'))
                error = getattr(subsync, 'error', None)
                if on_failure and error:
                    on_failure(error)
            if not success:
                recorded = _record_rejection(srt_path, srt_lang, hi, getattr(subsync, 'rejections', None), error,
                                             sonarr_series_id, sonarr_episode_id, radarr_id)
            # Whether the file was rewritten is up to the engine: a debug run of ffsubsync leaves it as it was
            if announce_modified and getattr(subsync, 'rewritten', False):
                code, _, modifier = str(srt_lang).partition(':')
                publish('subtitle.modified', 'episode' if sonarr_episode_id else 'movie',
                        sonarr_episode_id or radarr_id, video_path=video_path, subtitle_path=srt_path,
                        language=code, hi=bool(hi) or modifier == 'hi', forced=bool(forced), manual=manual)
            if job_id:
                jobs_queue.update_job_progress(job_id=job_id, progress_value="max")
                jobs_queue.update_job_name(job_id=job_id,
                                           new_job_name=f"{'Synced' if success else 'Sync failed'} {srt_path}")
                job = jobs_queue.get_job(job_id)
                if not success and job and job.func == 'sync_subtitles':
                    # a flow job goes on with its other files and steps, but this one has nothing else to do
                    raise JobFailed(f'the subtitles were left as they were: {srt_path}', recorded=recorded)
            return success
        else:
            logging.debug("BAZARR subsync skipped because subtitles score isn't below the threshold")

    return False


def _record_rejection(srt_path, srt_lang, hi, rejections, error, sonarr_series_id, sonarr_episode_id, radarr_id):
    from subtitles.rejected import record_rejected_sync

    reasons = [{'code': 'error', 'detail': str(error)}] if error else rejections or [{'code': 'unknown'}]
    try:
        return record_rejected_sync(srt_path, srt_lang, hi, reasons, sonarr_series_id=sonarr_series_id,
                                    sonarr_episode_id=sonarr_episode_id, radarr_id=radarr_id)
    except Exception:
        logging.exception(f'BAZARR could not record the rejected synchronization of {srt_path}')
        return False


def sync_needed(percent_score, is_episode):
    """Whether the threshold of the media type lets a subtitle with this score be synchronized automatically."""
    if is_episode:
        use_threshold, threshold = settings.subsync.use_subsync_threshold, settings.subsync.subsync_threshold
    else:
        use_threshold, threshold = (settings.subsync.use_subsync_movie_threshold,
                                    settings.subsync.subsync_movie_threshold)
    if not use_threshold:
        return True
    return (_float_or_default(percent_score, default=0.0, warning_label="subtitles score")
            <= _float_or_default(threshold, default=100.0, warning_label="subsync threshold"))


def _float_or_default(value, default, warning_label):
    try:
        return float(value)
    except (TypeError, ValueError):
        logging.warning(f"BAZARR invalid {warning_label} value: {value}, using default {default}")
        return default


def _create_subsyncer():
    if settings.subsync.engine == 'lapse':
        from subtitles.tools.lapse import LapseSyncer

        return LapseSyncer()

    from subtitles.tools.subsyncer import SubSyncer

    return SubSyncer()
