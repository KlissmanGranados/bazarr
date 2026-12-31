import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mock, vi, vitest } from "vitest";
import api from "@/apis/raw";
import { onboardingSteps, stepParts } from "@/pages/Onboarding/steps";
import { commandOptions } from "@/pages/Settings/SubtitleProcessing/options";
import { customRender, screen } from "@/tests";
import {
  baseLanguages,
  baseSettings as languageSettings,
  mockedUseLanguageProfiles,
  mockedUseLanguages,
  mockedUseSettingsMutation,
  mockedUseSystemSettings,
  profileItem,
} from "../Languages/testing";
import SettingsSubtitleFlowView from ".";
import styles from "./SubtitleFlow.module.scss";

vi.mock("@/apis/hooks/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks/system")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
    useSystemStatus: vitest.fn(() => ({ data: { cpu_cores: 4 } })),
  };
});

vi.mock("@/apis/hooks/languages", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/apis/hooks/languages")>();
  return {
    ...actual,
    useLanguages: vitest.fn(),
    useLanguageProfiles: vitest.fn(),
  };
});

const spanishProfile: Language.Profile = {
  profileId: 1,
  name: "Spanish only",
  tag: undefined,
  profileType: "basic",
  items: [profileItem(1, "es")],
  cutoff: null,
  mustContain: [],
  mustNotContain: [],
  originalFormat: false,
};

type SettingsOverrides = {
  general?: Record<string, unknown>;
  translator?: Record<string, unknown>;
  whisperai?: Record<string, unknown>;
  flow?: Record<string, unknown>;
  subsync?: Record<string, unknown>;
};

const renderPage = (
  overrides: SettingsOverrides = {},
  mutate: Mock = vitest.fn(),
) => {
  const settings = {
    ...languageSettings,
    general: {
      ...languageSettings.general,
      serie_default_enabled: true,
      serie_default_profile: 1,
      use_embedded_subs: true,
      enabled_providers: ["opensubtitlescom", "podnapisi"],
      minimum_score: 90,
      minimum_score_movie: 70,
      use_whisper_fallback: true,
      adaptive_searching: true,
      ...overrides.general,
    },
    languages: {
      enabled: baseLanguages.filter((l) => l.enabled),
      profiles: [spanishProfile],
    },
    translator: {
      translator_type: "google_translate",
      fallback_translators: [],
      auto_translate_pairs: ["en:es"],
      translate_fallback_enabled: false,
      translate_fallback_source_language: "en",
      default_score: 80,
      ...overrides.translator,
    },
    whisperai: {
      endpoint: "http://asr:9000",
      response: 5,
      timeout: 3600,
      loglevel: "INFO",
      pass_video_name: false,
      ...overrides.whisperai,
    },
    flow: {
      order: ["existing", "search", "translate", "audio"],
      existing_enabled: true,
      search_enabled: true,
      translate_enabled: true,
      audio_enabled: true,
      existing_wait_for: [],
      search_wait_for: [],
      translate_wait_for: ["sync"],
      audio_wait_for: [],
      run_on_import: false,
      ...overrides.flow,
    },
    subsync: { use_subsync: true, ...overrides.subsync },
  };

  mockedUseSystemSettings.mockReturnValue({
    data: settings as unknown as Settings,
    isLoading: false,
    isRefetching: false,
  });
  mockedUseSettingsMutation.mockReturnValue({ mutate, isPending: false });
  mockedUseLanguages.mockReturnValue({
    data: [
      ...baseLanguages,
      { code2: "es", code3: "spa", name: "Spanish", enabled: true },
    ],
    isLoading: false,
    isRefetching: false,
  });
  mockedUseLanguageProfiles.mockReturnValue({
    data: [spanishProfile],
    isLoading: false,
    isRefetching: false,
  });

  return customRender(<SettingsSubtitleFlowView />);
};

// The open step lives in the address, which the whole file shares.
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

const openAt = (step: string) =>
  window.history.replaceState(null, "", `/?step=${step}`);

const toggle = (section: string) =>
  userEvent.click(screen.getByTestId(`section-toggle-${section}`));

const flip = (name: string) =>
  userEvent.click(screen.getByRole("switch", { name }));

