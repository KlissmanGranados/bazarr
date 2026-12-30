import { FunctionComponent, PropsWithChildren } from "react";
import { Link } from "react-router";
import {
  Badge,
  Grid,
  Group,
  List,
  Text as MantineText,
  Stack,
} from "@mantine/core";
import { useLanguages } from "@/apis/hooks";
import { SelectorOption } from "@/components";
import {
  Check,
  CollapseBox,
  Layout,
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
import { logLevelOptions, ProviderList } from "@/pages/Settings/Providers/list";
import { antigravityModelOptions } from "@/pages/Settings/Providers/options";
import {
  adaptiveSearchingDelayOption,
  adaptiveSearchingDeltaOption,
} from "@/pages/Settings/Subtitles/options";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import Summary from "./Summary";
import { TranslateStep } from "./TranslateStep";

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

const WantedStep: FunctionComponent = () => {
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

const AlreadyHaveStep: FunctionComponent = () => (
  <>
    <Check
      label="Count embedded subtitles"
      settingKey="settings-general-use_embedded_subs"
    ></Check>
    <Message>
      Treat embedded subtitles in media files as already downloaded when
      determining missing ones. Parser and ignore options stay in Subtitles →
      Files.
    </Message>
    <MantineText size="sm" fw={500} mt="xs">
      Treat as the same language
    </MantineText>
    <MappingsEditor />
  </>
);

const SearchStep: FunctionComponent = () => {
  const providers = useSettingValue<string[]>(
    "settings-general-enabled_providers",
  );

  return (
    <>
      <MantineText size="sm" fw={500}>
        Enabled providers
      </MantineText>
      <Group gap="xs">
        {(providers ?? []).length === 0 && (
          <Message>No providers enabled.</Message>
        )}
        {(providers ?? []).map((key) => (
          <Badge key={key} variant="light" tt="none">
            {ProviderList.find((p) => p.key === key)?.name ?? key}
          </Badge>
        ))}
      </Group>
      <FlowLink to="/settings/providers/subtitles">Manage providers</FlowLink>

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

      <Check
        label="Adaptive searching"
        settingKey="settings-general-adaptive_searching"
      ></Check>
      <Message>
        When enabled, Bazarr skips searching providers for subtitles which have
        been searched recently.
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

const WhisperStep: FunctionComponent = () => (
  <>
    <Check
      label="Generate from audio when nothing else is found"
      settingKey="settings-general-use_whisper_fallback"
    ></Check>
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

const WhenItRunsStep: FunctionComponent = () => {
  const pipelineEnabled = useSettingValue<boolean>(
    "settings-translator-use_subtitle_pipeline",
  );

  return (
    <>
      <Stack gap={4}>
        <Check
          label="Run on import"
          settingKey="settings-translator-auto_translate_on_import"
        ></Check>
        <Message>
          {pipelineEnabled
            ? "When Bazarr indexes a newly imported episode or movie, it runs the subtitle flow for the missing subtitles: it looks on disk and embedded, searches online, translates and, if enabled, generates from audio."
            : "Automatically translate when Bazarr indexes a newly imported episode or movie, if a matching external or embedded source exists and the target subtitle is missing."}
        </Message>
      </Stack>
      <List size="sm" spacing={4}>
        <List.Item>
          Scheduled search for missing subtitles runs at the intervals set in{" "}
          <FlowLink to="/settings/application/scheduler">Scheduler</FlowLink>.
        </List.Item>
        <List.Item>
          The Search button on a series, a movie or the Wanted page runs the
          same flow on demand.
        </List.Item>
      </List>
    </>
  );
};

const SettingsSubtitleFlowView: FunctionComponent = () => {
  return (
    <Layout name="Subtitle flow">
      {/* Grid pulls its first row up by half its gap; the top margin keeps it clear of the Save/Discard bar. */}
      <Grid gap="xl" mt="xl">
        <Grid.Col span={{ base: 12, lg: 8 }}>
          <Check
            label="Use subtitle flow"
            settingKey="settings-translator-use_subtitle_pipeline"
          ></Check>
          <Message>
            Follow the six steps below, in order, for every missing subtitle.
            Turn it off to keep the classic search.
          </Message>
          <Section header="1. What is wanted">
            <WantedStep />
          </Section>
          <Section header="2. Already have it">
            <AlreadyHaveStep />
          </Section>
          <Section header="3. Search online">
            <SearchStep />
          </Section>
          <Section header="4. Translate">
            <TranslateStep />
          </Section>
          <Section header="5. Generate from audio">
            <WhisperStep />
          </Section>
          <Section header="6. When it runs">
            <WhenItRunsStep />
          </Section>
        </Grid.Col>
        <Grid.Col span={{ base: 12, lg: 4 }}>
          <Summary />
        </Grid.Col>
      </Grid>
    </Layout>
  );
};

export default SettingsSubtitleFlowView;
