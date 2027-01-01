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
    useSystemServices: vitest.fn(() => ({ data: [] })),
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
      subzero_mods: ["common", "OCR_fixes"],
      use_postprocessing: false,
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
      obtain_order: ["existing", "search", "audio"],
      process_order: ["sync", "translate", "fixes"],
      sync_enabled: true,
      fixes_enabled: true,
      sync_wait_for: [],
      fixes_wait_for: [],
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

const block = (name: "Obtain" | "Process") =>
  within(summary().getByRole("region", { name: `${name} for Spanish` }));

const lines = (name: "Obtain" | "Process") =>
  block(name)
    .queryAllByRole("listitem")
    .map((li) => li.textContent);

const group = (name: "Obtain" | "Process") =>
  within(screen.getByRole("region", { name }));

const sentences = {
  existing: "Look for Spanish on disk and in embedded subtitles.",
  search:
    "Search 2 providers online for Spanish (minimum score 90% for episodes, 70% for movies).",
  rounds:
    "Second round, only if the first finds no Spanish: the same again, accepting English to translate from.",
  audio: "Generate from audio with Whisper at http://asr:9000.",
  sync: "Sync the timing of the source subtitle, before Translate (every download, and always subtitles generated from audio).",
  translate:
    "Translate into Spanish from English with Google Translate, only if Spanish is still missing. If it fails, the flow of this subtitle ends there.",
  fixes: "Apply 2 modifications to the translated file.",
};

