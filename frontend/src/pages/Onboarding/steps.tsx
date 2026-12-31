import { Trans } from "react-i18next";
import { Anchor, Code, List, Text } from "@mantine/core";
import {
  faCircleCheck,
  faClosedCaptioning,
  faFilm,
  faFolderTree,
  faGlobe,
  faLanguage,
  faLayerGroup,
  faNetworkWired,
  faPlay,
  faPowerOff,
  faWandMagicSparkles,
} from "@fortawesome/free-solid-svg-icons";
import { TourStep } from "@/components/tour";
import { msg } from "@/i18n";
import Translated from "./Translated";

const wikiGuideUrl = "https://wiki.bazarr.media/Getting-Started/Setup-Guide/";
const wikiFirstRunUrl =
  "https://wiki.bazarr.media/Getting-Started/First-time-installation-configuration/";
const hardlinksUrl =
  "https://trash-guides.info/File-and-Folder-Structure/Hardlinks-and-Instant-Moves/";

// The Settings pages render their Save button with this marker so the tour can
// spotlight it alongside the relevant section.
const saveTarget = '[data-onboarding="settings-save"]';

/**
 * The Subtitle flow step each tour step needs open. The tour navigates by path
 * only, so the tour component adds this to the address.
 */
export const stepParts: Record<string, string> = {
  providers: "search",
  subtitles: "after",
};

/**
 * The first-run tour; each step maps to a section of the official setup guide.
 */
