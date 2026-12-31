import { Mock, vi, vitest } from "vitest";
import { useSettingsMutation, useSystemSettings } from "@/apis/hooks";
import { Layout } from "@/pages/Settings/components";
import { customRender, screen } from "@/tests";
import AutomaticTranslationSection from "./Translation";

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
  };
});

describe("AutomaticTranslationSection", () => {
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

  it("shows the on-demand and original-format switches", () => {
    customRender(
      <Layout name="Providers">
        <AutomaticTranslationSection />
      </Layout>,
    );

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
