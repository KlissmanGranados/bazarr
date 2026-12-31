import { FunctionComponent } from "react";
import { http, HttpResponse } from "msw/http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changeLanguage } from "@/i18n";
import SettingsLanguagesGeneralView from "@/pages/Settings/Languages/General";
import SettingsLanguageProfilesView from "@/pages/Settings/Languages/Profiles";
import SettingsRadarrView from "@/pages/Settings/Radarr";
import SettingsSonarrView from "@/pages/Settings/Sonarr";
import SettingsSubtitleFlowView from "@/pages/Settings/SubtitleFlow";
import { customRender, waitFor } from "@/tests";
import server from "@/tests/mocks/node";
import { onboardingSteps, stepParts } from "./steps";

const pages: Record<string, FunctionComponent> = {
  "/settings/library/sonarr": SettingsSonarrView,
  "/settings/library/radarr": SettingsRadarrView,
  "/settings/languages/general": SettingsLanguagesGeneralView,
  "/settings/languages/profiles": SettingsLanguageProfilesView,
  "/settings/subtitle-flow": SettingsSubtitleFlowView,
};

const steps = onboardingSteps.filter((step) =>
  step.target?.startsWith('[data-testid="section-'),
);

describe("guided tour targets in Spanish", () => {
  beforeEach(async () => {
    server.use(
      http.get("/api/system/settings", () =>
        HttpResponse.json({
          general: { theme: "auto", use_sonarr: true, use_radarr: true },
          sonarr: { base_url: "/" },
          radarr: { base_url: "/" },
        }),
      ),
      http.get("/api/system/languages", () => HttpResponse.json([])),
      http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
      http.get("/api/system/status", () => HttpResponse.json({ data: {} })),
    );
    await changeLanguage("es");
  });

  afterEach(async () => {
    await changeLanguage("en");
    window.history.replaceState(null, "", "/");
  });

  it("covers every step that points at a settings section", () => {
    expect(steps).toHaveLength(10);
  });

  it.each(steps.map((step) => [step.id, step] as const))(
    "finds the section of %s",
    async (id, step) => {
      const Page = pages[step.route ?? ""];
      window.history.replaceState(null, "", `/?step=${stepParts[id] ?? ""}`);
      const { container } = customRender(<Page />);

      await waitFor(() =>
        expect(container.querySelector(step.target ?? "")).toBeInTheDocument(),
      );
    },
  );
});
