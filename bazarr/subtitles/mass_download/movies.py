# coding=utf-8
# fmt: off


def movies_download_subtitles(no, job_id=None, fallback_allowed=False):
    """Run the subtitle flow for the movie's missing subtitles. ``job_id`` is set when run as a queued job.

    ``fallback_allowed`` is ignored (the flow's audio step decides); the movie "search missing" API still passes it.
    """
    from subtitles.tools import pipeline

    pipeline.enqueue_pipeline_for_missing('movie', [no], trigger='search')


def movie_download_specific_subtitles(radarr_id, language, hi, forced, job_id=None):
    """Run the subtitle flow for one language of the movie."""
    from subtitles.tools import pipeline

    token = f'{language}:forced' if forced == 'True' else language
    pipeline.enqueue_for_languages('movie', radarr_id, [token], trigger='manual')
