"""Every pipeline stage records its outcome so the per-media flow status can explain it."""
from unittest.mock import patch

import pytest

from subtitles.tools import pipeline, pipeline_status


@pytest.fixture(autouse=True)
def _clean_store():
    pipeline_status.clear_stage_outcomes()
    yield
    pipeline_status.clear_stage_outcomes()


def _missing_video_context(*_args, **_kwargs):
    return None, '/does/not/exist.mkv', None


@pytest.mark.parametrize('stage, call', [
    ('search', lambda: pipeline.run_pipeline_search_stage('episode', 7)),
    ('whisper', lambda: pipeline.run_pipeline_whisper_stage('episode', 7, ['es'])),
    ('translate', lambda: pipeline.run_pipeline_translate_stage('episode', 7, '/nope.en.srt', 'en', ['es'])),
])
def test_stage_result_is_recorded_for_the_media(stage, call):
    with patch.object(pipeline, '_load_media_context', _missing_video_context):
        result = call()

    last = pipeline_status._last_outcome('episode', 7)
    assert last is not None
    assert last['stage'] == stage
    assert last['status'] == result['status']


def test_a_failing_status_store_never_breaks_the_stage():
    with patch.object(pipeline, '_load_media_context', _missing_video_context), \
            patch.object(pipeline_status, 'record_stage_outcome', side_effect=RuntimeError('boom')):
        result = pipeline.run_pipeline_search_stage('episode', 7)

    assert result['status'] == 'missing_video'
