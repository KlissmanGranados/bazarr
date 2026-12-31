import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Box, Text as MantineText } from "@mantine/core";
import { SelectorOption } from "@/components";
import { useTranslatedOptions } from "@/i18n";
import {
  Check,
  CollapseBox,
  File,
  Layout,
  Message,
  Number,
  Section,
  Selector,
} from "@/pages/Settings/components";
import {
  backupOptions,
  dayOptions,
  diskUpdateOptions,
  moviesSyncOptions,
  seriesSyncOptions,
  upgradeOptions,
} from "./options";

const SettingsSchedulerView: FunctionComponent = () => {
  const { t } = useTranslation();

  const seriesSync = useTranslatedOptions(seriesSyncOptions);
  const moviesSync = useTranslatedOptions(moviesSyncOptions);
  const diskUpdate = useTranslatedOptions(diskUpdateOptions);
  const days = useTranslatedOptions(dayOptions);
  const upgrade = useTranslatedOptions(upgradeOptions);
  const backup = useTranslatedOptions(backupOptions);

  const timeOptions = useMemo(() => {
    return Array(24)
      .fill(null)
      .map<SelectorOption<number>>((_, idx) => ({
        label: `${idx}:00`,
        value: idx,
      }));
  }, []);

  return (
    <Layout name={t("Scheduler")}>
      <Section header={t("Sonarr/Radarr Sync")}>
        <Selector
          label={t("Sync with Sonarr")}
          options={seriesSync}
          settingKey="settings-sonarr-series_sync"
        ></Selector>
        <Selector
          label={t("Sync with Radarr")}
          options={moviesSync}
          settingKey="settings-radarr-movies_sync"
        ></Selector>
      </Section>
      <Section header={t("Disk Indexing")}>
        <Selector
          label={t("Update All Episode Subtitles from Disk")}
          settingKey="settings-sonarr-full_update"
          options={diskUpdate}
        ></Selector>

        <CollapseBox
          settingKey="settings-sonarr-full_update"
          on={(k) => k === "Weekly"}
        >
          <Selector
            label={t("Day of Week")}
            settingKey="settings-sonarr-full_update_day"
            options={days}
          ></Selector>
        </CollapseBox>
        <CollapseBox
          settingKey="settings-sonarr-full_update"
          on={(k) => k === "Daily" || k === "Weekly"}
        >
          <Selector
            label={t("Time of Day")}
            settingKey="settings-sonarr-full_update_hour"
            options={timeOptions}
          ></Selector>
        </CollapseBox>

        <Check
          label={t("Use cached embedded subtitles parser results")}
          settingKey="settings-sonarr-use_ffprobe_cache"
        ></Check>
        <Message>
          {t(
            "If disabled, Bazarr will use the embedded subtitles parser to index episodes file properties on each run. This will result in higher disk I/O.",
          )}
        </Message>

        <Selector
          label={t("Update All Movie Subtitles from Disk")}
          settingKey="settings-radarr-full_update"
          options={diskUpdate}
        ></Selector>

        <CollapseBox
          settingKey="settings-radarr-full_update"
          on={(k) => k === "Weekly"}
        >
          <Selector
            label={t("Day of Week")}
            settingKey="settings-radarr-full_update_day"
            options={days}
          ></Selector>
        </CollapseBox>
        <CollapseBox
          settingKey="settings-radarr-full_update"
          on={(k) => k === "Daily" || k === "Weekly"}
        >
          <Selector
            label={t("Time of Day")}
            settingKey="settings-radarr-full_update_hour"
            options={timeOptions}
          ></Selector>
        </CollapseBox>

        <Check
          label={t("Use cached embedded subtitles parser results")}
          settingKey="settings-radarr-use_ffprobe_cache"
        ></Check>
        <Message>
          {t(
            "If disabled, Bazarr will use embedded subtitles parser to index movies file properties on each run. This will result in higher disk I/O.",
          )}
        </Message>
      </Section>
      <Section header={t("Search and Upgrade Subtitles")}>
        <Selector
          label={t("Search for missing series subtitles")}
          settingKey="settings-general-wanted_search_frequency"
          options={upgrade}
        ></Selector>

        <Selector
          label={t("Search for missing movies subtitles")}
          options={upgrade}
          settingKey="settings-general-wanted_search_frequency_movie"
        ></Selector>

        <Selector
          label={t("Upgrade previously downloaded subtitles")}
          options={upgrade}
          settingKey="settings-general-upgrade_frequency"
        ></Selector>
      </Section>
      <Section header={t("Backups")}>
        <File
          label={t("Folder")}
          settingKey="settings-backup-folder"
          type="bazarr"
        ></File>
        <Message>{t("Absolute path to the backup directory")}</Message>
        <Number
          label={t("Retention")}
          settingKey="settings-backup-retention"
          rightSection={
            <Box w="4rem" style={{ justifyContent: "flex-end" }}>
              <MantineText size="xs" px="sm" c="dimmed">
                {t("Days")}
              </MantineText>
            </Box>
          }
        ></Number>
        <Selector
          label={t("Back up database and configuration file")}
          settingKey="settings-backup-frequency"
          options={backup}
        ></Selector>

        <CollapseBox
          settingKey="settings-backup-frequency"
          on={(k) => k === "Weekly"}
        >
          <Selector
            label={t("Day of Week")}
            settingKey="settings-backup-day"
            options={days}
          ></Selector>
        </CollapseBox>
        <CollapseBox
          settingKey="settings-backup-frequency"
          on={(k) => k === "Daily" || k === "Weekly"}
        >
          <Selector
            label={t("Time of Day")}
            settingKey="settings-backup-hour"
            options={timeOptions}
          ></Selector>
        </CollapseBox>
      </Section>
    </Layout>
  );
};

export default SettingsSchedulerView;
