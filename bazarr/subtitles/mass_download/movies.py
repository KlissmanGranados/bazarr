# coding=utf-8
# fmt: off


def movies_download_subtitles(no, job_id=None):
    """Run the subtitle flow for the movie's missing subtitles. ``job_id`` is set when run as a queued job."""
    from subtitles.tools import pipeline

    pipeline.require_media_file('movie', no)
    pipeline.enqueue_pipeline_for_missing('movie', [no], trigger='search')


def movie_download_specific_subtitles(radarr_id, language, hi, forced, job_id=None):
    """Run the subtitle flow for one language of the movie."""
    from subtitles.tools import pipeline

    token = ':'.join([language] + [flag for flag, wanted in (('forced', forced), ('hi', hi)) if wanted == 'True'])
    pipeline.require_media_file('movie', radarr_id)
    pipeline.enqueue_for_languages('movie', radarr_id, [token], trigger='manual')
