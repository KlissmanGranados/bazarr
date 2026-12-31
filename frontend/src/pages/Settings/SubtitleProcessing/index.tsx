import { FunctionComponent, PropsWithChildren } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Anchor, Button, Text as MantineText, Space } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { range } from "lodash";
import { useLapseTestMutation, useSystemStatus } from "@/apis/hooks";
import { useTranslatedOptions } from "@/i18n";
import {
  Check,
  CollapseBox,
  Message,
  MultiSelector,
  Section,
  Selector,
  Slider,
  Text,
} from "@/pages/Settings/components";
import { CommandVariables } from "@/pages/Settings/SubtitleFlow/CommandVariables";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import {
  SubzeroColorModification,
  SubzeroModification,
} from "@/pages/Settings/utilities/modifications";
import {
  colorOptions,
  forceAudioOption,
  providerOptions,
  qualityMaxFramerateDeviationOptions,
  qualityMaxOffsetSecondsOptions,
  qualityMinScoreOptions,
  syncEngineOptions,
  syncMaxOffsetSecondsOptions,
} from "./options";

const LapseTestButton: FunctionComponent = () => {
  const { t } = useTranslation();
  const testLapse = useLapseTestMutation();
  const url = useSettingValue<string>("settings-subsync-lapse_url");
  const path = useSettingValue<string>("settings-subsync-lapse_path");

  const test = async () => {
    try {
      const result = await testLapse.mutateAsync({
        url: url ?? "",
        path: path ?? "",
      });
      notifications.show({
        title: result.success
          ? t("Connection successful")
          : t("Connection failed"),
        message: result.message,
        color: result.success ? "success" : "danger",
      });
    } catch {
      notifications.show({
        title: t("Connection test failed"),
        message: t("Could not test LAPSE"),
        color: "danger",
      });
    }
  };

  return (
    <Button type="button" onClick={test} loading={testLapse.isPending}>
      {t("Test Connection")}
    </Button>
  );
};

const FFsubsyncSection: FunctionComponent<PropsWithChildren> = ({
  children,
}) => {
  const { t } = useTranslation();
  const engine = useSettingValue<string>("settings-subsync-engine");

  return (
    <Section
      header={t("Advanced FFsubsync Options")}
      hidden={engine === "lapse"}
    >
      {children}
    </Section>
  );
};

export const SubtitleModifications: FunctionComponent = () => {
  const { t } = useTranslation();
  const colors = useTranslatedOptions(colorOptions);

  return (
    <Section
      header={t("Sub-Zero subtitle content modifications")}
      collapsible
      defaultCollapsed
      summary={t("Optional subtitle content fixes")}
    >
      <Message>
        {t(
          "After downloaded, content of the subtitles will be modified based on options selected below.",
        )}
      </Message>
      <Check
        label={t("Hearing Impaired")}
        settingOptions={{ onLoaded: SubzeroModification("remove_HI") }}
        settingKey="subzero-remove_HI"
      ></Check>
      <Message>
        {t(
          "Removes tags, text and characters from subtitles that are meant for hearing impaired people.",
        )}
      </Message>
      <Check
        label={t("Remove Tags")}
        settingOptions={{ onLoaded: SubzeroModification("remove_tags") }}
        settingKey="subzero-remove_tags"
      ></Check>
      <Message>
        {t(
          "Removes all possible style tags from the subtitle, such as font, bold, color etc.",
        )}
      </Message>
      <Check
        label={t("Remove Emoji")}
        settingOptions={{ onLoaded: SubzeroModification("emoji") }}
        settingKey="subzero-emoji"
      ></Check>
      <Message>{t("Removes emoji characters from subtitles.")}</Message>
      <Check
        label={t("OCR Fixes")}
        settingOptions={{ onLoaded: SubzeroModification("OCR_fixes") }}
        settingKey="subzero-OCR_fixes"
      ></Check>
      <Message>
        {t(
          "Fix issues that happen when a subtitle gets converted from bitmap to text through OCR.",
        )}
      </Message>
      <Check
        label={t("Common Fixes")}
        settingOptions={{ onLoaded: SubzeroModification("common") }}
        settingKey="subzero-common"
      ></Check>
      <Message>
        {t("Fix common and whitespace/punctuation issues in subtitles.")}
      </Message>
      <Check
        label={t("Fix Uppercase")}
        settingOptions={{
          onLoaded: SubzeroModification("fix_uppercase"),
        }}
        settingKey="subzero-fix_uppercase"
      ></Check>
      <Message>
        {t("Tries to make subtitles that are completely uppercase readable.")}
      </Message>
      <Selector
        placeholder={t("Select a color...")}
        label={t("Color")}
        clearable
        options={colors}
        settingOptions={{ onLoaded: SubzeroColorModification }}
        settingKey="subzero-color"
      ></Selector>
      <Message>
        {t(
          "Adds color to your subtitles (for playback devices/software that don't ship their own color modes; only works for players that support color tags).",
        )}
      </Message>
      <Check
        label={t("Reverse RTL")}
        settingOptions={{ onLoaded: SubzeroModification("reverse_rtl") }}
        settingKey="subzero-reverse_rtl"
      ></Check>
      <Message>
        {t(
          "Reverses the punctuation in right-to-left subtitles for problematic playback devices.",
        )}
      </Message>
    </Section>
  );
};