export const onboardingSteps: TourStep[] = [
  {
    id: "welcome",
    title: msg("Welcome to Bazarr"),
    icon: faWandMagicSparkles,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              {t(
                "Bazarr downloads the subtitles you want for the series and movies managed by Sonarr and Radarr. This short tour covers the settings to get running first.",
              )}
            </Text>
            <Text size="sm" mt="xs">
              {t(
                "You can skip it at any time and restart it later from Settings → UI.",
              )}
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "sonarr-enable",
    title: msg("Enable Sonarr"),
    icon: faPowerOff,
    route: "/settings/library/sonarr",
    target: '[data-testid="section-Use Sonarr"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    optional: true,
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <Text size="sm">
            {t(
              "Turn Sonarr on and save. The host details appear once it is enabled, and Bazarr will manage subtitles for the series Sonarr manages.",
            )}
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "sonarr-host",
    title: msg("Connect Sonarr"),
    icon: faNetworkWired,
    route: "/settings/library/sonarr",
    target: '[data-testid="section-Host"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    optional: true,
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              <Trans
                i18nKey="Enter the address, port and API key of your Sonarr, click <1>Test</1> to confirm, then save."
                components={{ 1: <b /> }}
              />
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              <Trans
                i18nKey="Running Bazarr in Docker? Don't use <1>localhost</1> to reach Sonarr on the same host - use the container name or host IP."
                components={{ 1: <Code /> }}
              />
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              {t(
                "The live feed from Sonarr is receive-only; Bazarr never changes your library through it.",
              )}
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "path-mappings-sonarr",
    title: msg("Sonarr path mappings"),
    icon: faFolderTree,
    route: "/settings/library/sonarr",
    target: '[data-testid="section-Path Mappings"]',
    secondaryTargets: [saveTarget],
    placement: "top",
    interactive: true,
    optional: true,
    advanceOnAction: "secondary",
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              {t(
                "Only needed if Sonarr and Bazarr see the same files under different paths (for example when they run in separate containers). Map the path Sonarr uses to the path Bazarr uses.",
              )}
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              <Trans
                i18nKey="If both sides use identical paths, leave this empty - a mapping with the same values on both sides causes errors. See the <1>hardlinks guide</1>."
                components={{
                  1: (
                    <Anchor
                      href={hardlinksUrl}
                      target="_blank"
                      rel="noreferrer"
                    />
                  ),
                }}
              />
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "radarr-enable",
    title: msg("Enable Radarr"),
    icon: faPowerOff,
    route: "/settings/library/radarr",
    target: '[data-testid="section-Use Radarr"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    optional: true,
    autoAdvanceMs: 30000,
    blockedMessage: (
      <Translated>
        {(t) => (
          <Text size="sm">
            {t(
              "Bazarr needs at least one of Sonarr or Radarr. Enable one and save to continue.",
            )}
          </Text>
        )}
      </Translated>
    ),
    description: (
      <Translated>
        {(t) => (
          <Text size="sm">
            {t(
              "Do the same for Radarr to manage subtitles for your movies. The host details appear once it is enabled.",
            )}
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "radarr-host",
    title: msg("Connect Radarr"),
    icon: faNetworkWired,
    route: "/settings/library/radarr",
    target: '[data-testid="section-Host"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    optional: true,
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              <Trans
                i18nKey="Enter the address, port and API key of your Radarr. The default port is <1>7878</1>. Test it, then save."
                components={{ 1: <Code /> }}
              />
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              {t(
                "Sonarr and Radarr are independent - you can set up the other one later.",
              )}
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              {t(
                "The live feed from Radarr is receive-only; Bazarr never changes your library through it.",
              )}
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "path-mappings-radarr",
    title: msg("Radarr path mappings"),
    icon: faFolderTree,
    route: "/settings/library/radarr",
    target: '[data-testid="section-Path Mappings"]',
    secondaryTargets: [saveTarget],
    placement: "top",
    interactive: true,
    optional: true,
    advanceOnAction: "secondary",
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <Text size="sm">
            {t(
              "Same as Sonarr: add a mapping only when Radarr and Bazarr access the same files through different paths. Otherwise leave it empty and save.",
            )}
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "languages",
    title: msg("Choose your subtitle languages"),
    icon: faLanguage,
    route: "/settings/languages/general",
    target: '[data-testid="section-Subtitles Language"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    optional: true,
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              {t(
                "Pick every language you want subtitles for, then Save. These become the building blocks for the language profiles in the next step.",
              )}
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              {t(
                "Leave Single Language off unless your media player cannot read the language code in subtitle filenames.",
              )}
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "profiles",
    title: msg("Build a language profile"),
    icon: faLayerGroup,
    route: "/settings/languages/profiles",
    target: '[data-testid="section-Languages Profile"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    autoAdvanceMs: 30000,
    blockedMessage: (
      <Translated>
        {(t) => (
          <Text size="sm">
            {t("Create at least one language profile and save it to continue.")}
          </Text>
        )}
      </Translated>
    ),
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              {t(
                "A language profile decides which languages Bazarr looks for, in priority order, and whether it wants forced or hearing-impaired tracks. Add one here, then Save.",
              )}
            </Text>
            <List size="sm" spacing={4} mt="xs">
              <List.Item>
                {t("Add the languages you enabled in the previous step.")}
              </List.Item>
              <List.Item>
                {t(
                  "Set a cutoff to stop searching once a preferred language is found.",
                )}
              </List.Item>
              <List.Item>
                {t(
                  "Turn on the default profile to apply it automatically to new content.",
                )}
              </List.Item>
            </List>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "providers",
    title: msg("Enable subtitle providers"),
    icon: faGlobe,
    route: "/settings/subtitle-flow",
    target: '[data-testid="section-Enabled providers"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    autoAdvanceMs: 30000,
    blockedMessage: (
      <Translated>
        {(t) => (
          <Text size="sm">
            {t(
              "Enable at least one subtitle provider and save it to continue.",
            )}
          </Text>
        )}
      </Translated>
    ),
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              <Trans
                i18nKey="Providers are where subtitles actually come from. Click the <1>+ card</1> to enable a provider, then click an enabled provider to add its credentials (account or API key)."
                components={{ 1: <b /> }}
              />
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              {t(
                "The page stays usable during this step, so you can set everything up right here. Use the highlighted Save when done.",
              )}
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "subtitles",
    title: msg("Fine-tune subtitle handling"),
    icon: faClosedCaptioning,
    route: "/settings/subtitle-flow",
    target: '[data-testid="section-Subtitle file options"]',
    secondaryTargets: [saveTarget],
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceOnAction: "secondary",
    autoAdvanceMs: 30000,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              {t(
                "Choose where subtitles are saved (AlongSide Media File is recommended), then Save. How embedded subtitles are treated is in the Existing subtitles step.",
              )}
            </Text>
            <Text size="sm" mt="xs" c="dimmed">
              {t(
                "Turn on Timing sync in the Process group, so out-of-sync subtitles get corrected.",
              )}
            </Text>
          </>
        )}
      </Translated>
    ),
  },
  {
    id: "library-movies-select",
    title: msg("Select your movies"),
    icon: faFilm,
    route: "/movies",
    target: '[data-onboarding="media-select"]',
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceOnAction: "primary",
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Click <1>Select</1> to start choosing movies."
              components={{ 1: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-movies-choose",
    title: msg("Choose which movies"),
    icon: faFilm,
    route: "/movies",
    target: '[data-onboarding="media-bulk"]',
    secondaryTargets: ['[data-onboarding="media-checkbox"]'],
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceWhenPresent: '[data-onboarding="media-selected"]',
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Select the movies to update: <1>Select all matching filters</1>, <2>Select all on this page</2>, or tick individual movies."
              components={{ 1: <b />, 2: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-movies-profile",
    title: msg("Choose the profile"),
    icon: faLayerGroup,
    route: "/movies",
    target: '[data-onboarding="media-profile"]',
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceWhenPresent: '[data-onboarding="profile-staged"]',
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Pick the language profile to apply under <1>Change Profile</1>."
              components={{ 1: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-movies-save",
    title: msg("Save the new profile"),
    icon: faCircleCheck,
    route: "/movies",
    target: '[data-onboarding="media-save"]',
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceOnAction: "primary",
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Click <1>Save</1> to apply the profile to the selected movies."
              components={{ 1: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-series-select",
    title: msg("Select your series"),
    icon: faPlay,
    route: "/series",
    target: '[data-onboarding="media-select"]',
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceOnAction: "primary",
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Now do the same for your series: click <1>Select</1>."
              components={{ 1: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-series-choose",
    title: msg("Choose which series"),
    icon: faPlay,
    route: "/series",
    target: '[data-onboarding="media-bulk"]',
    secondaryTargets: ['[data-onboarding="media-checkbox"]'],
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceWhenPresent: '[data-onboarding="media-selected"]',
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Select the series to update: <1>Select all matching filters</1>, <2>Select all on this page</2>, or tick individual series."
              components={{ 1: <b />, 2: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-series-profile",
    title: msg("Choose the profile"),
    icon: faLayerGroup,
    route: "/series",
    target: '[data-onboarding="media-profile"]',
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceWhenPresent: '[data-onboarding="profile-staged"]',
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Pick the language profile to apply under <1>Change Profile</1>."
              components={{ 1: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "library-series-save",
    title: msg("Save the new profile"),
    icon: faCircleCheck,
    route: "/series",
    target: '[data-onboarding="media-save"]',
    placement: "bottom",
    interactive: true,
    optional: true,
    advanceOnAction: "primary",
    description: (
      <Translated>
        {() => (
          <Text size="sm">
            <Trans
              i18nKey="Click <1>Save</1> to apply the profile to the selected series."
              components={{ 1: <b /> }}
            />
          </Text>
        )}
      </Translated>
    ),
  },
  {
    id: "done",
    title: msg("You're all set"),
    icon: faCircleCheck,
    description: (
      <Translated>
        {(t) => (
          <>
            <Text size="sm">
              {t(
                "Bazarr keeps scanning in the background - new episodes and movies get subtitles automatically based on your profile.",
              )}
            </Text>
            <Text size="sm" mt="xs">
              <Trans
                i18nKey="Need a deeper walkthrough? See the <1>setup guide</1> and the <2>first-time configuration</2> pages."
                components={{
                  1: (
                    <Anchor
                      href={wikiGuideUrl}
                      target="_blank"
                      rel="noreferrer"
                    />
                  ),
                  2: (
                    <Anchor
                      href={wikiFirstRunUrl}
                      target="_blank"
                      rel="noreferrer"
                    />
                  ),
                }}
              />
            </Text>
          </>
        )}
      </Translated>
    ),
  },
];
