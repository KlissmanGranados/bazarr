/**
 * The one editor of each part of the flow. To add controls to a part, add them
 * to its component here (for example `SearchEditor` or `AfterEditor`): the
 * editor pane and the guided setup render it through `PartEditor`.
 */
import { FunctionComponent, PropsWithChildren, ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  Badge,
  Checkbox,
  Group,
  List,
  Text as MantineText,
  Stack,
  Switch,
} from "@mantine/core";
import { faArrowRight } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useLanguages } from "@/apis/hooks";
import { SelectorOption } from "@/components";
import { msg, useTranslatedOptions } from "@/i18n";
import {
  Check,
  Message,
  Number,
  Password,
  ProviderTestButton,
  Section,
  Selector,
  Slider,
  Text,
  UnitSuffix,
} from "@/pages/Settings/components";
import { MappingsEditor } from "@/pages/Settings/Languages/Mappings";
import { useLatestProfiles } from "@/pages/Settings/Languages/useLatestLanguages";
import ProviderAdvancedSection from "@/pages/Settings/Providers/Advanced";
import { logLevelOptions } from "@/pages/Settings/Providers/list";
import MetadataProvidersSection from "@/pages/Settings/Providers/Metadata";
import {
  antigravityModelOptions,
  optionLabel,
} from "@/pages/Settings/Providers/options";
import AntiCaptchaSection from "@/pages/Settings/Providers/Protection";
import EnabledProvidersSection from "@/pages/Settings/Providers/Subtitles";
import {
  CustomPostProcessing,
  SubtitleModifications,
  TimingSync,
} from "@/pages/Settings/SubtitleProcessing";
import {
  EmbeddedSubtitleAdvancedOptions,
  EmbeddedSubtitleOptions,
  SubtitleFileOptions,
  SubtitleFormatOptions,
} from "@/pages/Settings/Subtitles/Files";
import {
  adaptiveSearchingDelayOption,
  adaptiveSearchingDeltaOption,
} from "@/pages/Settings/Subtitles/options";
import {
  PerformanceOptions,
  UpgradeOptions,
} from "@/pages/Settings/Subtitles/Search";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import {
  afterText,
  audioEngineNames,
  audioIntro,
  firstStep,
  flowGroups,
  FlowStep,
  groupOf,
  missingAudioSettings,
  normalizeDependencies,
  PartId,
  partNames,
  shapeOf,
  syncedText,
  whenText,
} from "./flow";
import PlaybackTrigger from "./PlaybackTrigger";
import { ServiceList, ServiceOption } from "./ServiceList";
import { TranslateStep } from "./TranslateStep";
import { useFlowConfig } from "./useFlowConfig";
import { useFlowSettings, useStaged } from "./useFlowSettings";
import styles from "./SubtitleFlow.module.scss";

const FlowLink: FunctionComponent<PropsWithChildren<{ to: string }>> = ({
  to,
  children,
}) => (
  <MantineText
    component={Link}
    to={to}
    fw={500}
    c="info"
    td="none"
    size="sm"
    span
  >
    {children}
  </MantineText>
);

const WantedEditor: FunctionComponent = () => {
  const { t } = useTranslation();
  const profiles = useLatestProfiles();
  const { data: languages } = useLanguages();
  const serieEnabled = useSettingValue<boolean>(
    "settings-general-serie_default_enabled",
  );
  const serieProfile = useSettingValue<number>(
    "settings-general-serie_default_profile",
  );
  const movieEnabled = useSettingValue<boolean>(
    "settings-general-movie_default_enabled",
  );
  const movieProfile = useSettingValue<number>(
    "settings-general-movie_default_profile",
  );

  const nameOf = (code: string) =>
    languages?.find((l) => l.code2.toLowerCase() === code.toLowerCase())
      ?.name ?? code;

  return (
    <>
      <Message>
        {t(
          "Language profiles say which subtitles each series and movie should have. Profiles are edited in Languages.",
        )}
      </Message>
      {profiles.length === 0 ? (
        <Message>{t("No language profiles yet.")}</Message>
      ) : (
        <List size="sm" spacing={4}>
          {profiles.map((profile) => {
            const codes = Array.from(
              new Set(profile.items.map((item) => item.language)),
            );
            const isSeries = serieEnabled && serieProfile === profile.profileId;
            const isMovie = movieEnabled && movieProfile === profile.profileId;
            return (
              <List.Item key={profile.profileId}>
                <Group gap="xs">
                  <MantineText size="sm" fw={500} span>
                    {profile.name}
                  </MantineText>
                  <MantineText size="sm" c="dimmed" span>
                    {codes.map(nameOf).join(", ")}
                  </MantineText>
                  {isSeries && (
                    <Badge size="xs">{t("Default for new series")}</Badge>
                  )}
                  {isMovie && (
                    <Badge size="xs">{t("Default for new movies")}</Badge>
                  )}
                </Group>
              </List.Item>
            );
          })}
        </List>
      )}
      <FlowLink to="/settings/languages/profiles">
        {t("Edit language profiles")}
      </FlowLink>
    </>
  );
};