export const TimingSync: FunctionComponent = () => {
  const { t } = useTranslation();
  const { data: status } = useSystemStatus();
  const references = useTranslatedOptions(forceAudioOption);
  const minScores = useTranslatedOptions(qualityMinScoreOptions);
  const maxOffsets = useTranslatedOptions(qualityMaxOffsetSecondsOptions);

  return (
    <Section
      header={t("Timing sync")}
      collapsible
      defaultCollapsed
      summary={t("Automatic subtitle timing alignment")}
    >
      <Selector
        label={t("Concurrent Syncs")}
        options={range(1, (status?.cpu_cores ?? 3) + 1).map((opt) => ({
          label: t("{{count}} syncs", { count: opt }),
          value: opt,
        }))}
        settingKey="settings-subsync-concurrent_syncs"
      />
      <Message>
        {t(
          "Maximum number of subtitles synchronizations (automatic or manual) running at the same time. Each one runs in its own process, ffsubsync uses one CPU core and LAPSE up to eight. Synchronizations also count toward the Concurrent Jobs limit in General settings.",
        )}
      </Message>
      <Selector
        label={t("Synchronization Engine")}
        options={syncEngineOptions}
        settingKey="settings-subsync-engine"
      ></Selector>
      <Message>
        {t("Engine used for automatic and manual synchronization.")}
      </Message>
      <CollapseBox
        indent
        settingKey="settings-subsync-engine"
        on={(v) => v === "lapse"}
      >
        <Text
          label={t("LAPSE URL")}
          placeholder="http://lapse:8080"
          settingKey="settings-subsync-lapse_url"
        ></Text>
        <Message>
          {t(
            "URL of the LAPSE container, for Docker. The container needs your media mounted at the same paths as in Bazarr. When set, the executable below isn't used.",
          )}
        </Message>
        <Text
          label={t("LAPSE Executable Path")}
          placeholder="lapse"
          settingKey="settings-subsync-lapse_path"
        ></Text>
        <Message>
          {t(
            "Full path to the lapse executable. Leave empty to look for it in PATH. If LAPSE can't be reached, ffsubsync is used instead.",
          )}
        </Message>
        <LapseTestButton />
        <Message>
          <Trans
            i18nKey="LAPSE checks every sync itself and only writes the ones it is sure about. <1>Installing LAPSE for Bazarr</1>"
            components={{
              1: (
                <Anchor
                  href="https://github.com/Schwponaco-org/lapse/blob/main/docs/bazarr.md"
                  target="_blank"
                  rel="noopener noreferrer"
                />
              ),
            }}
          />
        </Message>
      </CollapseBox>
      <CollapseBox settingKey="settings-flow-sync_enabled">
        <Message>
          {t(
            "This feature uses the synchronization engine selected above, which can provide better synchronization results than traditional methods, especially for subtitles that are significantly out of sync. However, it may also increase the time it takes to process subtitles. If you have a lot of subtitles that need synchronization or if you are on a low-powered device, you may want to turn the Timing sync step off and synchronize subtitles manually when needed.",
          )}
        </Message>
        <Check
          label={t("Series Score Threshold For Audio Sync")}
          settingKey="settings-subsync-use_subsync_threshold"
        ></Check>
        <CollapseBox indent settingKey="settings-subsync-use_subsync_threshold">
          <Slider settingKey="settings-subsync-subsync_threshold"></Slider>
          <Space />
          <Message>
            <Trans
              i18nKey="Only series subtitles with scores <1>below</1> this value will be automatically synchronized."
              components={{ 1: <MantineText fw={700} span /> }}
            />
          </Message>
        </CollapseBox>
        <Check
          label={t("Movies Score Threshold For Audio Sync")}
          settingKey="settings-subsync-use_subsync_movie_threshold"
        ></Check>
        <CollapseBox
          indent
          settingKey="settings-subsync-use_subsync_movie_threshold"
        >
          <Slider settingKey="settings-subsync-subsync_movie_threshold"></Slider>
          <Space />
          <Message>
            <Trans
              i18nKey="Only movie subtitles with scores <1>below</1> this value will be automatically synchronized."
              components={{ 1: <MantineText fw={700} span /> }}
            />
          </Message>
        </CollapseBox>
        <MultiSelector
          placeholder={t("Select providers...")}
          label={t("Providers to Exclude from Automatic Synchronization")}
          clearable
          options={providerOptions}
          settingKey="settings-subsync-checker-blacklisted_providers"
        ></MultiSelector>
        <Message>
          {t(
            "Subtitles downloaded from the providers listed above will not be automatically synchronized.",
          )}
        </Message>
        <Section header={t("Advanced Options")}>
          <Selector
            label={t("Synchronization Reference")}
            options={references}
            settingKey="settings-subsync-force_audio"
          ></Selector>
          <Message>
            {t(
              "Choose whether to use the audio track or the embedded subtitle as the reference for synchronization. Using the audio track can provide better results, especially when the embedded subtitles are not properly synced or have a different framerate than the video. However, it may also increase the synchronization time, as analyzing the audio track is more resource-intensive than analyzing the embedded subtitles.",
            )}
          </Message>
          <CollapseBox
            indent
            settingKey="settings-subsync-force_audio"
            on={(v) => v === true || v === "true"}
          >
            <Check
              label={t("Prefer Original Language Audio Track")}
              settingKey="settings-subsync-use_original_language"
            ></Check>
            <Message>
              {t(
                "When enabled, subsync overrides the default audio track with the one matching the show or movie's original language (from Sonarr/Radarr metadata). Falls back to the default audio track if the original language is not present in the file (e.g. dubbed-only release).",
              )}
            </Message>
          </CollapseBox>
          <CollapseBox
            indent
            settingKey="settings-subsync-force_audio"
            on={(v) => v === false || v === "false"}
          >
            <Check
              label={t("Prefer Original Language Audio Track")}
              settingKey="settings-subsync-auto_use_original_language"
            ></Check>
            <Message>
              {t(
                "When enabled, automatic synchronization aligns to the audio track matching the show or movie's original language (from Sonarr/Radarr metadata) instead of using the embedded subtitle as reference. Falls back to the default reference if the original language is not present in the file.",
              )}
            </Message>
          </CollapseBox>
        </Section>
        <FFsubsyncSection>
          <Check
            label={t("Do Not Fix Framerate Mismatch")}
            settingKey="settings-subsync-no_fix_framerate"
          ></Check>
          <Message>
            {t(
              "If specified, subsync will not attempt to correct a framerate mismatch between reference and subtitles.",
            )}
          </Message>
          <CollapseBox
            indent
            settingKey="settings-subsync-no_fix_framerate"
            on={(v) => v === false || v === "false"}
          >
            <Check
              label={t("Golden-Section Search")}
              settingKey="settings-subsync-gss"
            ></Check>
            <Message>
              {t(
                "If specified, use golden-section search to try to find the optimal framerate ratio between video and subtitles.",
              )}
            </Message>
            <Selector
              label={t("Max Framerate Deviation")}
              options={qualityMaxFramerateDeviationOptions}
              settingKey="settings-subsync-quality_max_framerate_deviation"
            ></Selector>
            <Message>
              {t(
                "Maximum framerate deviation allowed. Prevents extreme stretch factors that indicate failed synchronization.",
              )}
            </Message>
          </CollapseBox>
          <Section header={t("Quality Checks")}>
            <Selector
              label={t("Minimum Quality Score")}
              options={minScores}
              settingKey="settings-subsync-quality_min_score"
            ></Selector>
            <Message>
              {t(
                "Minimum alignment score required to accept a synchronization result. The score is not normalized, so only its sign is meaningful: the default of 0 rejects anti-correlated (clearly wrong) alignments.",
              )}
            </Message>
            <Selector
              label={t("Quality Max Offset Seconds")}
              options={maxOffsets}
              settingKey="settings-subsync-quality_max_offset_seconds"
            ></Selector>
            <Message>
              {t(
                "Alignments suggesting a larger offset than this are rejected and the original subtitles are left untouched.",
              )}
            </Message>
          </Section>
          <Selector
            label={t("Max Offset Seconds")}
            options={syncMaxOffsetSecondsOptions}
            settingKey="settings-subsync-max_offset_seconds"
            defaultValue={60}
          ></Selector>
          <Message>
            {t("The max allowed offset seconds for any subtitle segment.")}
          </Message>
          <Check
            label={t("Generate Debug File Instead of Synchronizing")}
            settingKey="settings-subsync-debug"
          ></Check>
          <Message>
            {t(
              "Do not actually synchronize the subtitles but generate a .tar.gz file to be able to open an issue for ffsubsync. This file will reside alongside the media file.",
            )}
          </Message>
        </FFsubsyncSection>
      </CollapseBox>
    </Section>
  );
};

