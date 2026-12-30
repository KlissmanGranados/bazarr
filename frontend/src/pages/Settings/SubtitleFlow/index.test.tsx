import { fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mock, vi, vitest } from "vitest";
import api from "@/apis/raw";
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

vi.mock("@/apis/hooks/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks/system")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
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
      use_subtitle_pipeline: true,
      translator_type: "google_translate",
      fallback_translators: [],
      auto_translate_pairs: ["en:es"],
      auto_translate_on_import: false,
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

const summary = () => within(screen.getByTestId("subtitle-flow-summary"));

describe("SettingsSubtitleFlowView", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  it("renders the six steps in order", () => {
    renderPage();

    const headings = screen
      .getAllByRole("heading", { level: 4 })
      .map((h) => h.textContent)
      .filter((t) => /^\d\./.test(t ?? ""));

    expect(headings).toEqual([
      "1. What is wanted",
      "2. Already have it",
      "3. Search online",
      "4. Translate",
      "5. Generate from audio",
      "6. When it runs",
    ]);
  });

  it("binds the main switch to translator.use_subtitle_pipeline", async () => {
    const mutate = vitest.fn();
    renderPage({}, mutate);

    const toggle = screen.getByRole("switch", { name: "Use subtitle flow" });
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);
    expect(toggle).not.toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(mutate.mock.calls[0][0]).toMatchObject({
      "settings-translator-use_subtitle_pipeline": false,
    });
  });

  it("links the profiles summary to Languages → Profiles", () => {
    renderPage();

    expect(screen.getByText("Spanish only")).toBeInTheDocument();
    expect(screen.getByText("Default for new series")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Edit language profiles" }),
    ).toHaveAttribute("href", "/settings/languages/profiles");
  });

  it("shows enabled providers as chips with a link to Providers", () => {
    renderPage();

    expect(screen.getByText("OpenSubtitles.com")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Manage providers" }),
    ).toHaveAttribute("href", "/settings/providers/subtitles");
  });

  it("labels the search controls and shows scores as percentages", () => {
    renderPage();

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

    const delay = screen.getByRole("combobox", {
      name: "Start skipping searches after",
    });
    await userEvent.click(delay);
    fireEvent.click(
      screen.getAllByRole("option", { hidden: true, name: "3 weeks" })[0],
    );
    expect(delay).toHaveValue("3 weeks");

    const delta = screen.getByRole("combobox", { name: "Search again after" });
    await userEvent.click(delta);
    fireEvent.click(
      screen.getAllByRole("option", { hidden: true, name: "3 days" })[0],
    );
    expect(delta).toHaveValue("3 days");
  });

  it("binds the Whisper fields to whisperai.* and use_whisper_fallback", () => {
    renderPage({ whisperai: { response: 7, timeout: 1800 } });

    expect(
      screen.getByRole("switch", {
        name: "Generate from audio when nothing else is found",
      }),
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

  it("binds the engine select to whisperai.engine and hides Groq fields for local", () => {
    renderPage({ whisperai: { engine: "local" } });

    expect(screen.getByRole("combobox", { name: "Engine" })).toHaveValue(
      "Local Whisper",
    );
    expect(screen.getByLabelText("Groq API key")).not.toBeVisible();
  });

  it("shows the Groq key (password) and model when the engine is groq", () => {
    renderPage({
      whisperai: {
        engine: "groq",
        groq_api_key: "gsk_secret",
        groq_model: "whisper-large-v3",
      },
    });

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

  it("shows the Antigravity model only when that engine is selected", () => {
    renderPage({
      whisperai: {
        engine: "antigravity",
        antigravity_model: "gemini-helium-high",
      },
    });

    expect(screen.getByRole("combobox", { name: "Engine" })).toHaveValue(
      "Antigravity (cloud)",
    );
    expect(
      screen.getByRole("combobox", { name: "Antigravity model" }),
    ).toHaveValue("Gemini Helium (High)");
    expect(screen.getByLabelText("Groq API key")).not.toBeVisible();
  });

  it("uses the audio-language wording", () => {
    renderPage();

    expect(
      screen.getByText(/writes what is spoken, in the audio's language/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/written in English/)).not.toBeInTheDocument();
  });

  it("does not render the retired per-media Whisper switches", () => {
    renderPage();

    expect(
      screen.queryByRole("switch", { name: /single series/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("switch", { name: /triggered by imports/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps log level and file name under a collapsed Advanced section", async () => {
    renderPage();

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

    const section = within(
      screen.getByTestId("section-5. Generate from audio"),
    );
    await userEvent.click(
      section.getByRole("button", { name: "Test Connection" }),
    );

    expect(test).toHaveBeenCalledWith("http", "asr:9000/");
  });

  it("explains import behavior with the subtitle flow on", () => {
    renderPage();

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

  describe("summary panel", () => {
    it("describes what happens for a missing language", () => {
      renderPage();

      const panel = summary();
      expect(
        panel.getByText("For a missing Spanish subtitle, Bazarr will:"),
      ).toBeInTheDocument();
      expect(
        panel.getByText(
          "Search 2 providers (minimum score 90% for episodes, 70% for movies).",
        ),
      ).toBeInTheDocument();
      expect(
        panel.getByText("Translate from English with Google Translate."),
      ).toBeInTheDocument();
      expect(
        panel.getByText("Generate from audio with Whisper at http://asr:9000."),
      ).toBeInTheDocument();
      expect(panel.getByText(/Save as \.es/)).toBeInTheDocument();
    });

    it("shows the classic behavior when the flow is off", () => {
      renderPage({ translator: { use_subtitle_pipeline: false } });

      const panel = summary();
      expect(
        panel.getByText("The subtitle flow is off. Classic behavior:"),
      ).toBeInTheDocument();
      expect(
        panel.queryByText(/For a missing Spanish subtitle/),
      ).not.toBeInTheDocument();
    });

    it("updates from staged values before saving", async () => {
      renderPage();

      await userEvent.click(
        screen.getByRole("switch", {
          name: "Generate from audio when nothing else is found",
        }),
      );

      expect(
        summary().getByText("Generate from audio: skipped, it is turned off."),
      ).toBeInTheDocument();
    });

    it("names Groq and the fallback in the summary", () => {
      renderPage({ whisperai: { engine: "groq", groq_api_key: "k" } });

      expect(
        summary().getByText(
          "Generate from audio with Groq (whisper-large-v3-turbo), falling back to Whisper at http://asr:9000.",
        ),
      ).toBeInTheDocument();
    });

    it("warns when Groq is selected without a key", () => {
      renderPage({ whisperai: { engine: "groq", groq_api_key: "" } });

      expect(
        summary().getByText("Groq is selected but has no API key."),
      ).toBeInTheDocument();
    });

    it("warns when Whisper is on without an endpoint", () => {
      renderPage({ whisperai: { endpoint: "" } });

      expect(
        summary().getByText(/Local Whisper is selected but has no endpoint/),
      ).toBeInTheDocument();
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

      const panel = summary();
      expect(
        panel.getByText(
          "Lingarr is in the translator chain but has no endpoint.",
        ),
      ).toBeInTheDocument();
      expect(
        panel.getByText(
          "Gemini is in the translator chain but has no API key.",
        ),
      ).toBeInTheDocument();
    });

    it("warns when a wanted language has no pair", () => {
      renderPage({ translator: { auto_translate_pairs: ["en:fr"] } });

      expect(
        summary().getByText(/no pair translates into Spanish/),
      ).toBeInTheDocument();
    });

    it("warns when only auto sources are configured", () => {
      renderPage({ translator: { auto_translate_pairs: ["auto:es"] } });

      expect(
        summary().getByText(
          "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
        ),
      ).toBeInTheDocument();
    });
  });
});
