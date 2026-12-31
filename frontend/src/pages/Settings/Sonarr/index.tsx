import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Anchor, Code } from "@mantine/core";
import { SignalRHelpUrl } from "@/constants";
import { useTranslatedOptions } from "@/i18n";
import {
  Check,
  Chips,
  CollapseBox,
  Layout,
  Message,
  MultiSelector,
  Number,
  PathMappingTable,
  Section,
  Selector,
  Text,
  URLTestButton,
} from "@/pages/Settings/components";
import { seriesEnabledKey } from "@/pages/Settings/keys";
import { seriesTypeOptions } from "@/pages/Settings/options";
import { timeoutOptions } from "./options";

const SettingsSonarrView: FunctionComponent = () => {
  const { t } = useTranslation();
  const seriesTypes = useTranslatedOptions(seriesTypeOptions);

  return (
    <Layout name="Sonarr">
      <Section name="Use Sonarr" header={t("Use Sonarr")}>
        <Check label={t("Enabled")} settingKey={seriesEnabledKey}></Check>
      </Section>
      <CollapseBox settingKey={seriesEnabledKey}>
        <Section name="Host" header={t("Host")}>
          <Text label={t("Address")} settingKey="settings-sonarr-ip"></Text>
          <Message>{t("Hostname or IPv4 Address")}</Message>
          <Number label={t("Port")} settingKey="settings-sonarr-port"></Number>
          <Text
            label={t("Base URL")}
            leftSection="/"
            settingKey="settings-sonarr-base_url"
            settingOptions={{
              onLoaded: (s) => s.sonarr.base_url?.slice(1) ?? "",
              onSubmit: (v) => "/" + v,
            }}
          ></Text>
          <Selector
            label={t("HTTP Timeout")}
            options={timeoutOptions}
            settingKey="settings-sonarr-http_timeout"
          ></Selector>
          <Text label={t("API Key")} settingKey="settings-sonarr-apikey"></Text>
          <Check label="SSL" settingKey="settings-sonarr-ssl"></Check>
          <URLTestButton category="sonarr"></URLTestButton>
          <Message>
            {t(
              "Bazarr reads from Sonarr through its API and listens to Sonarr's read-only SignalR feed for live updates. It cannot change anything through that feed.",
            )}{" "}
            <Anchor href={SignalRHelpUrl} target="_blank" rel="noreferrer">
              {t("How this connection works")}
            </Anchor>
          </Message>
        </Section>
        <Section header={t("Options")}>
          <Check
            label={t("Sync with Sonarr on live connection establishment")}
            settingKey="settings-sonarr-series_sync_on_live"
          ></Check>
          <Message>
            {t(
              "When Bazarr connects or reconnects to Sonarr, run a series and episodes synchronization to make sure that we're up-to-date.",
            )}
          </Message>
          <Chips
            label={t("Excluded Tags")}
            settingKey="settings-sonarr-excluded_tags"
            sanitizeFn={(values: string[] | null) =>
              values?.map((item) =>
                item.replace(/[^a-z0-9_-]/gi, "").toLowerCase(),
              )
            }
          ></Chips>
          <Message>
            {t(
              "Episodes from series with those tags (case sensitive) in Sonarr will be excluded from automatic download of subtitles.",
            )}
          </Message>
          <MultiSelector
            label={t("Excluded Series Types")}
            placeholder={t("Select series types")}
            settingKey="settings-sonarr-excluded_series_types"
            options={seriesTypes}
          ></MultiSelector>
          <Message>
            {t(
              "Episodes from series with those types in Sonarr will be excluded from automatic download of subtitles.",
            )}
          </Message>
          <Check
            label={t("Download Only Monitored")}
            settingKey="settings-sonarr-only_monitored"
          ></Check>
          <Message>
            {t(
              "Automatic download of subtitles will only happen for monitored episodes in Sonarr.",
            )}
          </Message>
          <Check
            label={t("Sync Only Monitored Series")}
            settingKey={"settings-sonarr-sync_only_monitored_series"}
          ></Check>
          <CollapseBox
            settingKey={"settings-sonarr-sync_only_monitored_series"}
          >
            <Message>
              {t(
                "If enabled, only series with a monitored status in Sonarr will be synced. If you make changes to a specific unmonitored Sonarr series and you want Bazarr to know about those changes, simply toggle the monitored status back on in Sonarr and Bazarr will sync any changes.",
              )}
            </Message>
            <Check
              label={t("Sync Only Monitored Episodes")}
              settingKey={"settings-sonarr-sync_only_monitored_episodes"}
            ></Check>
            <CollapseBox
              indent
              settingKey={"settings-sonarr-sync_only_monitored_episodes"}
            >
              <Message>
                {t(
                  "If enabled, only episodes with a monitored status in Sonarr will be synced. If you make changes to a specific unmonitored Sonarr episode (or season) and you want Bazarr to know about those changes, simply toggle the monitored status back on in Sonarr and Bazarr will sync any changes. This setting is especially helpful for long running TV series with many seasons and many episodes, but that are still actively producing new episodes (e.g. Saturday Night Live).",
                )}
              </Message>
            </CollapseBox>
          </CollapseBox>
          <Check
            label={t(
              "Defer searching of subtitles until scheduled task execution",
            )}
            settingKey="settings-sonarr-defer_search_signalr"
          ></Check>
          <Message>
            {t(
              "If enabled, this option will prevent Bazarr from searching subtitles as soon as episodes are imported.",
            )}
          </Message>
          <Message>
            {t("Search can be triggered using this command:")}
            <Code>
              {/* i18n-ignore: a shell command */}
              {`curl -H "Content-Type: application/json" -H "X-API-KEY: ###############################" -X POST 
                -d '{ "eventType": "Download", "episodeFiles": [ { "id": "$sonarr_episodefile_id" } ] }' 
                http://localhost:6767/api/webhooks/sonarr
              `}
            </Code>
          </Message>
          <Check
            label={t("Exclude season zero (extras)")}
            settingKey="settings-sonarr-exclude_season_zero"
          ></Check>
          <Message>
            {t(
              "Episodes from season zero (extras) from automatic download of subtitles.",
            )}
          </Message>
        </Section>
        <Section name="Path Mappings" header={t("Path Mappings")}>
          <PathMappingTable type="sonarr"></PathMappingTable>
        </Section>
      </CollapseBox>
    </Layout>
  );
};

export default SettingsSonarrView;
