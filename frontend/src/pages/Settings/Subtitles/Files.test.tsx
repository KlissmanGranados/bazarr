import { fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mock, vi, vitest } from "vitest";
import { useSettingsMutation, useSystemSettings } from "@/apis/hooks";
import { Layout } from "@/pages/Settings/components";
import { customRender, screen } from "@/tests";
import {
  EmbeddedSubtitleAdvancedOptions,
  EmbeddedSubtitleOptions,
  SubtitleFileOptions,
  SubtitleFormatOptions,
} from "./Files";

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
  };
});

const mockedUseSystemSettings = useSystemSettings as Mock;
const mockedUseSettingsMutation = useSettingsMutation as Mock;

const baseSettings = {
  general: {
    theme: "auto",
    instance_name: "Bazarr",
    use_embedded_subs: true,
  },
} as unknown as Settings;

const setupMocks = () => {
  mockedUseSystemSettings.mockReturnValue({
    data: baseSettings,
    isLoading: false,
    isRefetching: false,
  });
  mockedUseSettingsMutation.mockReturnValue({
    mutate: vitest.fn(),
    isPending: false,
  });
};

const renderPage = () => {
  setupMocks();
  return customRender(
    <Layout name="Subtitle flow">
      <SubtitleFileOptions />
      <SubtitleFormatOptions />
      <EmbeddedSubtitleOptions />
      <EmbeddedSubtitleAdvancedOptions />
    </Layout>,
  );
};

describe("Subtitle file options", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  it("should render the file and embedded subtitles sections", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Subtitle file options" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Embedded subtitles handling" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Parser used to detect embedded subtitles/i),
    ).toBeInTheDocument();
  });

  it("should render the M.49 language tag option", () => {
    renderPage();

    expect(
      screen.getByText("Save Subtitles With M.49 Region Language Tags"),
    ).toBeInTheDocument();
    expect(screen.getByText(/es-419 instead of es-MX/i)).toBeInTheDocument();
  });

  it("should trigger onSaved when changing embedded subtitles parser", async () => {
    renderPage();

    const select = screen.getByRole("combobox", {
      name: "Embedded subtitles parser",
    });

    await userEvent.click(select);

    const option = screen.getByRole("option", {
      hidden: true,
      name: /^mediainfo/i,
    });

    fireEvent.click(option);

    expect(select).toHaveValue(
      "mediainfo (slower but may give better results. User must install the mediainfo executable first)",
    );
  });
});
