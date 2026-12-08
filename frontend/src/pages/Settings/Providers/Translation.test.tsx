import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mock, vi, vitest } from "vitest";
import {
  useLanguages,
  useSettingsMutation,
  useSystemSettings,
} from "@/apis/hooks";
import { customRender, screen } from "@/tests";
import SettingsProvidersTranslationView from "./Translation";

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
    useLanguages: vitest.fn(),
  };
});

const mockedUseSystemSettings = useSystemSettings as Mock;
const mockedUseSettingsMutation = useSettingsMutation as Mock;
const mockedUseLanguages = useLanguages as Mock;

const baseSettings = {
  general: {
    theme: "auto",
    instance_name: "Bazarr",
    postprocessing_cmd: "/scripts/global.sh {{subtitles}}",
  },
  translator: {
    translator_type: "gemini",
    gemini_keys: ["key1"],
    use_postprocessing: false,
    postprocessing_mode: "global",
    postprocessing_cmd: "",
    auto_translate_pairs: ["en:es"],
    auto_translate_manual_enabled: true,
    auto_translate_on_import: false,
    auto_translate_original_format: true,
  },
} as unknown as Settings;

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
    mutate: vi.fn(),
    isPending: false,
  });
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
  return customRender(<SettingsProvidersTranslationView />);
};

describe("SettingsProvidersTranslationView", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  it("renders the Translating, Automatic Translation, and Post-Translation Processing headers", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Translating" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Automatic Translation" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Post-Translation Processing" }),
    ).toBeInTheDocument();
  });

  it("should sanitize Gemini API keys when removing a chip", async () => {
    renderPage();

    const chipInput = screen.getByRole("combobox", {
      name: "Gemini API keys",
    });

    await userEvent.click(chipInput);
    await userEvent.keyboard("{Backspace}");

    expect(screen.queryByText("key1")).not.toBeInTheDocument();
  });

  it("should trim whitespace when adding a Gemini API key", async () => {
    renderPage();

    const chipInput = screen.getByRole("combobox", {
      name: "Gemini API keys",
    });

    await userEvent.type(chipInput, "  key2  ");
    await userEvent.keyboard("{Enter}");

    expect(screen.getByText("key2")).toBeInTheDocument();
  });

  it("allows independent manual and import triggers and adding/removing language pairs", async () => {
    renderPage({
      translator: {
        ...baseSettings.translator,
        auto_translate_pairs: [],
      },
    });

    const manualSwitch = screen.getByRole("switch", {
      name: /Enable On-Demand Auto-Translation/i,
    });
    const importSwitch = screen.getByRole("switch", {
      name: /Auto-Translate on Media Import/i,
    });

    expect(manualSwitch).toBeChecked();
    expect(importSwitch).not.toBeChecked();

    await userEvent.click(importSwitch);
    expect(importSwitch).toBeChecked();
    expect(manualSwitch).toBeChecked();

    const sourceInput = screen.getByPlaceholderText("Select source language");
    const targetInput = screen.getByPlaceholderText("Select target language");
    const addPairBtn = screen.getByRole("button", { name: /Add Pair/i });

    expect(addPairBtn).toBeDisabled();

    await userEvent.click(sourceInput);
    fireEvent.click(
      screen.getAllByRole("option", { hidden: true, name: "English (en)" })[0],
    );
    await userEvent.click(targetInput);
    fireEvent.click(
      screen.getAllByRole("option", { hidden: true, name: "Spanish (es)" })[1],
    );

    expect(addPairBtn).toBeEnabled();
    await userEvent.click(addPairBtn);

    expect(
      screen.getByRole("button", { name: "Remove pair en:es" }),
    ).toBeInTheDocument();

    const removeBtn = screen.getByRole("button", {
      name: "Remove pair en:es",
    });
    await userEvent.click(removeBtn);

    expect(
      screen.queryByRole("button", { name: "Remove pair en:es" }),
    ).not.toBeInTheDocument();
  });

  it("switches between global and custom post-translation command modes", async () => {
    renderPage({
      translator: {
        ...baseSettings.translator,
        use_postprocessing: true,
        postprocessing_mode: "global",
      },
    });

    expect(
      screen.getByText(/Reuses the global command configured under/i),
    ).toBeVisible();
    expect(
      screen.queryByRole("textbox", { name: "Post-Translation Command" }),
    ).not.toBeInTheDocument();

    const modeSelector = screen.getByLabelText("Command Source", {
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
      screen.getByRole("textbox", { name: "Post-Translation Command" }),
    ).toBeVisible();
    expect(screen.getByText("subtitles_language_code2")).toBeVisible();
  });
});
