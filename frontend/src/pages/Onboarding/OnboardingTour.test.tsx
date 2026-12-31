import { createMemoryRouter, RouterProvider } from "react-router";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { useLanguageProfiles, useSystemSettings } from "@/apis/hooks";
import { useEnabledStatus } from "@/apis/hooks/site";
import { useOnboarding } from "@/contexts/Onboarding";
import OnboardingProvider from "@/contexts/OnboardingProvider";
import { AllProviders } from "@/providers";
import { customRender, rawRender, screen } from "@/tests";
import { useEnabledLanguages } from "@/utilities/languages";
import OnboardingTour from "./OnboardingTour";

const environment = vi.hoisted(() => ({ isConfigured: false }));

vi.mock("@/utilities", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utilities")>();
  return {
    ...actual,
    Environment: {
      ...actual.Environment,
      get isConfigured() {
        return environment.isConfigured;
      },
    },
  };
});

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSystemSettings: vi.fn(),
    useLanguageProfiles: vi.fn(() => ({ data: [] })),
  };
});

vi.mock("@/apis/hooks/site", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks/site")>();
  return {
    ...actual,
    useEnabledStatus: vi.fn(() => ({ sonarr: false, radarr: false })),
  };
});

vi.mock("@/utilities/languages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utilities/languages")>();
  return { ...actual, useEnabledLanguages: vi.fn(() => ({ data: [] })) };
});

const mockedUseSystemSettings = useSystemSettings as Mock;

const renderTour = () =>
  customRender(
    <OnboardingProvider>
      <OnboardingTour />
    </OnboardingProvider>,
  );

const advanceAutoStart = async () => {
  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
};

describe("OnboardingTour", () => {
  beforeEach(() => {
    environment.isConfigured = false;
    mockedUseSystemSettings.mockReturnValue({ data: { general: {} } });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("auto-starts the tour on a fresh install", async () => {
    vi.useFakeTimers();
    renderTour();

    await advanceAutoStart();

    expect(screen.getByTestId("onboarding-tour-title")).toBeInTheDocument();
  });

  it("does not auto-start on an already configured install", async () => {
    environment.isConfigured = true;
    vi.useFakeTimers();
    renderTour();

    await advanceAutoStart();

    expect(
      screen.queryByTestId("onboarding-tour-title"),
    ).not.toBeInTheDocument();
  });

  describe("on the Subtitle flow screen", () => {
    // Everything before the providers step is already set up.
    const startAtProviders = async (providers: string[]) => {
      environment.isConfigured = true;
      const host = { ip: "host", apikey: "key" };
      mockedUseSystemSettings.mockReturnValue({
        data: {
          general: { enabled_providers: providers },
          sonarr: host,
          radarr: host,
        },
      });
      vi.mocked(useEnabledStatus).mockReturnValue({
        sonarr: true,
        radarr: true,
      });
      vi.mocked(useLanguageProfiles).mockReturnValue({
        data: [{}],
      } as ReturnType<typeof useLanguageProfiles>);
      vi.mocked(useEnabledLanguages).mockReturnValue({
        data: [{}],
      } as unknown as ReturnType<typeof useEnabledLanguages>);

      const Start = () => {
        const { startTour } = useOnboarding();
        return <button onClick={startTour}>start</button>;
      };
      const router = createMemoryRouter([
        {
          path: "*",
          element: (
            <OnboardingProvider>
              <Start />
              <OnboardingTour />
            </OnboardingProvider>
          ),
        },
      ]);
      rawRender(
        <AllProviders>
          <RouterProvider router={router} />
        </AllProviders>,
      );
      fireEvent.click(screen.getByRole("button", { name: "start" }));
      await advanceTo(
        providers.length > 0
          ? "Fine-tune subtitle handling"
          : "Enable subtitle providers",
      );
      return router;
    };

    // Skips the informational steps; fulfilled ones advance on their own.
    const advanceTo = async (title: string, attempts = 20): Promise<void> => {
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      const heading = screen.getByTestId("onboarding-tour-title");
      if (heading.textContent?.includes(title) || attempts === 0) {
        expect(heading).toHaveTextContent(title);
        return;
      }
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await advanceTo(title, attempts - 1);
    };

    const address = (router: ReturnType<typeof createMemoryRouter>) =>
      `${router.state.location.pathname}${router.state.location.search}`;

    it("opens Search online to choose providers", async () => {
      const router = await startAtProviders([]);

      await waitFor(() =>
        expect(address(router)).toBe("/settings/subtitle-flow?step=search"),
      );
    });

    it("moves on to the subtitle files in After saving", async () => {
      const router = await startAtProviders(["addic7ed"]);

      await waitFor(() =>
        expect(address(router)).toBe("/settings/subtitle-flow?step=after"),
      );
    });

    it("lets the user open another step during the tour", async () => {
      const router = await startAtProviders([]);
      await waitFor(() =>
        expect(router.state.location.search).toBe("?step=search"),
      );

      await act(() => router.navigate("/settings/subtitle-flow?step=when"));

      expect(router.state.location.search).toBe("?step=when");
    });
  });
});
