import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Code, Text } from "@mantine/core";
import {
  usePlexAuthValidationQuery,
  usePlexServersQuery,
} from "@/apis/hooks/plex";
import {
  Check,
  CollapseBox,
  Layout,
  Message,
  Section,
} from "@/pages/Settings/components";
import { plexEnabledKey } from "@/pages/Settings/keys";
import BackLink from "../Notifications/BackLink";
import AuthSection from "./AuthSection";
import AutopulseSelector from "./AutopulseSelector";
import LibrarySelector from "./LibrarySelector";
import ServerSection from "./ServerSection";

const SettingsPlexView = () => {
  const { t } = useTranslation();

  // Progressive disclosure (the same pattern ServerSection uses): library
  // settings only apply once Plex is connected, and they need a reachable
  // server on top of that.
  const { data: authData } = usePlexAuthValidationQuery();
  const isAuthenticated = Boolean(
    authData?.valid && authData?.authMethod === "oauth",
  );
  const { data: servers = [] } = usePlexServersQuery();
  const hasServer = servers.some(
    (server: Plex.Server) => server.bestConnection,
  );

  return (
    <Layout name="Plex">
      <BackLink kind="plex" />
      <Section header={t("Use Plex Media Server")}>
        <Check label={t("Enabled")} settingKey={plexEnabledKey} />
      </Section>

      <CollapseBox settingKey={plexEnabledKey}>
        <Section header={t("Connection")}>
          <AuthSection />
        </Section>

        {isAuthenticated && (
          <Section header={t("Server")}>
            <ServerSection />
          </Section>
        )}

        {isAuthenticated && hasServer && (
          <>
            <Section header={t("Movie Library")}>
              <LibrarySelector
                label={t("Library Name")}
                settingKey="settings-plex-movie_library"
                settingKeyIds="settings-plex-movie_library_ids"
                libraryType="movie"
                description={t("Select your movie library from Plex")}
              />
              <Check
                label={t(
                  "Mark movies as recently added after downloading subtitles",
                )}
                settingKey="settings-plex-set_movie_added"
              />
              <Message>
                {t(
                  "Updates the movie's added date in Plex so it appears in the Recently Added hub.",
                )}
              </Message>
              <Check
                label={t(
                  "Refresh movie metadata after downloading subtitles (recommended)",
                )}
                settingKey="settings-plex-update_movie_library"
              />
              <Message>
                {t(
                  "Refreshes the movie in Plex so the newly downloaded subtitle file is detected.",
                )}
              </Message>
            </Section>

            <Section header={t("Series Library")}>
              <LibrarySelector
                label={t("Library Name")}
                settingKey="settings-plex-series_library"
                settingKeyIds="settings-plex-series_library_ids"
                libraryType="show"
                description={t("Select your TV show library from Plex")}
              />
              <Check
                label={t(
                  "Mark episodes as recently added after downloading subtitles",
                )}
                settingKey="settings-plex-set_episode_added"
              />
              <Message>
                {t(
                  "Updates the episode's added date in Plex so it appears in the Recently Added hub.",
                )}
              </Message>
              <Check
                label={t(
                  "Refresh series metadata after downloading subtitles (recommended)",
                )}
                settingKey="settings-plex-update_series_library"
              />
              <Message>
                {t(
                  "Refreshes the episode in Plex so the newly downloaded subtitle file is detected.",
                )}
              </Message>
            </Section>
          </>
        )}

        {isAuthenticated && hasServer && (
          <Section header={t("Automation")}>
            <AutopulseSelector
              label={t("Autopulse Configuration")}
              description={
                <>
                  {t(
                    "Generate a ready-to-use Autopulse configuration tailored to your Plex server. Includes optimized settings, OAuth authentication, and automatic path rewrite detection.",
                  )}{" "}
                  <Trans
                    i18nKey="Deploy as <1>config.toml</1> to your Autopulse data directory for a new setup, or copy specific sections to extend your existing configuration."
                    components={{ 1: <Code /> }}
                  />
                  <br />
                  <br />
                  <Trans
                    i18nKey="To send it the events, add a webhook destination in <1>Notifications</1>."
                    components={{
                      1: (
                        <Text
                          component={Link}
                          to="/settings/notifications"
                          fw={500}
                          c="info"
                          td="none"
                        />
                      ),
                    }}
                  />
                </>
              }
            />
          </Section>
        )}
      </CollapseBox>
    </Layout>
  );
};

export default SettingsPlexView;