export const CustomPostProcessing: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <Section
      header={t("Custom post-processing")}
      collapsible
      defaultCollapsed
      summary={t("Run a command after downloading")}
    >
      <Check
        settingKey="settings-general-use_postprocessing"
        label={t("Custom Post-Processing")}
      ></Check>
      <Message>
        {t(
          "Enable automatic execution of the post-processing command specified below after downloading a subtitle.",
        )}
      </Message>
      <CollapseBox indent settingKey="settings-general-use_postprocessing">
        <Check
          settingKey="settings-general-use_postprocessing_threshold"
          label={t("Series Score Threshold For Post-Processing")}
        ></Check>
        <CollapseBox
          indent
          settingKey="settings-general-use_postprocessing_threshold"
        >
          <Slider settingKey="settings-general-postprocessing_threshold"></Slider>
          <Space />
          <Message>
            <Trans
              i18nKey="Only series subtitles with scores <1>below</1> this value will be automatically post-processed."
              components={{ 1: <MantineText fw={700} span /> }}
            />
          </Message>
        </CollapseBox>
        <Check
          settingKey="settings-general-use_postprocessing_threshold_movie"
          label={t("Movies Score Threshold For Post-Processing")}
        ></Check>
        <CollapseBox
          indent
          settingKey="settings-general-use_postprocessing_threshold_movie"
        >
          <Slider settingKey="settings-general-postprocessing_threshold_movie"></Slider>
          <Space />
          <Message>
            <Trans
              i18nKey="Only movie subtitles with scores <1>below</1> this value will be automatically post-processed."
              components={{ 1: <MantineText fw={700} span /> }}
            />
          </Message>
        </CollapseBox>
        <Text
          label={t("Command")}
          settingKey="settings-general-postprocessing_cmd"
        ></Text>
        <CommandVariables />
      </CollapseBox>
    </Section>
  );
};