const ExistingEditor: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <>
      <Check
        label={t("Count embedded subtitles")}
        settingKey="settings-general-use_embedded_subs"
      ></Check>
      <Message>
        {t(
          "Treat embedded subtitles in media files as already downloaded when determining missing ones.",
        )}
      </Message>
      <EmbeddedSubtitleOptions />
      <Section header={t("More settings")} collapsible defaultCollapsed>
        <EmbeddedSubtitleAdvancedOptions />
        <MantineText size="sm" fw={500}>
          {t("Treat as the same language")}
        </MantineText>
        <MappingsEditor />
      </Section>
    </>
  );
};

const SearchEditor: FunctionComponent = () => {
  const { t } = useTranslation();
  const delays = useTranslatedOptions(adaptiveSearchingDelayOption);
  const deltas = useTranslatedOptions(adaptiveSearchingDeltaOption);
  return (
    <>
      <EnabledProvidersSection />

      <Slider
        label={t("Minimum score for episodes")}
        suffix="%"
        settingKey="settings-general-minimum_score"
      ></Slider>
      <Slider
        label={t("Minimum score for movies")}
        suffix="%"
        settingKey="settings-general-minimum_score_movie"
      ></Slider>
      <Message>
        {t(
          "Subtitles with a score below the minimum are not downloaded automatically. Generating from audio is the exception: when it is on, it makes a subtitle if no provider reaches the minimum.",
        )}
      </Message>

      <Section header={t("More settings")} collapsible defaultCollapsed>
        <Check
          label={t("Adaptive searching")}
          settingKey="settings-general-adaptive_searching"
        ></Check>
        <Message>
          {t(
            "When enabled, Bazarr skips searching providers for subtitles which have been searched recently.",
          )}
        </Message>
        <Selector
          label={t("Start skipping searches after")}
          settingKey="settings-general-adaptive_searching_delay"
          settingOptions={{ onSaved: (v) => (v === undefined ? "3w" : v) }}
          options={delays}
        ></Selector>
        <Message>
          {t(
            "The delay from the first search to adaptive searching taking effect. During this time window Bazarr continues to search for subtitles, even if they have been searched for recently.",
          )}
        </Message>
        <Selector
          label={t("Search again after")}
          settingKey="settings-general-adaptive_searching_delta"
          settingOptions={{ onSaved: (v) => (v === undefined ? "1w" : v) }}
          options={deltas}
        ></Selector>
        <Message>
          {t(
            "The delay between searches in adaptive mode. If the media has been searched more recently than this value, Bazarr skips the search.",
          )}
        </Message>
        <PerformanceOptions />
        <AntiCaptchaSection />
        <MetadataProvidersSection />
        <ProviderAdvancedSection />
      </Section>
    </>
  );
};

const groqModelOptions: SelectorOption<string>[] = [
  {
    label: msg("whisper-large-v3-turbo (faster, cheaper)"),
    value: "whisper-large-v3-turbo",
  },
  { label: msg("whisper-large-v3 (most accurate)"), value: "whisper-large-v3" },
];

