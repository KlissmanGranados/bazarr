import { Mock, vi, vitest } from "vitest";
import { useSettingsMutation, useSystemSettings } from "@/apis/hooks";
import { customRender, screen } from "@/tests";
import SettingsProvidersTranslationView from "./Translation";

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
  };
});

describe("SettingsProvidersTranslationView", () => {
  beforeEach(() => {
    (useSystemSettings as Mock).mockReturnValue({
      data: {
        general: { theme: "auto", instance_name: "Bazarr" },
        translator: {
          auto_translate_manual_enabled: true,
          auto_translate_original_format: false,
        },
      } as unknown as Settings,
      isLoading: false,
      isRefetching: false,
    });
    (useSettingsMutation as Mock).mockReturnValue({
      mutate: vitest.fn(),
      isPending: false,
    });
  });

  it("links the moved translation settings to Subtitle flow", () => {
    customRender(<SettingsProvidersTranslationView />);

    expect(screen.getAllByText(/Moved to Subtitle flow/).length).toBe(2);
    screen
      .getAllByRole("link", { name: "Open Subtitle flow" })
      .forEach((link) =>
        expect(link).toHaveAttribute("href", "/settings/subtitle-flow"),
      );
  });

  it("keeps the on-demand and original-format switches here", () => {
    customRender(<SettingsProvidersTranslationView />);

    expect(
      screen.getByRole("switch", {
        name: "Enable on-demand auto-translation (manual / API)",
      }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", { name: "Preserve original format" }),
    ).not.toBeChecked();
    expect(
      screen.queryByRole("switch", { name: /Auto-translate on import/i }),
    ).not.toBeInTheDocument();
  });
});
