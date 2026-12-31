import { notifications } from "@mantine/notifications";
import { fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mock, vi, vitest } from "vitest";
import {
  useLanguageProfiles,
  useLanguages,
  useOpenAICompatibleTranslatorTestMutation,
  useSettingsMutation,
  useSystemServices,
  useSystemSettings,
} from "@/apis/hooks";
import { Layout } from "@/pages/Settings/components";
import { customRender, screen } from "@/tests";
import { TranslateStep } from "./TranslateStep";

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
    useOpenAICompatibleTranslatorTestMutation: vitest.fn(),
    useLanguages: vitest.fn(),
    useLanguageProfiles: vitest.fn(),
  };
});

vi.mock("@/apis/hooks/system", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/apis/hooks/system")>()),
  useSystemServices: vitest.fn(),
}));

vi.mock("@mantine/notifications", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@mantine/notifications")>();
  return {
    ...actual,
    notifications: {
      ...actual.notifications,
      show: vitest.fn(),
    },
  };
});

const mockedUseSystemSettings = useSystemSettings as Mock;
const mockedUseSettingsMutation = useSettingsMutation as Mock;
const mockedUseOpenAICompatibleTranslatorTestMutation =
  useOpenAICompatibleTranslatorTestMutation as Mock;
const mockedNotificationsShow = notifications.show as Mock;
const mockedUseLanguages = useLanguages as Mock;
const mockedUseLanguageProfiles = useLanguageProfiles as Mock;
const mockedUseSystemServices = useSystemServices as Mock;

const baseSettings = {
  general: {
    theme: "auto",
    instance_name: "Bazarr",
    postprocessing_cmd: "/scripts/global.sh {{subtitles}}",
  },
  translator: {
    translator_type: "gemini",
    fallback_translators: [],
    gemini_keys: ["key1"],
    lingarr_url: "http://lingarr:9876",
    lingarr_token: "",
    lingarr_timeout: 1920,
    openai_base_url: "",
    openai_api_key: "",
    openai_model: "",
    openai_batch_size: 12,
    openai_timeout: 180,
    translate_fallback_enabled: false,
    translate_fallback_source_language: "en",
    libretranslate_url: "http://localhost:5000",
    libretranslate_api_key: "",
    libretranslate_batch_size: 50,
    use_postprocessing: false,
    postprocessing_mode: "global",
    postprocessing_cmd: "",
    auto_translate_pairs: ["en:es"],
    auto_translate_manual_enabled: true,
    auto_translate_original_format: true,
  },
} as unknown as Settings;

const openAISettings = {
  ...baseSettings,
  translator: {
    ...baseSettings.translator,
    translator_type: "openai_compatible",
    openai_base_url: "http://localhost:1234/v1",
    openai_model: "local-model",
    openai_api_key: "test-key",
    openai_timeout: 45,
  },
} as unknown as Settings;

const mockTestTranslator = vitest.fn();
const mutate = vitest.fn();

const settingsOf = (name: string) =>
  userEvent.click(screen.getByRole("button", { name: `Settings of ${name}` }));

const pick = async (label: string, option: string) => {
  await userEvent.click(screen.getByRole("combobox", { name: label }));
  const listbox = screen.getByRole("listbox", { hidden: true, name: label });
  fireEvent.click(
    within(listbox).getByRole("option", { hidden: true, name: option }),
  );
};

const addBackup = async (name: string) => {
  await pick("Add a backup service", name);
  await userEvent.click(screen.getByRole("button", { name: "Add as backup" }));
};

const save = async () => {
  await userEvent.click(screen.getByRole("button", { name: /save/i }));
  return mutate.mock.calls[0][0];
};

/** The services in the order they are shown. */
const order = () =>
  screen
    .getAllByRole("region", { name: /^\d+\. / })
    .map((region) => region.getAttribute("aria-label"));

const setupMocks = (overrides?: Partial<Settings>) => {
  mockedUseSystemSettings.mockReturnValue({
    data: {
      ...baseSettings,
      ...overrides,
      translator: {
        ...baseSettings.translator,
        ...(overrides?.translator ?? {}),
      },
    } as Settings,
    isLoading: false,
    isRefetching: false,
  });
  mockedUseSettingsMutation.mockReturnValue({
    mutate,
    isPending: false,
  });
  mockedUseOpenAICompatibleTranslatorTestMutation.mockReturnValue({
    mutateAsync: mockTestTranslator,
    isPending: false,
  });
  mockedUseLanguageProfiles.mockReturnValue({ data: [] });
  mockedUseLanguages.mockReturnValue({
    data: [
      { code2: "en", code3: "eng", name: "English", enabled: true },
      { code2: "es", code3: "spa", name: "Spanish", enabled: true },
      { code2: "fr", code3: "fra", name: "French", enabled: true },
    ],
  });
};