const savedSettings = async (mutate: Mock) => {
  await userEvent.click(screen.getByRole("button", { name: /^Save/ }));
  return mutate.mock.calls.at(-1)?.[0] as Record<string, unknown>;
};

const summary = () => within(screen.getByTestId("subtitle-flow-summary"));

const card = (id: string) => within(screen.getByTestId(`flow-step-${id}`));

const editor = () => within(screen.getByTestId("flow-editor"));

const open = (name: string) =>
  userEvent.click(screen.getByRole("button", { name: `Edit ${name}` }));

const stepIds = () =>
  screen
    .getAllByTestId(/^flow-step-/)
    .map((e) => e.getAttribute("data-testid")?.replace("flow-step-", ""));

const save = async (mutate: Mock) => {
  await userEvent.click(screen.getByRole("button", { name: /Save/ }));
  return mutate.mock.calls[0][0] as Record<string, unknown>;
};

const sentences = () =>
  summary()
    .getAllByRole("listitem")
    .map((li) => li.textContent);

const searchSentence =
  "Search 2 providers (minimum score 90% for episodes, 70% for movies).";

describe("SettingsSubtitleFlowView", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  describe("step list", () => {
    it("lists the steps in the stored order between the fixed ones", () => {
      renderPage({
        flow: { order: ["search", "existing", "audio", "translate"] },
      });

      expect(stepIds()).toEqual([
        "wanted",
        "search",
        "existing",
        "audio",
        "translate",
        "after",
        "when",
      ]);
      expect(card("search").getByText("2")).toBeInTheDocument();
      expect(
        card("search").getByText("Search online", { selector: "p" }),
      ).toBeInTheDocument();
    });

    it("summarizes what each part has configured", () => {
      renderPage({ flow: { audio_enabled: false } });

      expect(card("wanted").getByText("Spanish")).toBeInTheDocument();
      expect(
        card("translate").getByText("From English with Google Translate"),
      ).toBeInTheDocument();
      // The summary of the step and the label of its switch.
      expect(card("audio").getAllByText("Off")).toHaveLength(2);
    });

    it("moves a step down and stages the whole order", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await userEvent.click(
        screen.getByRole("button", { name: "Move Search online down" }),
      );

      expect(stepIds().slice(1, 5)).toEqual([
        "existing",
        "translate",
        "search",
        "audio",
      ]);
      expect((await save(mutate))["settings-flow-order"]).toEqual([
        "existing",
        "translate",
        "search",
        "audio",
      ]);
    });

    it("moves a step up and stages the whole order", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await userEvent.click(
        screen.getByRole("button", { name: "Move Translate up" }),
      );

      expect((await save(mutate))["settings-flow-order"]).toEqual([
        "existing",
        "translate",
        "search",
        "audio",
      ]);
    });

    it("cannot move the first step up or the last one down", () => {
      renderPage();

      expect(
        screen.getByRole("button", { name: "Move Existing subtitles up" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Move Generate from audio down" }),
      ).toBeDisabled();
    });

    it("stages the enabled flag of a step", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await userEvent.click(
        screen.getByRole("switch", { name: "Use Translate" }),
      );
      const sent = await save(mutate);

      expect(sent["settings-flow-translate_enabled"]).toBe(false);
      expect(sent).not.toHaveProperty("settings-general-use_whisper_fallback");
    });

    it("stages only the flow key for the audio step", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await userEvent.click(
        screen.getByRole("switch", { name: "Use Generate from audio" }),
      );
      const sent = await save(mutate);

      expect(sent["settings-flow-audio_enabled"]).toBe(false);
      expect(sent).not.toHaveProperty("settings-general-use_whisper_fallback");
    });

    it("says what each step waits for", () => {
      renderPage({ flow: { audio_wait_for: ["search", "sync"] } });

      expect(card("existing").getByText("Runs first")).toBeInTheDocument();
      expect(card("search").getByText("Follows the order")).toBeInTheDocument();
      expect(
        card("translate").getByText("Waits for Timing sync"),
      ).toBeInTheDocument();
      expect(
        card("audio").getByText("Waits for Search online and Timing sync"),
      ).toBeInTheDocument();
    });

    it("has no switch for the retired classic mode", () => {
      renderPage({ translator: { use_subtitle_pipeline: false } });

      expect(
        screen.queryByRole("switch", { name: "Use subtitle flow" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/classic/i)).not.toBeInTheDocument();
      expect(summary().getByText(searchSentence)).toBeInTheDocument();
    });
  });

  describe("wait-for options", () => {
    const waitGroup = () =>
      editor().queryByRole("group", {
        name: "Do not start until these have finished",
      });

    it("are hidden for the first enabled step", async () => {
      renderPage();

      await open("Existing subtitles");

      expect(waitGroup()).not.toBeInTheDocument();
    });

    it("are hidden for whichever step becomes first", async () => {
      renderPage();

      await userEvent.click(
        screen.getByRole("switch", { name: "Use Existing subtitles" }),
      );
      await open("Search online");

      expect(waitGroup()).not.toBeInTheDocument();
      expect(card("search").getByText("Runs first")).toBeInTheDocument();
    });

    it("come back with the stored value once the step is no longer first", async () => {
      const mutate = vitest.fn();
      renderPage(
        { flow: { order: ["translate", "existing", "search", "audio"] } },
        mutate,
      );

      expect(card("translate").getByText("Runs first")).toBeInTheDocument();
      await userEvent.click(
        screen.getByRole("button", { name: "Move Translate down" }),
      );

      expect(
        card("translate").getByText("Waits for Timing sync"),
      ).toBeInTheDocument();
      expect(await save(mutate)).not.toHaveProperty(
        "settings-flow-translate_wait_for",
      );
    });

    it("stage the chosen list", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await open("Translate");
      expect(
        editor().getByRole("checkbox", { name: "Timing sync" }),
      ).toBeChecked();
      await userEvent.click(
        editor().getByRole("checkbox", { name: "Search online" }),
      );

      expect((await save(mutate))["settings-flow-translate_wait_for"]).toEqual([
        "search",
        "sync",
      ]);
    });

    it("stage an empty list when nothing is selected", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await open("Translate");
      await userEvent.click(
        editor().getByRole("checkbox", { name: "Timing sync" }),
      );

      expect((await save(mutate))["settings-flow-translate_wait_for"]).toEqual(
        [],
      );
    });
  });

  describe("overview", () => {
    it("describes what happens for a missing language", () => {
      renderPage();

      expect(
        summary().getByText("For a missing Spanish subtitle"),
      ).toBeInTheDocument();
      expect(sentences()).toEqual([
        "Look on disk and embedded subtitles.",
        searchSentence,
        "Translate from English with Google Translate. Waits for a running or pending Timing sync of that subtitle.",
        "Generate from audio with Whisper at http://asr:9000.",
      ]);
      expect(summary().getByText(/Save as \.es/)).toBeInTheDocument();
      expect(
        summary().getByText(
          "On import is off. Runs on schedule and on demand.",
        ),
      ).toBeInTheDocument();
    });

    it("follows the effective order, not the configured one", () => {
      renderPage({
        flow: { search_wait_for: ["translate"], translate_wait_for: [] },
      });

      expect(sentences()[1]).toMatch(/^Translate /);
      expect(sentences()[2]).toBe(
        `${searchSentence} Waits for Translate to finish.`,
      );
    });

    it("omits disabled steps and updates from staged values", async () => {
      renderPage();

      await userEvent.click(
        screen.getByRole("switch", { name: "Use Generate from audio" }),
      );

      expect(sentences()).toHaveLength(3);
      expect(
        summary().queryByText(/Generate from audio/),
      ).not.toBeInTheDocument();
    });

    it("names Groq and the fallback", () => {
      renderPage({ whisperai: { engine: "groq", groq_api_key: "k" } });

      expect(
        summary().getByText(
          "Generate from audio with Groq (whisper-large-v3-turbo), falling back to Whisper at http://asr:9000.",
        ),
      ).toBeInTheDocument();
    });
  });

  describe("waiting for sync", () => {
    const note =
      "Automatic sync is off: there is only something to wait for when a sync is running.";

    it("notes next to the wait-for control that automatic sync is off", async () => {
      renderPage({ subsync: { use_subsync: false } });
      await open("Translate");

      expect(editor().getByText(note)).toBeInTheDocument();
    });

    it("has no note when automatic sync is on", async () => {
      renderPage();
      await open("Translate");

      expect(editor().queryByText(note)).not.toBeInTheDocument();
    });
  });

  describe("step switches", () => {
    it("say On or Off next to the switch and toggle from that label", async () => {
      renderPage({ flow: { audio_enabled: false } });

      const label = (id: string, text: string) =>
        card(id).getByText(text, { selector: ".mantine-Switch-label" });

      expect(label("search", "On")).toBeInTheDocument();
      await userEvent.click(label("audio", "Off"));

      expect(label("audio", "On")).toBeInTheDocument();
      expect(
        screen.getByRole("switch", { name: "Use Generate from audio" }),
      ).toBeChecked();
    });
  });

  describe("opening a step", () => {
    it("focuses the editor heading, styled without a focus box", async () => {
      renderPage();
      await open("Translate");

      const heading = editor().getByRole("heading", { level: 3 });
      expect(heading).toHaveFocus();
      expect(heading).toHaveClass(styles.heading);
    });
  });

  describe("file names in the summary", () => {
    it("names only the files of the steps that are on", () => {
      renderPage({
        flow: { translate_enabled: false, audio_enabled: false },
      });

      expect(
        summary().getByText("Save as .es (downloaded). Timing sync is on."),
      ).toBeInTheDocument();
    });

    it("names translated and generated files when those steps are on", () => {
      renderPage();

      expect(
        summary().getByText(
          "Save as .es (downloaded), .Translated.es (translated) or .Whisper.<audio language> (generated). Timing sync is on.",
        ),
      ).toBeInTheDocument();
    });

    it("says only the sync state when no step produces a file", () => {
      renderPage({
        flow: {
          search_enabled: false,
          translate_enabled: false,
          audio_enabled: false,
        },
      });

      expect(summary().getByText("Timing sync is on.")).toBeInTheDocument();
      expect(summary().queryByText(/Save as/)).not.toBeInTheDocument();
    });
  });

  describe("warnings", () => {
    const expectWarning = (step: string, message: string | RegExp) => {
      expect(summary().getByText(message)).toBeInTheDocument();
      expect(card(step).getByText(message)).toBeInTheDocument();
    };

    it("warns when a step waits for a step that is off", () => {
      renderPage({
        flow: { audio_wait_for: ["search"], search_enabled: false },
      });

      expectWarning(
        "audio",
        "Generate from audio waits for Search online, which is turned off.",
      );
    });

    it("warns when a step waits for one placed after it", () => {
      renderPage({ flow: { search_wait_for: ["audio"] } });

      expectWarning(
        "search",
        "Search online waits for Generate from audio, which is placed after it, so Search online will run after it.",
      );
    });

    it("warns that saving is refused when two steps wait for each other", () => {
      renderPage({
        flow: { translate_wait_for: ["audio"], audio_wait_for: ["translate"] },
      });

      const message =
        "Translate and Generate from audio wait for each other. Saving will be refused.";
      expectWarning("translate", message);
      expectWarning("audio", message);
      expect(summary().queryByText(/placed after it/)).not.toBeInTheDocument();
    });

    it("does not warn about waiting for Timing sync when automatic sync is off", () => {
      renderPage({ subsync: { use_subsync: false } });

      expect(
        screen.queryByText(/waits for Timing sync, but/),
      ).not.toBeInTheDocument();
    });

    it("warns when Groq is selected without a key", () => {
      renderPage({ whisperai: { engine: "groq", groq_api_key: "" } });

      expectWarning("audio", "Groq is selected but has no API key.");
    });

    it("warns when Whisper is on without an endpoint", () => {
      renderPage({ whisperai: { endpoint: "" } });

      expectWarning("audio", /Local Whisper is selected but has no endpoint/);
    });

    it("warns about a translator in the chain missing its settings", () => {
      renderPage({
        translator: {
          translator_type: "lingarr",
          fallback_translators: ["gemini"],
          lingarr_url: "",
          gemini_keys: [],
        },
      });

      expectWarning(
        "translate",
        "Lingarr is in the translator chain but has no endpoint.",
      );
      expectWarning(
        "translate",
        "Gemini is in the translator chain but has no API key.",
      );
    });

    it("warns when a wanted language has no pair", () => {
      renderPage({ translator: { auto_translate_pairs: ["en:fr"] } });

      expectWarning("translate", /no pair translates into Spanish/);
    });

    it("warns when only auto sources are configured", () => {
      renderPage({ translator: { auto_translate_pairs: ["auto:es"] } });

      expectWarning("search", /Online search will not look for other/);
    });
  });

  describe("editors and guided setup", () => {
    it("shows the overview until a step is selected, and returns to it", async () => {
      renderPage();

      expect(screen.queryByTestId("flow-editor")).not.toBeInTheDocument();
      await open("Search online");

      expect(
        editor().getByRole("heading", {
          name: "Where to search, and how close must a match be?",
        }),
      ).toBeInTheDocument();
      expect(
        screen.queryByTestId("subtitle-flow-summary"),
      ).not.toBeInTheDocument();
      // below 62em the editor replaces the list
      expect(screen.getByTestId("flow-list")).toHaveClass(
        "mantine-visible-from-md",
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Back to flow" }),
      );

      expect(screen.queryByTestId("flow-editor")).not.toBeInTheDocument();
      expect(screen.getByTestId("subtitle-flow-summary")).toBeInTheDocument();
      expect(screen.getByTestId("flow-list")).not.toHaveClass(
        "mantine-visible-from-md",
      );
    });

    it("walks the editors in list order and ends in the review", async () => {
      renderPage({
        flow: { order: ["search", "existing", "translate", "audio"] },
      });
      const title = () =>
        editor().getByRole("heading", { level: 3 }).textContent;

      await userEvent.click(
        screen.getByRole("button", { name: "Guided setup" }),
      );
      expect(title()).toBe("Which subtitles do you want?");
      expect(
        editor().queryByRole("button", { name: "Back" }),
      ).not.toBeInTheDocument();

      await userEvent.click(editor().getByRole("button", { name: /^Next/ }));
      expect(title()).toBe("Where to search, and how close must a match be?");

      await userEvent.click(editor().getByRole("button", { name: "Back" }));
      expect(title()).toBe("Which subtitles do you want?");

      for (const name of [
        "Search online",
        "Existing subtitles",
        "Translate",
        "Generate from audio",
        "After saving",
        "When it runs",
      ]) {
        await userEvent.click(
          editor().getByRole("button", { name: `Next: ${name}` }),
        );
      }

      await userEvent.click(
        editor().getByRole("button", { name: "Review flow" }),
      );
      expect(screen.getByTestId("subtitle-flow-summary")).toBeInTheDocument();
    });

    it("lets a step be switched off from its editor", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await open("Translate");
      await userEvent.click(
        editor().getByRole("switch", { name: "Use this step" }),
      );

      expect(
        screen.getByRole("switch", { name: "Use Translate" }),
      ).not.toBeChecked();
    });
  });

  describe("step editors", () => {
    it("links the profiles summary to Languages → Profiles", async () => {
      renderPage();
      await open("Wanted languages");

      expect(screen.getByText("Spanish only")).toBeInTheDocument();
      expect(screen.getByText("Default for new series")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Edit language profiles" }),
      ).toHaveAttribute("href", "/settings/languages/profiles");
    });

    it("lists the enabled providers as cards to configure them", async () => {
      renderPage();
      await open("Search online");

      expect(
        screen.getByRole("button", { name: /OpenSubtitles\.com/ }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "Manage providers" }),
      ).not.toBeInTheDocument();
    });

    it("labels the search controls and shows scores as percentages", async () => {
      renderPage();
      await open("Search online");
      await userEvent.click(screen.getByTestId("section-toggle-More settings"));

      expect(
        screen.getByRole("slider", { name: "Minimum score for episodes" }),
      ).toHaveValue(90);
      expect(
        screen.getByRole("slider", { name: "Minimum score for movies" }),
      ).toHaveValue(70);
      expect(screen.getAllByText("90%").length).toBeGreaterThan(0);
      expect(
        screen.getByRole("switch", { name: "Adaptive searching" }),
      ).toBeChecked();
      expect(
        screen.getByRole("combobox", { name: "Start skipping searches after" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("combobox", { name: "Search again after" }),
      ).toBeInTheDocument();
    });

    it("lets the adaptive searching selectors pick a value", async () => {
      renderPage();
      await open("Search online");
      await userEvent.click(screen.getByTestId("section-toggle-More settings"));

      const delay = screen.getByRole("combobox", {
        name: "Start skipping searches after",
      });
      await userEvent.click(delay);
      fireEvent.click(
        screen.getAllByRole("option", { hidden: true, name: "3 weeks" })[0],
      );
      expect(delay).toHaveValue("3 weeks");

      const delta = screen.getByRole("combobox", {
        name: "Search again after",
      });
      await userEvent.click(delta);
      fireEvent.click(
        screen.getAllByRole("option", { hidden: true, name: "3 days" })[0],
      );
      expect(delta).toHaveValue("3 days");
    });

    it("binds the Whisper fields to whisperai.*", async () => {
      renderPage({ whisperai: { response: 7, timeout: 1800 } });
      await open("Generate from audio");

      expect(
        screen.queryByRole("switch", {
          name: "Generate from audio when nothing else is found",
        }),
      ).not.toBeInTheDocument();
      expect(
        editor().getByRole("switch", { name: "Use this step" }),
      ).toBeChecked();
      expect(screen.getByRole("textbox", { name: "Endpoint" })).toHaveValue(
        "http://asr:9000",
      );
      expect(
        screen.getByRole("textbox", { name: "Connect timeout" }),
      ).toHaveValue("7");
      expect(
        screen.getByRole("textbox", { name: "Transcription timeout" }),
      ).toHaveValue("1800");
      expect(
        screen.getByText(/Series and movies share one audio queue/),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Whisper is not a search provider."),
      ).toBeInTheDocument();
    });

    it("binds the engine select to whisperai.engine and hides Groq fields for local", async () => {
      renderPage({ whisperai: { engine: "local" } });
      await open("Generate from audio");

      expect(screen.getByRole("combobox", { name: "Engine" })).toHaveValue(
        "Local Whisper",
      );
      expect(screen.getByLabelText("Groq API key")).not.toBeVisible();
    });

    it("shows the Groq key (password) and model when the engine is groq", async () => {
      renderPage({
        whisperai: {
          engine: "groq",
          groq_api_key: "gsk_secret",
          groq_model: "whisper-large-v3",
        },
      });
      await open("Generate from audio");

      expect(screen.getByRole("combobox", { name: "Engine" })).toHaveValue(
        "Groq (cloud)",
      );
      const key = screen.getByLabelText("Groq API key");
      expect(key).toHaveAttribute("type", "password");
      expect(key).toHaveValue("gsk_secret");
      expect(screen.getByRole("combobox", { name: "Groq model" })).toHaveValue(
        "whisper-large-v3 (most accurate)",
      );
      expect(
        screen.getByText(/falls back to the local Whisper endpoint/),
      ).toBeInTheDocument();
      // the local endpoint stays visible as the fallback
      expect(screen.getByRole("textbox", { name: "Endpoint" })).toBeVisible();
    });

    it("shows the Antigravity model only when that engine is selected", async () => {
      renderPage({
        whisperai: {
          engine: "antigravity",
          antigravity_model: "gemini-helium-high",
        },
      });
      await open("Generate from audio");

      expect(screen.getByRole("combobox", { name: "Engine" })).toHaveValue(
        "Antigravity (cloud)",
      );
      expect(
        screen.getByRole("combobox", { name: "Antigravity model" }),
      ).toHaveValue("Gemini Helium (High)");
      expect(screen.getByLabelText("Groq API key")).not.toBeVisible();
    });

    it("uses the audio-language wording", async () => {
      renderPage();
      await open("Generate from audio");

      expect(
        screen.getByText(/writes what is spoken, in the audio's language/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/written in English/)).not.toBeInTheDocument();
    });

    it("does not render the retired per-media Whisper switches", async () => {
      renderPage();
      await open("Generate from audio");

      expect(
        screen.queryByRole("switch", { name: /single series/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("switch", { name: /triggered by imports/i }),
      ).not.toBeInTheDocument();
    });

    it("keeps log level and file name under a collapsed Advanced section", async () => {
      renderPage();
      await open("Generate from audio");

      const toggle = screen.getByTestId("section-toggle-Advanced");
      expect(toggle).toHaveAttribute("aria-expanded", "false");

      await userEvent.click(toggle);

      expect(
        screen.getByRole("switch", { name: "Send file name to Whisper" }),
      ).not.toBeChecked();
      expect(screen.getByRole("combobox", { name: "Log level" })).toHaveValue(
        "INFO",
      );
    });

    it("tests the Whisper endpoint", async () => {
      const test = vi
        .spyOn(api.utils, "providerUrlTest")
        .mockResolvedValue({ status: true, version: "1.0", code: 200 });
      renderPage();
      await open("Generate from audio");

      await userEvent.click(
        editor().getByRole("button", { name: "Test Connection" }),
      );

      expect(test).toHaveBeenCalledWith("http", "asr:9000/");
    });

    it("stages Run on import as a flow setting and follows it", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);
      await open("When it runs");
      const toggleImport = screen.getByRole("switch", {
        name: "Run on import",
      });
      expect(toggleImport).not.toBeChecked();

      await userEvent.click(toggleImport);

      expect(
        screen.getByText("Runs on import, on schedule and on demand."),
      ).toBeInTheDocument();
      expect(
        card("when").getByText("On import, on schedule and on demand"),
      ).toBeInTheDocument();
      expect(await save(mutate)).toEqual({
        "settings-flow-run_on_import": true,
      });
    });

    it("runs on import when the setting has no value yet", () => {
      renderPage({ flow: { run_on_import: undefined } });

      expect(
        summary().getByText("Runs on import, on schedule and on demand."),
      ).toBeInTheDocument();
    });

    it("explains import behavior and links the scheduler", async () => {
      renderPage();
      await open("When it runs");

      expect(
        screen.getByText(
          /searches online, translates and, if enabled, generates from audio/,
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Scheduler" })).toHaveAttribute(
        "href",
        "/settings/application/scheduler",
      );
    });
  });

  describe("address", () => {
    it.each([
      ["existing", "Existing subtitles"],
      ["search", "Search online"],
      ["translate", "Translate"],
      ["after", "After saving"],
      ["when", "When it runs"],
    ])("opens the %s step from the address", (step, name) => {
      openAt(step);
      renderPage();

      expect(
        editor().getByText(new RegExp(`Step \\d of \\d: ${name}`)),
      ).toBeInTheDocument();
    });

    it("shows the overview for an unknown step", () => {
      openAt("nope");
      renderPage();

      expect(screen.getByTestId("subtitle-flow-summary")).toBeInTheDocument();
      expect(screen.queryByTestId("flow-editor")).not.toBeInTheDocument();
    });

    it("keeps the address in step with the selection", async () => {
      renderPage();

      await open("Search online");
      expect(window.location.search).toBe("?step=search");

      await userEvent.click(screen.getByRole("button", { name: /^Next:/ }));
      expect(window.location.search).toBe("?step=translate");

      await userEvent.click(
        screen.getByRole("button", { name: "Back to flow" }),
      );
      expect(window.location.search).toBe("");
    });

    it("changes step without asking to discard staged changes", async () => {
      openAt("existing");
      renderPage();

      await flip("Count embedded subtitles");
      await userEvent.click(screen.getByRole("button", { name: /^Next:/ }));

      expect(screen.queryByText("Unsaved Changes")).not.toBeInTheDocument();
      expect(window.location.search).toBe("?step=search");
    });
  });

  describe("controls moved into the steps", () => {
    it("handles embedded subtitles in Existing subtitles", async () => {
      const mutate = vitest.fn();
      openAt("existing");
      renderPage({}, mutate);

      await flip("Ignore Embedded PGS Subtitles");
      await toggle("More settings");
      await flip("Enable .strm Support");
      expect(
        screen.getByRole("combobox", { name: "Embedded subtitles parser" }),
      ).toBeVisible();

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-general-ignore_pgs_subs": true,
        "settings-general-enable_strm_support": true,
      });
    });

    it("manages the subtitle providers in Search online", async () => {
      const mutate = vitest.fn();
      openAt("search");
      renderPage({}, mutate);

      await userEvent.click(
        within(screen.getByTestId("section-Enabled providers")).getByRole(
          "button",
          { name: "Add" },
        ),
      );
      const modal = within(await screen.findByRole("dialog"));
      await userEvent.click(
        modal.getByPlaceholderText("Click to Select a Provider"),
      );
      fireEvent.click(
        screen.getByRole("option", { hidden: true, name: /TVSubtitles/i }),
      );
      await userEvent.click(modal.getByRole("button", { name: "Enable" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-general-enabled_providers": [
          "opensubtitlescom",
          "podnapisi",
          "tvsubtitles",
        ],
      });
    });

    it("sets anti-captcha and provider options in Search online", async () => {
      const mutate = vitest.fn();
      openAt("search");
      renderPage({}, mutate);
      await toggle("More settings");

      await userEvent.click(
        screen.getByRole("combobox", {
          name: "Choose the anti-captcha provider you want to use",
        }),
      );
      fireEvent.click(
        screen.getByRole("option", { hidden: true, name: "Anti-Captcha" }),
      );
      await flip("Search enabled providers simultaneously");
      await flip("Disable All Providers HTTPS Certificate Validation");
      expect(
        screen.getByRole("heading", { name: "Metadata providers" }),
      ).toBeVisible();

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-general-anti_captcha_provider": "anti-captcha",
        "settings-general-multithreading": true,
        "settings-general-disable_all_providers_ssl_verify": true,
      });
    });

    it("names subtitle files in After saving", async () => {
      const mutate = vitest.fn();
      openAt("after");
      renderPage({}, mutate);

      expect(
        screen.getByRole("combobox", { name: "Subtitle Folder" }),
      ).toBeVisible();
      await toggle("More settings");
      await flip("Save Subtitles With M.49 Region Language Tags");

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-general-use_m49_language_tag": true,
      });
    });

    it("sets subtitle modifications in After saving", async () => {
      const mutate = vitest.fn();
      openAt("after");
      renderPage({}, mutate);

      await toggle("Sub-Zero subtitle content modifications");
      await flip("Remove Tags");

      expect(await savedSettings(mutate)).toMatchObject({
        "subzero-remove_tags": true,
      });
    });

    it("sets timing sync in After saving", async () => {
      const mutate = vitest.fn();
      openAt("after");
      renderPage({}, mutate);

      await toggle("Timing sync");
      await flip("Enable Automatic Subtitles Audio Synchronization");

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-subsync-use_subsync": false,
      });
    });

    it("keeps the post-processing command and its variables", async () => {
      const mutate = vitest.fn();
      openAt("after");
      renderPage({}, mutate);

      await toggle("Custom post-processing");
      await flip("Custom Post-Processing");
      await userEvent.type(
        screen.getByRole("textbox", { name: "Command" }),
        "run.sh",
      );
      const section = within(
        screen.getByTestId("section-Custom post-processing"),
      );
      commandOptions.forEach((option) => {
        expect(section.getByText(option.option)).toBeInTheDocument();
        expect(section.getAllByText(option.description).length).toBeGreaterThan(
          0,
        );
      });

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-general-use_postprocessing": true,
        "settings-general-postprocessing_cmd": "run.sh",
      });
    });

    it("sets upgrading in When it runs", async () => {
      const mutate = vitest.fn();
      openAt("when");
      renderPage({}, mutate);

      await flip("Upgrade previously downloaded subtitles");

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-general-upgrade_subs": true,
      });
    });

    it("sets on-demand translation in Translate", async () => {
      const mutate = vitest.fn();
      openAt("translate");
      renderPage({}, mutate);

      await toggle("More settings");
      await flip("Enable on-demand auto-translation (manual / API)");
      await flip("Preserve original format");

      expect(await savedSettings(mutate)).toMatchObject({
        "settings-translator-auto_translate_manual_enabled": true,
        "settings-translator-auto_translate_original_format": true,
      });
    });

    it.each(["wanted", "existing", "search", "translate", "after", "when"])(
      "shows no moved notice nor link to a removed page in %s",
      (step) => {
        openAt(step);
        const { container } = renderPage();

        expect(container).not.toHaveTextContent(/Moved to|Subtitles →/);
        expect(
          container.querySelector(
            'a[href^="/settings/providers"], a[href^="/settings/subtitles"]',
          ),
        ).toBeNull();
      },
    );
  });

  describe("onboarding anchors", () => {
    const flowSteps = onboardingSteps.filter(
      (step) => step.route === "/settings/subtitle-flow",
    );

    it("walks providers and subtitle files on this screen", () => {
      expect(flowSteps.map((step) => step.id)).toEqual([
        "providers",
        "subtitles",
      ]);
    });

    it.each(flowSteps)("finds the target of the $id step", (step) => {
      openAt(stepParts[step.id]);
      renderPage();

      expect(document.querySelector(step.target as string)).not.toBeNull();
    });
  });
});
