# coding=utf-8
"""What the destinations replaced is gone, and the flow keeps the provider cache on disk."""
from subtitles import download, upgrade

from test_flow_upgrade import media  # noqa: F401 (fixture)


def test_the_legacy_notifier_test_endpoint_is_gone(api_client, api_key):
    response = api_client.patch('/api/system/notifications', data={'url': 'json://127.0.0.1:1'},
                                headers={'X-API-KEY': api_key})

    assert response.status_code == 404


def test_the_settings_no_longer_list_the_legacy_notifier_services(api_client, api_key):
    response = api_client.get('/api/system/settings', headers={'X-API-KEY': api_key})

    assert response.status_code == 200
    assert 'notifications' not in response.get_json()


def test_a_flow_search_that_stops_at_its_first_subtitle_saves_the_provider_cache(media):  # noqa: F811
    media.fake_providers()
    media.better = True
    upgrade.upgrade_subtitles()

    media.run_jobs()

    assert media.written.exists()
    assert download.subliminal.region.backend.sync.called


def test_a_flow_search_that_finds_nothing_saves_the_provider_cache(media):  # noqa: F811
    media.fake_providers()
    upgrade.upgrade_subtitles()

    media.run_jobs()

    assert not media.written.exists()
    assert download.subliminal.region.backend.sync.called
