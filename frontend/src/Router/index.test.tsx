import { ReactElement } from "react";
import { createBrowserRouter, matchRoutes } from "react-router";
import { vi } from "vitest";
import { useBadges } from "@/apis/hooks";
import { useEnabledStatus } from "@/apis/hooks/site";
import { buildNavActions } from "@/components/buildNavActions";
import { onboardingSteps } from "@/pages/Onboarding/steps";
import { rawRender } from "@/tests";
import { Router } from "./index";
import { CustomRouteObject } from "./type";

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    createBrowserRouter: vi.fn(() => ({})),
    RouterProvider: () => null,
  };
});

vi.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return { ...actual, useBadges: vi.fn() };
});

vi.mock("@/apis/hooks/site", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks/site")>();
  return { ...actual, useEnabledStatus: vi.fn() };
});

const mockedCreateBrowserRouter = vi.mocked(createBrowserRouter);
const mockedUseBadges = vi.mocked(useBadges);
const mockedUseEnabledStatus = vi.mocked(useEnabledStatus);

const getSettingsRoutes = (): CustomRouteObject[] => {
  mockedUseBadges.mockReturnValue({ data: undefined } as ReturnType<
    typeof useBadges
  >);
  mockedUseEnabledStatus.mockReturnValue({ sonarr: true, radarr: true });

  rawRender(<Router />);

  const routes = mockedCreateBrowserRouter.mock.calls.at(-1)?.[0] as
    CustomRouteObject[] | undefined;
  const root = routes?.find((route) => route.path === "/");
  const settings = root?.children?.find((route) => route.path === "settings");

  if (!settings?.children) {
    throw new Error("Settings routes were not created");
  }

  return settings.children;
};

const getRedirectTarget = (route: CustomRouteObject): string | undefined =>
  (route.element as ReactElement<{ to?: string }> | undefined)?.props.to;

describe("Settings routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["sonarr", "/settings/library/sonarr"],
    ["radarr", "/settings/library/radarr"],
    ["plex", "/settings/integrations/plex"],
    ["jellyfin", "/settings/integrations/jellyfin"],
  ])("redirects the legacy %s URL", (path, target) => {
    const route = getSettingsRoutes().find((item) => item.path === path);

    expect(route?.hidden).toBe(true);
    expect(route && getRedirectTarget(route)).toBe(target);
  });

  it("redirects integration and grouped settings indexes to their first tabs", () => {
    const routes = getSettingsRoutes();

    for (const [path, target] of [
      ["library", "sonarr"],
      ["integrations", "plex"],
      ["languages", "general"],
      ["application", "general"],
    ]) {
      const group = routes.find((route) => route.path === path);
      const index = group?.children?.find((route) => route.index);
      expect(index && getRedirectTarget(index)).toBe(target);
    }
  });

  it.each([
    ["sonarr", "/settings/library/sonarr"],
    ["radarr", "/settings/library/radarr"],
  ])("redirects the legacy integrations/%s URL", (path, target) => {
    const integrations = getSettingsRoutes().find(
      (item) => item.path === "integrations",
    );
    const route = (
      integrations?.children as CustomRouteObject[] | undefined
    )?.find((item) => item.path === path);

    expect(route?.hidden).toBe(true);
    expect(route?.name).toBeUndefined();
    expect(route && getRedirectTarget(route)).toBe(target);
  });

  const flow = (step: string) => `/settings/subtitle-flow?step=${step}`;

  it.each([
    ["providers", undefined, flow("search")],
    ["providers", "subtitles", flow("search")],
    ["providers", "translation", flow("translate")],
    ["providers", "protection", flow("search")],
    ["providers", "metadata", flow("search")],
    ["providers", "advanced", flow("search")],
    ["subtitles", undefined, flow("after")],
    ["subtitles", "files", flow("after")],
    ["subtitles", "general", flow("after")],
    ["subtitles", "search", flow("when")],
    ["subtitles", "processing", flow("after")],
    ["subtitles", "translation", flow("translate")],
  ])("redirects the old %s/%s address", (group, path, target) => {
    const parent = getSettingsRoutes().find((item) => item.path === group);
    const route = (parent?.children as CustomRouteObject[] | undefined)?.find(
      (item) => (path ? item.path === path : item.index),
    );

    expect(parent?.name).toBeUndefined();
    expect(parent?.hidden).toBe(true);
    expect(route?.name).toBeUndefined();
    expect(route && getRedirectTarget(route)).toBe(target);
  });

  it("redirects the old languages/mappings address", () => {
    const languages = getSettingsRoutes().find(
      (item) => item.path === "languages",
    );
    const route = (
      languages?.children as CustomRouteObject[] | undefined
    )?.find((item) => item.path === "mappings");

    expect(route?.hidden).toBe(true);
    expect(route?.name).toBeUndefined();
    expect(route && getRedirectTarget(route)).toBe(flow("existing"));
  });

  it("no longer lists Providers or Subtitles in the menu", () => {
    const actions = buildNavActions(
      [{ path: "settings", name: "Settings", children: getSettingsRoutes() }],
      vi.fn(),
    );
    const ids = actions.map((action) => action.id);

    expect(ids).toContain("/settings/subtitle-flow");
    expect(
      ids.filter((id) => /^\/settings\/(providers|subtitles)(\/|$)/.test(id)),
    ).toEqual([]);
  });

  it("has a page behind every address the onboarding tour visits", () => {
    getSettingsRoutes();
    const routes = mockedCreateBrowserRouter.mock.calls.at(
      -1,
    )?.[0] as CustomRouteObject[];

    onboardingSteps.forEach(({ id, route }) => {
      if (route === undefined) {
        return;
      }
      const match = matchRoutes(routes, route)?.at(-1)?.route as
        CustomRouteObject | undefined;

      expect(match?.path, id).not.toBe("*");
      expect(match && getRedirectTarget(match), id).toBeUndefined();
    });
  });
});