const renderPage = (overrides?: Partial<Settings>) => {
  setupMocks(overrides);
  return customRender(
    <Layout name="Subtitle flow">
      <TranslateStep />
    </Layout>,
  );
};

describe("TranslateStep", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
    mockedUseSystemServices.mockReturnValue({ data: [] });
  });

  it("asks from which languages and who translates, with the rest collapsed", async () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "From which languages" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Who translates" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Gemini translates it.")).toBeInTheDocument();
    expect(
      screen.queryByRole("slider", { name: "Score for translated subtitles" }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("section-toggle-More settings"));

    expect(
      screen.getByRole("slider", { name: "Score for translated subtitles" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Run command after translation" }),
    ).toBeInTheDocument();
  });

  it("should sanitize Gemini API keys when removing a chip", async () => {
    renderPage();
    await settingsOf("Gemini");

    const chipInput = screen.getByRole("combobox", {
      name: "Gemini API keys",
    });

    await userEvent.click(chipInput);
    await userEvent.keyboard("{Backspace}");

    expect(screen.queryByText("key1")).not.toBeInTheDocument();
  });

  it("should trim whitespace when adding a Gemini API key", async () => {
    renderPage();
    await settingsOf("Gemini");

    const chipInput = screen.getByRole("combobox", {
      name: "Gemini API keys",
    });

    await userEvent.type(chipInput, "  key2  ");
    await userEvent.keyboard("{Enter}");

    expect(screen.getByText("key2")).toBeInTheDocument();
  });

  it("tests the OpenAI-compatible translator with the current settings", async () => {
    mockTestTranslator.mockResolvedValueOnce({
      success: true,
      message: "Connection successful. Test translation: Bonjour",
    });
    renderPage(openAISettings);
    await settingsOf("OpenAI-compatible API");

    await userEvent.click(
      screen.getByRole("button", { name: "Test Connection" }),
    );

    expect(mockTestTranslator).toHaveBeenCalledWith({
      baseUrl: "http://localhost:1234/v1",
      model: "local-model",
      apiKey: "test-key",
      timeout: 45,
    });
    expect(mockedNotificationsShow).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Connection successful",
        message: "Connection successful. Test translation: Bonjour",
        color: "success",
      }),
    );
  });

  it("shows the endpoint error returned by the connection test", async () => {
    mockTestTranslator.mockResolvedValueOnce({
      success: false,
      message: "Authentication failed; check the API key",
    });
    renderPage(openAISettings);
    await settingsOf("OpenAI-compatible API");

    await userEvent.click(
      screen.getByRole("button", { name: "Test Connection" }),
    );

    expect(mockedNotificationsShow).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Connection failed",
        message: "Authentication failed; check the API key",
        color: "danger",
      }),
    );
  });

  it("disables the connection test when its URL or model is missing", async () => {
    renderPage({
      ...openAISettings,
      translator: {
        ...openAISettings.translator,
        openai_base_url: "",
      },
    } as Settings);
    await settingsOf("OpenAI-compatible API");

    expect(
      screen.getByRole("button", { name: "Test Connection" }),
    ).toBeDisabled();
  });

  it("groups the pairs by the language they produce and keeps their order", async () => {
    renderPage({
      translator: {
        ...baseSettings.translator,
        auto_translate_pairs: ["en:es", "es:fr"],
      },
    });
    const spanish = within(
      screen.getByRole("region", { name: "To get Spanish" }),
    );
    expect(
      screen.getByRole("region", { name: "To get French" }),
    ).toBeInTheDocument();
    expect(
      spanish.getByText("Looked for on disk, inside the video and online"),
    ).toBeInTheDocument();

    await pick("Language to translate Spanish from", "Any other language");
    await userEvent.click(
      screen.getByRole("button", { name: "Add language for Spanish" }),
    );
    expect(
      spanish.getByText(
        "Only if you already have it: on disk or inside the video",
      ),
    ).toBeInTheDocument();
    await pick("Language to translate Spanish from", "French");
    await userEvent.click(
      screen.getByRole("button", { name: "Add language for Spanish" }),
    );
    await userEvent.click(
      spanish.getByRole("button", { name: "Move French up" }),
    );
    await userEvent.click(
      spanish.getByRole("button", { name: "Remove English" }),
    );

    expect((await save())["settings-translator-auto_translate_pairs"]).toEqual([
      "es:fr",
      "fr:es",
      "auto:es",
    ]);
  });

  it("explains what happens without a language and offers more targets", async () => {
    renderPage();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove English" }),
    );
    expect(screen.getByText(/^No language chosen\./)).toBeInTheDocument();

    await pick("Translate into another language", "French");
    expect(
      screen.getByRole("region", { name: "To get French" }),
    ).toBeInTheDocument();
  });

  it("switches between global and custom post-translation command modes", async () => {
    renderPage({
      translator: {
        ...baseSettings.translator,
        use_postprocessing: true,
        postprocessing_mode: "global",
      },
    });

    await userEvent.click(screen.getByTestId("section-toggle-More settings"));
    expect(
      screen.getByText(/Reuses the global command configured under/i),
    ).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Command after translation" }),
    ).not.toBeInTheDocument();

    const modeSelector = screen.getByLabelText("Command source", {
      selector: "input",
    });
    await userEvent.click(modeSelector);
    fireEvent.click(
      screen.getByRole("option", {
        hidden: true,
        name: "Use Custom Post-Translation Command",
      }),
    );

    expect(
      screen.getByRole("textbox", { name: "Command after translation" }),
    ).toBeVisible();
    expect(screen.getByText("subtitles_language_code2")).toBeVisible();
  });

  it("orders, adds and removes translators in one list", async () => {
    renderPage({
      translator: {
        ...baseSettings.translator,
        translator_type: "lingarr",
        fallback_translators: ["google"],
      },
    });
    expect(order()).toEqual(["1. Lingarr", "2. Google Translate"]);
    expect(screen.getByText("If it fails, continue with")).toBeInTheDocument();
    expect(screen.getByText("If all fail")).toBeInTheDocument();

    await addBackup("Gemini");
    // The added one opens, ready to be set up
    expect(screen.getByRole("textbox", { name: "Gemini model" })).toBeVisible();

    const up = () => screen.getByRole("button", { name: "Move Gemini up" });
    await userEvent.click(up());
    expect(up()).toHaveFocus();
    await userEvent.click(up());
    expect(
      screen.getByRole("button", { name: "Move Gemini down" }),
    ).toHaveFocus();
    expect(order()).toEqual(["1. Gemini", "2. Lingarr", "3. Google Translate"]);

    await settingsOf("Lingarr");
    await userEvent.click(
      screen.getByRole("button", { name: "Remove from the list" }),
    );

    expect(await save()).toEqual({
      "settings-translator-translator_type": "gemini",
      "settings-translator-fallback_translators": ["google_translate"],
    });
  });

  it("does not let the last translator be removed", async () => {
    renderPage();
    expect(screen.getByText("If it fails")).toBeInTheDocument();
    await settingsOf("Gemini");

    expect(
      screen.getByRole("button", { name: "Remove from the list" }),
    ).toBeDisabled();
  });

  it("says which translators are ready, down or missing a setting", () => {
    mockedUseSystemServices.mockReturnValue({
      data: [
        {
          kind: "translator",
          name: "lingarr",
          status: "unavailable",
          reason: "HTTP 503",
        },
        { kind: "audio", name: "gemini", status: "unavailable" },
      ],
    });
    renderPage({
      translator: {
        ...baseSettings.translator,
        fallback_translators: ["lingarr", "openai_compatible"],
      },
    });
    const card = (name: string) => within(screen.getByRole("region", { name }));

    expect(card("1. Gemini").getByText("Ready")).toBeInTheDocument();
    expect(card("2. Lingarr").getByText("Unavailable")).toBeInTheDocument();
    expect(
      card("2. Lingarr").getByText("Last error: HTTP 503"),
    ).toBeInTheDocument();
    expect(
      card("3. OpenAI-compatible API").getByText("Missing: base URL and model"),
    ).toBeInTheDocument();
  });

  it.each([
    ["OpenAI-compatible API", "OpenAI-compatible base URL"],
    ["LibreTranslate", "LibreTranslate URL"],
    ["Lingarr", "Lingarr endpoint"],
  ])("shows the fields of %s once it is a backup", async (name, field) => {
    renderPage();
    expect(
      screen.queryByRole("textbox", { name: field }),
    ).not.toBeInTheDocument();

    await addBackup(name);

    expect(screen.getByRole("textbox", { name: field })).toBeVisible();
  });
});
