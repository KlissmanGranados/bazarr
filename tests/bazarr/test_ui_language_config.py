# coding=utf-8

import pytest

from app.config import validators


def _validator(name):
    return next(validator for validator in validators if name in validator.names)


def test_ui_language_follows_the_browser_by_default():
    assert _validator('general.ui_language').default == 'auto'


@pytest.mark.parametrize('language', ['auto', 'en', 'es'])
def test_ui_language_accepts_the_available_languages(language):
    assert language in _validator('general.ui_language').operations['is_in']


def test_ui_language_rejects_an_unknown_language():
    assert 'xx' not in _validator('general.ui_language').operations['is_in']
