/**
 * The one editor of each part of the flow. To add controls to a part, add them
 * to its component here (for example `SearchEditor` or `AfterEditor`): the
 * editor pane and the guided setup render it through `PartEditor`.
 */
import { FunctionComponent, PropsWithChildren } from "react";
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
import { useLanguages } from "@/apis/hooks";
import { SelectorOption } from "@/components";
import {
  Check,
  CollapseBox,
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
import { antigravityModelOptions } from "@/pages/Settings/Providers/options";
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
  firstStep,
  flowGroups,
  FlowStep,
  groupOf,
  normalizeDependencies,
  PartId,
  partNames,
  shapeOf,
  syncedText,
  whenText,
} from "./flow";
import PlaybackTrigger from "./PlaybackTrigger";
import { TranslateStep } from "./TranslateStep";
import { useFlowConfig } from "./useFlowConfig";
import { useFlowSettings } from "./useFlowSettings";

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
        Language profiles say which subtitles each series and movie should have.
        Profiles are edited in Languages.
      </Message>
      {profiles.length === 0 ? (
        <Message>No language profiles yet.</Message>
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
                  {isSeries && <Badge size="xs">Default for new series</Badge>}
                  {isMovie && <Badge size="xs">Default for new movies</Badge>}
                </Group>
              </List.Item>
            );
          })}
        </List>
      )}
      <FlowLink to="/settings/languages/profiles">
        Edit language profiles
      </FlowLink>
    </>
  );
};

const ExistingEditor: FunctionComponent = () => (
  <>
    <Check
      label="Count embedded subtitles"
      settingKey="settings-general-use_embedded_subs"
    ></Check>
    <Message>
      Treat embedded subtitles in media files as already downloaded when
      determining missing ones.
    </Message>
    <EmbeddedSubtitleOptions />
    <Section header="More settings" collapsible defaultCollapsed>
      <EmbeddedSubtitleAdvancedOptions />
      <MantineText size="sm" fw={500}>
        Treat as the same language
      </MantineText>
      <MappingsEditor />
    </Section>
  </>
);

const SearchEditor: FunctionComponent = () => {
  return (
    <>
      <EnabledProvidersSection />

      <Slider
        label="Minimum score for episodes"
        suffix="%"
        settingKey="settings-general-minimum_score"
      ></Slider>
      <Slider
        label="Minimum score for movies"
        suffix="%"
        settingKey="settings-general-minimum_score_movie"
      ></Slider>
      <Message>
        Subtitles with a score below the minimum are not downloaded
        automatically. Generating from audio is the exception: when it is on, it
        makes a subtitle if no provider reaches the minimum.
      </Message>

      <Section header="More settings" collapsible defaultCollapsed>
        <Check
          label="Adaptive searching"
          settingKey="settings-general-adaptive_searching"
        ></Check>
        <Message>
          When enabled, Bazarr skips searching providers for subtitles which
          have been searched recently.
        </Message>
        <Selector
          label="Start skipping searches after"
          settingKey="settings-general-adaptive_searching_delay"
          settingOptions={{ onSaved: (v) => (v === undefined ? "3w" : v) }}
          options={adaptiveSearchingDelayOption}
        ></Selector>
        <Message>
          The delay from the first search to adaptive searching taking effect.
          During this time window Bazarr continues to search for subtitles, even
          if they have been searched for recently.
        </Message>
        <Selector
          label="Search again after"
          settingKey="settings-general-adaptive_searching_delta"
          settingOptions={{ onSaved: (v) => (v === undefined ? "1w" : v) }}
          options={adaptiveSearchingDeltaOption}
        ></Selector>
        <Message>
          The delay between searches in adaptive mode. If the media has been
          searched more recently than this value, Bazarr skips the search.
        </Message>
        <PerformanceOptions />
        <AntiCaptchaSection />
        <MetadataProvidersSection />
        <ProviderAdvancedSection />
      </Section>
    </>
  );
};

const whisperEngineOptions: SelectorOption<string>[] = [
  { label: "Local Whisper", value: "local" },
  { label: "Groq (cloud)", value: "groq" },
  { label: "Antigravity (cloud)", value: "antigravity" },
];

const groqModelOptions: SelectorOption<string>[] = [
  {
    label: "whisper-large-v3-turbo (faster, cheaper)",
    value: "whisper-large-v3-turbo",
  },
  { label: "whisper-large-v3 (most accurate)", value: "whisper-large-v3" },
];