describe("SettingsSubtitleFlowView", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  describe("step list", () => {
    it("shows Obtain and Process as groups with their steps numbered from 1", () => {
      renderPage();

      expect(stepIds()).toEqual([
        "wanted",
        "existing",
        "search",
        "audio",
        "sync",
        "translate",
        "fixes",
        "after",
        "when",
      ]);
      for (const [name, ids] of [
        ["Obtain", ["existing", "search", "audio"]],
        ["Process", ["sync", "translate", "fixes"]],
      ] as const) {
        ids.forEach((id, index) => {
          expect(
            group(name).getByTestId(`flow-step-${id}`),
          ).toBeInTheDocument();
          expect(card(id).getByText(String(index + 1))).toBeInTheDocument();
        });
      }
    });

    it("lists each group in its stored order", () => {
      renderPage({
        flow: {
          obtain_order: ["audio", "existing", "search"],
          process_order: ["fixes", "translate", "sync"],
        },
      });

      expect(stepIds().slice(1, 7)).toEqual([
        "audio",
        "existing",
        "search",
        "fixes",
        "translate",
        "sync",
      ]);
    });

    it("summarizes what each part has configured", () => {
      renderPage({ flow: { audio_enabled: false } });

      expect(card("wanted").getByText("Spanish")).toBeInTheDocument();
      expect(
        card("translate").getByText("From English with Google Translate"),
      ).toBeInTheDocument();
      expect(
        card("sync").getByText("Adjusts the source subtitle, before Translate"),
      ).toBeInTheDocument();
      expect(card("fixes").getByText("2 modifications")).toBeInTheDocument();
      expect(
        card("after").getByText("File names, custom command off"),
      ).toBeInTheDocument();
      // The summary of the step and the label of its switch.
      expect(card("audio").getAllByText("Off")).toHaveLength(2);
    });

    it("moves a step inside its group and posts that group's order", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await userEvent.click(
        screen.getByRole("button", { name: "Move Search online down" }),
      );

      expect(stepIds().slice(1, 4)).toEqual(["existing", "audio", "search"]);
      const sent = await save(mutate);
      expect(sent).toEqual({
        "settings-flow-obtain_order": ["existing", "audio", "search"],
      });
    });

    it("moves a Process step and posts only the Process order", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await userEvent.click(
        screen.getByRole("button", { name: "Move Fixes up" }),
      );

      expect(await save(mutate)).toEqual({
        "settings-flow-process_order": ["sync", "fixes", "translate"],
      });
    });

    it.each([
      "Move Existing subtitles up",
      "Move Generate from audio down",
      "Move Timing sync up",
      "Move Fixes down",
    ])("cannot take a step across groups with %s", (name) => {
      renderPage();

      expect(screen.getByRole("button", { name })).toBeDisabled();
    });

    it.each([
      ["existing", "Existing subtitles"],
      ["search", "Search online"],
      ["audio", "Generate from audio"],
      ["sync", "Timing sync"],
      ["translate", "Translate"],
      ["fixes", "Fixes"],
    ])("switches the %s step off and on", async (step, name) => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await flip(`Use ${name}`);
      expect(card(step).getByText("Does not run")).toBeInTheDocument();
      const sent = await save(mutate);

      expect(sent[`settings-flow-${step}_enabled`]).toBe(false);
      expect(sent).not.toHaveProperty("settings-flow-order");
      expect(sent).not.toHaveProperty("settings-subsync-use_subsync");
      expect(sent).not.toHaveProperty("settings-general-use_whisper_fallback");

      await flip(`Use ${name}`);
      expect(screen.getByRole("button", { name: /^Save/ })).toBeDisabled();
    });

    it.each([
      ["existing", "Existing subtitles"],
      ["search", "Search online"],
      ["audio", "Generate from audio"],
    ])("posts and counts one change for the %s switch", async (step, name) => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await flip(`Use ${name}`);

      expect(
        screen.getByRole("button", { name: /^Save/ }),
      ).toHaveAccessibleName("Save 1");
      expect(await save(mutate)).toEqual({
        [`settings-flow-${step}_enabled`]: false,
      });
    });

    it("says what each step waits for", () => {
      renderPage({ flow: { audio_wait_for: ["search"] } });

      expect(card("existing").getByText("Runs first")).toBeInTheDocument();
      expect(card("search").getByText("Follows the order")).toBeInTheDocument();
      expect(
        card("audio").getByText("Waits for Search online"),
      ).toBeInTheDocument();
      expect(card("sync").getByText("Starts after Obtain")).toBeInTheDocument();
      expect(
        card("translate").getByText("Waits for Timing sync"),
      ).toBeInTheDocument();
    });

    it("has no switch for the retired classic mode", () => {
      renderPage({ translator: { use_subtitle_pipeline: false } });

      expect(
        screen.queryByRole("switch", { name: "Use subtitle flow" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/classic/i)).not.toBeInTheDocument();
      expect(block("Obtain").getByText(sentences.search)).toBeInTheDocument();
    });
  });

  describe("wait-for options", () => {
    const waitGroup = () =>
      editor().queryByRole("group", {
        name: "Do not start until these have finished",
      });
    const options = () =>
      within(waitGroup() as HTMLElement)
        .getAllByRole("checkbox")
        .map((box) => box.getAttribute("value"));

    it.each(["Existing subtitles", "Timing sync"])(
      "are hidden for %s, the first step of its group",
      async (name) => {
        renderPage();

        await open(name);

        expect(waitGroup()).not.toBeInTheDocument();
      },
    );

    it.each([
      ["Existing subtitles", "Search online", "search"],
      ["Timing sync", "Translate", "translate"],
    ])(
      "are hidden for whichever step becomes first when %s is off",
      async (off, next, id) => {
        renderPage();

        await flip(`Use ${off}`);
        await open(next);

        expect(waitGroup()).not.toBeInTheDocument();
        expect(card(id).queryByText(/^Waits for/)).not.toBeInTheDocument();
      },
    );

    it.each([
      ["Search online", ["existing", "audio"]],
      ["Fixes", ["sync", "translate"]],
    ])("offer %s only steps of its own group", async (name, ids) => {
      renderPage();

      await open(name);

      expect(options()).toEqual(ids);
    });

    it("stage the chosen list", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await open("Translate");
      await toggle("More settings");
      expect(
        editor().getByRole("checkbox", { name: "Timing sync" }),
      ).toBeChecked();
      await userEvent.click(editor().getByRole("checkbox", { name: "Fixes" }));

      expect((await save(mutate))["settings-flow-translate_wait_for"]).toEqual([
        "sync",
        "fixes",
      ]);
    });

    it("stage an empty list when nothing is selected", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await open("Translate");
      await toggle("More settings");
      await userEvent.click(
        editor().getByRole("checkbox", { name: "Timing sync" }),
      );

      expect((await save(mutate))["settings-flow-translate_wait_for"]).toEqual(
        [],
      );
    });

    it("drop stored steps of the other group", async () => {
      const mutate = vitest.fn();
      renderPage({ flow: { translate_wait_for: ["search", "sync"] } }, mutate);

      expect(
        card("translate").getByText("Waits for Timing sync"),
      ).toBeInTheDocument();
      await open("Translate");
      await toggle("More settings");
      await userEvent.click(editor().getByRole("checkbox", { name: "Fixes" }));

      expect((await save(mutate))["settings-flow-translate_wait_for"]).toEqual([
        "sync",
        "fixes",
      ]);
    });

    it("post only the dependency of an Obtain step", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);

      await open("Generate from audio");
      await toggle("More settings");
      await userEvent.click(
        editor().getByRole("checkbox", { name: "Search online" }),
      );

      expect(await save(mutate)).toEqual({
        "settings-flow-audio_wait_for": ["search"],
      });
    });
  });

  describe("overview", () => {
    it("describes the default flow as an Obtain and a Process block", () => {
      renderPage();

      expect(
        summary().getByText("For a missing Spanish subtitle"),
      ).toBeInTheDocument();
      expect(lines("Obtain")).toEqual([
        sentences.existing,
        sentences.search,
        sentences.rounds,
        sentences.audio,
      ]);
      expect(lines("Process")).toEqual([
        sentences.sync,
        `${sentences.translate} Waits for Timing sync to finish.`,
        sentences.fixes,
      ]);
      expect(
        block("Obtain").getByText(
          "Obtain ends at the first step that gets a subtitle.",
        ),
      ).toBeInTheDocument();
      expect(
        block("Process").getByText(
          "Every step that is on runs, in this order.",
        ),
      ).toBeInTheDocument();
      expect(summary().getByText(/Save as Movie\.es/)).toBeInTheDocument();
      expect(
        summary().getByText(
          "On import is off. Runs on schedule and on demand.",
        ),
      ).toBeInTheDocument();
    });

    it("says sync adjusts the translated file when it runs after Translate", () => {
      renderPage({
        flow: {
          process_order: ["translate", "sync", "fixes"],
          translate_wait_for: [],
        },
      });

      expect(lines("Process")[1]).toBe(
        "Sync the timing of the translated file, after Translate (every download, and always subtitles generated from audio).",
      );
      expect(
        card("sync").getByText("Adjusts the translated file, after Translate"),
      ).toBeInTheDocument();
    });

    it("follows the effective order of each group", () => {
      renderPage({
        flow: { search_wait_for: ["audio"], translate_wait_for: ["fixes"] },
      });

      // Audio splits the steps around it, each side with its own rounds.
      expect(lines("Obtain")).toEqual([
        sentences.existing,
        sentences.rounds,
        sentences.audio,
        `${sentences.search} Waits for Generate from audio to finish.`,
        sentences.rounds,
      ]);
      expect(lines("Process")[1]).toBe(
        "Apply 2 modifications to the source subtitle.",
      );
    });

    it("has one round and no translation with Translate off", () => {
      renderPage({ flow: { translate_enabled: false } });

      expect(lines("Obtain")).toEqual([
        sentences.existing,
        sentences.search,
        "Generate from audio with Whisper at http://asr:9000, kept only if the audio is in Spanish.",
      ]);
      expect(lines("Process")).toEqual([
        "Sync the timing of the obtained subtitle (every download, and always subtitles generated from audio).",
        "Apply 2 modifications to the obtained subtitle.",
      ]);
    });

    it("runs audio before both rounds when it is first", () => {
      renderPage({ flow: { obtain_order: ["audio", "existing", "search"] } });

      expect(lines("Obtain")).toEqual([
        sentences.audio,
        sentences.existing,
        sentences.search,
        sentences.rounds,
      ]);
    });

    it("omits disabled steps and updates from staged values", async () => {
      renderPage();

      await flip("Use Generate from audio");

      expect(lines("Obtain")).toHaveLength(3);
      expect(
        summary().queryByText(/Generate from audio with/),
      ).not.toBeInTheDocument();
    });

    it("counts the staged modifications", async () => {
      renderPage();
      await open("Fixes");
      await toggle("Sub-Zero subtitle content modifications");
      await flip("Remove Tags");
      await userEvent.click(
        screen.getByRole("button", { name: "Back to flow" }),
      );

      expect(lines("Process")[2]).toBe(
        "Apply 3 modifications to the translated file.",
      );
    });

    it("says Process changes nothing when every step is off", () => {
      renderPage({
        flow: {
          sync_enabled: false,
          translate_enabled: false,
          fixes_enabled: false,
        },
      });

      expect(lines("Process")).toEqual([]);
      expect(
        block("Process").getByText("The subtitle is saved as it was obtained."),
      ).toBeInTheDocument();
    });

    it("names Groq and its backup", () => {
      renderPage({
        whisperai: { engines: ["groq", "local"], groq_api_key: "k" },
      });

      expect(
        summary().getByText(
          "Generate from audio with Groq (whisper-large-v3-turbo) → Whisper at http://asr:9000.",
        ),
      ).toBeInTheDocument();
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
        summary().getByText("Save as Movie.es.srt (downloaded)."),
      ).toBeInTheDocument();
    });

    it("names translated and generated files when those steps are on", () => {
      renderPage();

      expect(
        summary().getByText(
          "Save as Movie.es.srt (downloaded), Movie.Translated.es.srt (translated) or Movie.Whisper.en.srt (generated, named after the audio language).",
        ),
      ).toBeInTheDocument();
    });

    it("says so when no step produces a file", () => {
      renderPage({
        flow: {
          search_enabled: false,
          translate_enabled: false,
          audio_enabled: false,
        },
      });

      expect(
        summary().getByText("No step produces a new file."),
      ).toBeInTheDocument();
      expect(summary().queryByText(/Save as/)).not.toBeInTheDocument();
    });
  });

  describe("warnings", () => {
    const expectWarning = (step: string, message: string | RegExp) => {
      expect(screen.getAllByText(message)).toHaveLength(1);
      expect(summary().getByText(message)).toBeInTheDocument();
      expect(
        card(step).getByRole("img", { name: message }),
      ).toBeInTheDocument();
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
        flow: { translate_wait_for: ["fixes"], fixes_wait_for: ["translate"] },
      });

      const message =
        "Translate and Fixes wait for each other. Saving will be refused.";
      expectWarning("translate", message);
      expectWarning("fixes", message);
      expect(summary().queryByText(/placed after it/)).not.toBeInTheDocument();
    });

    it("has no dependency or Translate warning on a healthy flow", () => {
      renderPage();

      expect(screen.queryByText(/wait for each other/)).not.toBeInTheDocument();
      expect(screen.queryByText(/waits for/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Translate is off/)).not.toBeInTheDocument();
    });

    it("warns that there is no second round when Translate is off", () => {
      renderPage({ flow: { translate_enabled: false } });

      const message =
        "Translate is off: there is no second round, so only a subtitle in the wanted language is used. Generate from audio helps only when the audio is in that language.";
      expectWarning("translate", message);
      expectWarning("audio", message);
    });

    it("leaves audio out of that warning when audio is off", () => {
      renderPage({
        flow: { translate_enabled: false, audio_enabled: false },
      });

      expectWarning(
        "translate",
        "Translate is off: there is no second round, so only a subtitle in the wanted language is used.",
      );
    });

    it("warns when Groq is selected without a key", () => {
      renderPage({ whisperai: { engines: ["groq"], groq_api_key: "" } });

      expectWarning("audio", /Groq is in the list but has no API key/);
    });

    it("warns when Whisper is on without an endpoint", () => {
      renderPage({ whisperai: { endpoint: "" } });

      expectWarning(
        "audio",
        /Local Whisper is in the list but has no endpoint/,
      );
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

    it("walks the editors group by group and ends in the review", async () => {
      renderPage({
        flow: { obtain_order: ["search", "existing", "audio"] },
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
        "Generate from audio",
        "Timing sync",
        "Translate",
        "Fixes",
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
      await userEvent.click(
        screen.getByRole("button", { name: "Settings of Local Whisper" }),
      );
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
    });

    it("shows the fields of the audio engine that is opened, and only those", async () => {
      renderPage({
        whisperai: {
          engines: ["groq", "antigravity"],
          groq_api_key: "gsk_secret",
          groq_model: "whisper-large-v3",
          antigravity_model: "gemini-helium-high",
        },
      });
      await open("Generate from audio");
      expect(screen.queryByLabelText("Groq API key")).not.toBeInTheDocument();

      await userEvent.click(
        screen.getByRole("button", { name: "Settings of Groq" }),
      );
      const key = screen.getByLabelText("Groq API key");
      expect(key).toHaveAttribute("type", "password");
      expect(key).toHaveValue("gsk_secret");
      expect(screen.getByRole("combobox", { name: "Groq model" })).toHaveValue(
        "whisper-large-v3 (most accurate)",
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Settings of Antigravity" }),
      );
      expect(
        screen.getByRole("combobox", { name: "Antigravity model" }),
      ).toHaveValue("Gemini Helium (High)");
      expect(screen.queryByLabelText("Groq API key")).not.toBeInTheDocument();
    });

    it("saves the audio engines in the order they are listed", async () => {
      const mutate = vitest.fn();
      renderPage({ whisperai: { engines: ["antigravity", "local"] } }, mutate);
      await open("Generate from audio");

      await userEvent.click(
        screen.getByRole("combobox", { name: "Add a backup service" }),
      );
      fireEvent.click(
        screen.getByRole("option", { hidden: true, name: "Groq" }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Add as backup" }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Move Groq up" }),
      );

      expect(await save(mutate)).toEqual({
        "settings-whisperai-engines": ["antigravity", "groq", "local"],
      });
    });

    it("says what is written and in which language", async () => {
      renderPage();
      await open("Generate from audio");

      expect(
        screen.getByText(/Always in the language that is spoken/),
      ).toBeInTheDocument();
      expect(screen.getByText("Subtitle in Spanish")).toBeInTheDocument();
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

    it("keeps log level and file name under a collapsed section", async () => {
      renderPage();
      await open("Generate from audio");

      const toggle = screen.getByTestId("section-toggle-More settings");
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
        screen.getByRole("button", { name: "Settings of Local Whisper" }),
      );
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

    it("stages Extract on import on its own", async () => {
      const mutate = vitest.fn();
      renderPage({}, mutate);
      await open("When it runs");
      const extract = screen.getByRole("switch", { name: "Extract on import" });
      expect(extract).not.toBeChecked();

      await userEvent.click(extract);

      expect(await save(mutate)).toEqual({
        "settings-flow-extract_on_import": true,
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
          /it obtains one \(on disk, online or from audio\) and then processes it/,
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
      ["audio", "Generate from audio"],
      ["sync", "Timing sync"],
      ["fixes", "Fixes"],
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
      expect(window.location.search).toBe("?step=audio");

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

    it("sets subtitle modifications in Fixes", async () => {
      const mutate = vitest.fn();
      openAt("fixes");
      renderPage({}, mutate);

      await toggle("Sub-Zero subtitle content modifications");
      await flip("Remove Tags");

      expect(await savedSettings(mutate)).toMatchObject({
        "subzero-remove_tags": true,
      });
    });

    it("sets timing sync and its thresholds in Timing sync", async () => {
      const mutate = vitest.fn();
      openAt("sync");
      renderPage({}, mutate);

      expect(
        editor().getByText(/always synced, whatever the threshold/),
      ).toBeInTheDocument();
      await toggle("Timing sync");
      await flip("Series Score Threshold For Audio Sync");
      await flip("Movies Score Threshold For Audio Sync");

      expect(await savedSettings(mutate)).toEqual({
        "settings-subsync-use_subsync_threshold": true,
        "settings-subsync-use_subsync_movie_threshold": true,
      });
    });

    it("switches the automatic sync with the step alone", async () => {
      openAt("sync");
      renderPage();

      await toggle("Timing sync");

      expect(
        editor().queryByRole("checkbox", {
          name: /Automatic Subtitles Audio Synchronization/,
        }),
      ).not.toBeInTheDocument();
      expect(
        editor().queryByRole("switch", {
          name: /Automatic Subtitles Audio Synchronization/,
        }),
      ).not.toBeInTheDocument();
    });

    it.each([true, false])(
      "shows the thresholds when the step is on, whatever the older setting (on: %s)",
      async (enabled) => {
        openAt("sync");
        renderPage({
          flow: { sync_enabled: enabled },
          subsync: { use_subsync: !enabled },
        });

        await toggle("Timing sync");

        for (const name of [
          "Series Score Threshold For Audio Sync",
          "Movies Score Threshold For Audio Sync",
        ]) {
          const control = editor().getByRole("switch", {
            name,
            hidden: true,
          });
          if (enabled) {
            expect(control).toBeVisible();
          } else {
            expect(control).not.toBeVisible();
          }
        }
      },
    );

    it("shows the thresholds as soon as the step is switched on", async () => {
      openAt("sync");
      renderPage({
        flow: { sync_enabled: false },
        subsync: { use_subsync: false },
      });

      await toggle("Timing sync");
      await flip("Use Timing sync");

      expect(
        editor().getByRole("switch", {
          name: "Series Score Threshold For Audio Sync",
        }),
      ).toBeVisible();
    });

    it("leaves only file naming and the command in After saving", () => {
      openAt("after");
      renderPage();

      expect(
        editor().getByRole("combobox", { name: "Subtitle Folder" }),
      ).toBeInTheDocument();
      expect(
        editor().getByTestId("section-toggle-Custom post-processing"),
      ).toBeInTheDocument();
      expect(
        editor().queryByTestId("section-toggle-Timing sync"),
      ).not.toBeInTheDocument();
      expect(
        editor().queryByTestId(
          "section-toggle-Sub-Zero subtitle content modifications",
        ),
      ).not.toBeInTheDocument();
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

    it.each([
      "wanted",
      "existing",
      "search",
      "audio",
      "sync",
      "translate",
      "fixes",
      "after",
      "when",
    ])("shows no moved notice nor link to a removed page in %s", (step) => {
      openAt(step);
      const { container } = renderPage();

      expect(container).not.toHaveTextContent(/Moved to|Subtitles →/);
      expect(
        container.querySelector(
          'a[href^="/settings/providers"], a[href^="/settings/subtitles"]',
        ),
      ).toBeNull();
    });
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

describe("Subtitle flow warnings and sync text", () => {
  const off =
    "Translate is off: there is no second round, so only a subtitle in the wanted language is used. Generate from audio helps only when the audio is in that language.";

  it.each(["translate", "audio"])(
    "says it once, in the open %s editor, and marks the steps",
    (step) => {
      openAt(step);
      renderPage({ flow: { translate_enabled: false } });

      // The summary is not on screen while an editor is open, so the editor
      // of a step the warning is about carries its text.
      expect(screen.getAllByText(off)).toHaveLength(1);
      expect(
        within(screen.getByTestId("flow-editor")).getByText(off),
      ).toBeInTheDocument();
      expect(
        card("translate").getByRole("img", { name: off }),
      ).toBeInTheDocument();
      expect(card("audio").getByRole("img", { name: off })).toBeInTheDocument();
    },
  );

  it.each([
    [false, false, "Every download is synced"],
    [
      true,
      false,
      "Synced: downloads scoring below 80% for series, and every movie download",
    ],
    [
      false,
      true,
      "Synced: every series download, and movie downloads scoring below 60%",
    ],
    [
      true,
      true,
      "Synced: downloads scoring below 80% for series and 60% for movies",
    ],
  ])(
    "says in the Sync editor which downloads are synced (%s, %s)",
    (series, movies, text) => {
      openAt("sync");
      renderPage({
        subsync: {
          use_subsync_threshold: series,
          subsync_threshold: 80,
          use_subsync_movie_threshold: movies,
          subsync_movie_threshold: 60,
        },
      });

      expect(editor().getByText(new RegExp(`^${text}`))).toBeInTheDocument();
    },
  );
});
