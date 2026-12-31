import { Mock, vi, vitest } from "vitest";
import { useSettingsMutation, useSystemSettings } from "@/apis/hooks";
import { Layout } from "@/pages/Settings/components";
import { customRender, screen } from "@/tests";
import { PerformanceOptions, UpgradeOptions } from "./Search";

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
    adaptive_searching: true,
    upgrade_subs: true,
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
      <UpgradeOptions />
      <PerformanceOptions />
    </Layout>,
  );
};

describe("Upgrade and performance options", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  it("should render the upgrade and performance options", () => {
    renderPage();

    expect(
      screen.getByText(
        /Number of days to go back in history to upgrade subtitles/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", {
        name: "Search enabled providers simultaneously",
      }),
    ).toBeInTheDocument();
  });
});