const AudioEditor: FunctionComponent = () => (
  <>
    <Message>
      Series and movies share one audio queue. The engine writes what is spoken,
      in the audio&apos;s language; the translators then translate it.
    </Message>
    <Message>Whisper is not a search provider.</Message>
    <Selector
      label="Engine"
      settingKey="settings-whisperai-engine"
      options={whisperEngineOptions}
    ></Selector>
    <Message>
      With Groq or Antigravity, a failed or rate-limited request falls back to
      the local Whisper endpoint when one is set.
    </Message>
    <CollapseBox
      settingKey="settings-whisperai-engine"
      on={(value) => value === "groq"}
    >
      <Password
        label="Groq API key"
        settingKey="settings-whisperai-groq_api_key"
      ></Password>
      <Message>Create one at console.groq.com. Audio is sent to Groq.</Message>
      <Selector
        label="Groq model"
        settingKey="settings-whisperai-groq_model"
        options={groqModelOptions}
      ></Selector>
    </CollapseBox>
    <CollapseBox
      settingKey="settings-whisperai-engine"
      on={(value) => value === "antigravity"}
    >
      <Selector
        label="Antigravity model"
        settingKey="settings-whisperai-antigravity_model"
        options={antigravityModelOptions}
      ></Selector>
      <Message>
        Audio is sent to Google and uses the quota of your Antigravity account.
        Sign in once with: docker exec -it bazarr agy login --no-browser
      </Message>
    </CollapseBox>
    <Text label="Endpoint" settingKey="settings-whisperai-endpoint"></Text>
    <Group>
      <ProviderTestButton category="whisperai"></ProviderTestButton>
    </Group>
    <Number
      label="Connect timeout"
      settingKey="settings-whisperai-response"
      min={1}
      rightSection={<UnitSuffix unit="s" />}
    ></Number>
    <Number
      label="Transcription timeout"
      settingKey="settings-whisperai-timeout"
      min={1}
      rightSection={<UnitSuffix unit="s" />}
    ></Number>
    <Message>
      You are responsible for making sure only one local Whisper job runs at a
      time, unless your hardware can handle more.
    </Message>
    <Section header="Advanced" collapsible defaultCollapsed>
      <Selector
        label="Log level"
        settingKey="settings-whisperai-loglevel"
        options={logLevelOptions}
      ></Selector>
      <Check
        label="Send file name to Whisper"
        settingKey="settings-whisperai-pass_video_name"
      ></Check>
      <Message>Only used for Whisper&apos;s own logging.</Message>
    </Section>
  </>
);

const SyncEditor: FunctionComponent = () => {
  const config = useFlowConfig();
  const all =
    config.syncThreshold === null && config.syncMovieThreshold === null;
  const synced = all
    ? "Every download is synced"
    : `Synced: ${syncedText(config)}`;

  return (
    <>
      <Message>
        {`${synced}, and subtitles generated from audio are always synced, whatever the threshold. Embedded and already existing subtitles are not synced.`}
      </Message>
      <Message>
        Placed before Translate, it adjusts the source subtitle; placed after
        it, the translated file.
      </Message>
      <TimingSync />
    </>
  );
};

const FixesEditor: FunctionComponent = () => (
  <>
    <Message>
      The order of the Process group decides which subtitle is fixed.
    </Message>
    <SubtitleModifications />
  </>
);

const AfterEditor: FunctionComponent = () => {
  const config = useFlowConfig();

  return (
    <>
      <MantineText size="sm">{afterText(config)}</MantineText>
      <SubtitleFileOptions />
      <CustomPostProcessing />
      <Section header="More settings" collapsible defaultCollapsed>
        <SubtitleFormatOptions />
      </Section>
    </>
  );
};

const WhenEditor: FunctionComponent = () => {
  const config = useFlowConfig();

  return (
    <>
      <Stack gap={4}>
        <Check
          label="Run on import"
          settingKey="settings-flow-run_on_import"
        ></Check>
        <Message>
          When Bazarr indexes a newly imported episode or movie, it runs the
          subtitle flow for the missing subtitles: it obtains one (on disk,
          online or from audio) and then processes it.
        </Message>
      </Stack>
      <MantineText size="sm">{whenText(config)}</MantineText>
      <List size="sm" spacing={4}>
        <List.Item>
          Scheduled search for missing subtitles, and upgrading, run at the
          intervals set in{" "}
          <FlowLink to="/settings/application/scheduler">Scheduler</FlowLink>.
        </List.Item>
        <List.Item>
          The Search button on a series, a movie or the Wanted page runs the
          same flow on demand.
        </List.Item>
      </List>
      <PlaybackTrigger />
      <UpgradeOptions />
    </>
  );
};

const WaitForOptions: FunctionComponent<{ step: FlowStep }> = ({ step }) => {
  const config = useFlowConfig();
  const { waitFor } = useFlowSettings();
  const group = groupOf(step);

  if (step === firstStep(shapeOf(config, group))) {
    return null;
  }

  return (
    <Checkbox.Group
      label="Do not start until these have finished"
      description="Only steps of the same group can be waited for. It applies to each subtitle: it waits only when that step is running or about to run for it. With none selected, the step follows the order."
      value={config.waitFor[step]}
      onChange={(values) =>
        waitFor[step].update(normalizeDependencies(values, flowGroups[group]))
      }
    >
      <Stack gap="xs" mt="xs">
        {config.order[group]
          .filter((id) => id !== step)
          .map((id) => (
            <Checkbox key={id} value={id} label={partNames[id]} />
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
  const config = useFlowConfig();
  const { setEnabled } = useFlowSettings();

  return (
    <>
      <Switch
        label="Use this step"
        checked={config.enabled[step]}
        onChange={(e) => setEnabled(step, e.currentTarget.checked)}
      />
      <Message>When it is off, the flow skips it.</Message>
      {children}
      <WaitForOptions step={step} />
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
    default:
      return (
        <StepEditor step={part}>
          {part === "existing" && <ExistingEditor />}
          {part === "search" && <SearchEditor />}
          {part === "audio" && <AudioEditor />}
          {part === "sync" && <SyncEditor />}
          {part === "translate" && <TranslateStep />}
          {part === "fixes" && <FixesEditor />}
        </StepEditor>
      );
  }
};
