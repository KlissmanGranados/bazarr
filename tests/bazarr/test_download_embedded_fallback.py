"""The classic "translate from another language" fallback is gone: only the flow's translate step translates."""
import inspect

from app import config as app_config
from subtitles import download


def test_the_search_no_longer_has_the_translation_fallback():
    source = inspect.getsource(download)

    assert "translate_fallback" not in source
    assert "translate_subtitles_file" not in source


def test_the_fallback_settings_stay_declared_for_the_startup_migration():
    names = {name for validator in app_config.validators for name in validator.names}

    assert {"translator.translate_fallback_enabled", "translator.translate_fallback_source_language"} <= names