const AudioEngineList: FunctionComponent = () => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const engines = useStaged<string[]>("settings-whisperai-engines", ["local"]);
  const groqModels = useTranslatedOptions(groqModelOptions);

  const service = (
    id: string,
    detail: string,
    settings: ReactNode,
    statusName = id,
  ): ServiceOption => ({
    id,
    name: t(audioEngineNames[id]),
    detail,
    missing: missingAudioSettings(config, id),
    statusName,
    settings,
  });

  const services = [
    service(
      "antigravity",
      t("In the cloud, {{model}}", {
        model: optionLabel(antigravityModelOptions, config.antigravityModel),
      }),
      <>
        <Selector
          label={t("Antigravity model")}
          settingKey="settings-whisperai-antigravity_model"
          options={antigravityModelOptions}
        ></Selector>
        <Message>
          {t(
            "Audio is sent to Google and uses the quota of your Antigravity account. Sign in once with: docker exec -it bazarr agy login --no-browser",
          )}
        </Message>
      </>,
    ),
    service(
      "local",
      config.whisperEndpoint.trim()
        ? t("On your network, {{endpoint}}", {
            endpoint: config.whisperEndpoint.trim(),
          })
        : t("On your network"),
      <>
        <Text
          label={t("Endpoint")}
          settingKey="settings-whisperai-endpoint"
        ></Text>
        <Group>
          <ProviderTestButton category="whisperai"></ProviderTestButton>
        </Group>
        <Number
          label={t("Connect timeout")}
          settingKey="settings-whisperai-response"
          min={1}
          rightSection={<UnitSuffix unit="s" />}
        ></Number>
        <Number
          label={t("Transcription timeout")}
          settingKey="settings-whisperai-timeout"
          min={1}
          rightSection={<UnitSuffix unit="s" />}
        ></Number>
        <Message>
          {t(
            "You are responsible for making sure only one local Whisper job runs at a time, unless your hardware can handle more.",
          )}
        </Message>
      </>,
      "whisperai",
    ),
    service(
      "groq",
      t("In the cloud, {{model}}", {
        model: config.groqModel.trim() || "whisper-large-v3-turbo",
      }),
      <>
        <Password
          label={t("Groq API key")}
          settingKey="settings-whisperai-groq_api_key"
        ></Password>
        <Message>
          {t("Create one at console.groq.com. Audio is sent to Groq.")}
        </Message>
        <Selector
          label={t("Groq model")}
          settingKey="settings-whisperai-groq_model"
          options={groqModels}
        ></Selector>
      </>,
    ),
  ];

  return (
    <ServiceList
      kind="audio"
      services={services}
      order={config.audioEngines}
      onChange={engines.update}
      whenAllFail={t(
        "The flow goes on with the next step of Obtain. When none is left, the subtitle stays missing and is tried again on the next search.",
      )}
      failures={[
        t("The service does not answer or takes too long."),
        t("Its quota is used up, or it gets too many requests."),
        t("A required setting is missing or wrong."),
        t(
          "An audio without speech is not a failure: the next service is not tried.",
        ),
      ]}
    />
  );
};

const AudioEditor: FunctionComponent<{ waitFor: ReactNode }> = ({
  waitFor,
}) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const names = config.wantedLanguages.map(({ name }) => name).join(", ");
  const path = [
    t("Audio in any language"),
    t("Subtitle in that language"),
    ...(config.enabled.translate
      ? [
          t("Translate"),
          names
            ? t("Subtitle in {{name}}", { name: names })
            : t("Subtitle in your language"),
        ]
      : []),
  ];

  return (
    <>
      <MantineText size="sm">{audioIntro(config)}</MantineText>
      <Section header={t("What it writes")}>
        <Message>
          {t(
            "Always in the language that is spoken. The Translate step turns it into yours.",
          )}
        </Message>
        <ol className={styles.path}>
          {path.map((stage, index) => (
            <Group component="li" key={stage} gap="xs" wrap="nowrap">
              {index > 0 && <FontAwesomeIcon icon={faArrowRight} aria-hidden />}
              <Badge variant="light" size="lg" tt="none">
                {stage}
              </Badge>
            </Group>
          ))}
        </ol>
        <Message>
          {t(
            "The audio language is the one you set on the series or the episode. Without one, it is the one Sonarr or Radarr reports.",
          )}
        </Message>
      </Section>
      <Section header={t("Who transcribes")}>
        <Message>
          {t(
            "Every video starts with the first one. If it fails, the next one transcribes the whole audio again.",
          )}
        </Message>
        <AudioEngineList />
      </Section>
      <Section header={t("More settings")} collapsible defaultCollapsed>
        {waitFor}
        <Message>
          {t(
            "Series and movies share one audio queue: one video is transcribed at a time.",
          )}
        </Message>
        <Selector
          label={t("Log level")}
          settingKey="settings-whisperai-loglevel"
          options={logLevelOptions}
        ></Selector>
        <Check
          label={t("Send file name to Whisper")}
          settingKey="settings-whisperai-pass_video_name"
        ></Check>
        <Message>{t("Only used for Whisper's own logging.")}</Message>
      </Section>
    </>
  );
};

const SyncEditor: FunctionComponent = () => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const all =
    config.syncThreshold === null && config.syncMovieThreshold === null;

  return (
    <>
      <Message>
        {all
          ? t(
              "Every download is synced, and subtitles generated from audio are always synced, whatever the threshold. Embedded and already existing subtitles are not synced.",
            )
          : t(
              "Synced: {{synced}}, and subtitles generated from audio are always synced, whatever the threshold. Embedded and already existing subtitles are not synced.",
              { synced: syncedText(config) },
            )}
      </Message>
      <Message>
        {t(
          "Placed before Translate, it adjusts the source subtitle; placed after it, the translated file.",
        )}
      </Message>
      <TimingSync />
    </>
  );
};

const FixesEditor: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <>
      <Message>
        {t("The order of the Process group decides which subtitle is fixed.")}
      </Message>
      <SubtitleModifications />
    </>
  );
};

const AfterEditor: FunctionComponent = () => {
  const { t } = useTranslation();
  const config = useFlowConfig();

  return (
    <>
      <MantineText size="sm">{afterText(config)}</MantineText>
      <SubtitleFileOptions />
      <CustomPostProcessing />
      <Section header={t("More settings")} collapsible defaultCollapsed>
        <SubtitleFormatOptions />
      </Section>
    </>
  );
};

const WhenEditor: FunctionComponent = () => {
  const { t } = useTranslation();
  const config = useFlowConfig();

  return (
    <>
      <Stack gap={4}>
        <Check
          label={t("Run on import")}
          settingKey="settings-flow-run_on_import"
        ></Check>
        <Message>
          {t(
            "When Bazarr indexes a newly imported episode or movie, it runs the subtitle flow for the missing subtitles: it obtains one (on disk, online or from audio) and then processes it.",
          )}
        </Message>
      </Stack>
      <Stack gap={4}>
        <Check
          label={t("Extract on import")}
          settingKey="settings-flow-extract_on_import"
        ></Check>
        <Message>
          {t(
            "Saves every text subtitle embedded in a newly imported video next to it, in all languages, before the flow runs. It reads the whole video once. Image subtitles (PGS, VobSub) are left out.",
          )}
        </Message>
      </Stack>
      <MantineText size="sm">{whenText(config)}</MantineText>
      <List size="sm" spacing={4}>
        <List.Item>
          <Trans
            i18nKey="Scheduled search for missing subtitles, and upgrading, run at the intervals set in <1>Scheduler</1>."
            components={{
              1: <FlowLink to="/settings/application/scheduler" />,
            }}
          />
        </List.Item>
        <List.Item>
          {t(
            "The Search button on a series, a movie or the Wanted page runs the same flow on demand.",
          )}
        </List.Item>
      </List>
      <PlaybackTrigger />
      <UpgradeOptions />
    </>
  );
};

const WaitForOptions: FunctionComponent<{ step: FlowStep }> = ({ step }) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const { waitFor } = useFlowSettings();
  const group = groupOf(step);

  if (step === firstStep(shapeOf(config, group))) {
    return null;
  }

  return (
    <Checkbox.Group
      label={t("Do not start until these have finished")}
      description={t(
        "Only steps of the same group can be waited for. It applies to each subtitle: it waits only when that step is running or about to run for it. With none selected, the step follows the order.",
      )}
      value={config.waitFor[step]}
      onChange={(values) =>
        waitFor[step].update(normalizeDependencies(values, flowGroups[group]))
      }
    >
      <Stack gap="xs" mt="xs">
        {config.order[group]
          .filter((id) => id !== step)
          .map((id) => (
            <Checkbox key={id} value={id} label={t(partNames[id])} />
          ))}
      </Stack>
    </Checkbox.Group>
  );
};

/** The controls every flow step shares, around its own ones. */
const StepEditor: FunctionComponent<PropsWithChildren<{ step: FlowStep }>> = ({
  step,
  children,
}) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const { setEnabled } = useFlowSettings();

  return (
    <>
      <Switch
        label={t("Use this step")}
        checked={config.enabled[step]}
        onChange={(e) => setEnabled(step, e.currentTarget.checked)}
      />
      <Message>{t("When it is off, the flow skips it.")}</Message>
      {children}
    </>
  );
};

export const PartEditor: FunctionComponent<{ part: PartId }> = ({ part }) => {
  switch (part) {
    case "wanted":
      return <WantedEditor />;
    case "after":
      return <AfterEditor />;
    case "when":
      return <WhenEditor />;
    default: {
      const waitFor = <WaitForOptions step={part} />;
      return (
        <StepEditor step={part}>
          {part === "existing" && <ExistingEditor />}
          {part === "search" && <SearchEditor />}
          {part === "audio" && <AudioEditor waitFor={waitFor} />}
          {part === "sync" && <SyncEditor />}
          {part === "translate" && <TranslateStep waitFor={waitFor} />}
          {part === "fixes" && <FixesEditor />}
          {part !== "audio" && part !== "translate" && waitFor}
        </StepEditor>
      );
    }
  }
};
