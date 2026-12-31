import { ReactElement } from "react";
import { createBrowserRouter, matchRoutes } from "react-router";
import { vi } from "vitest";
import { useBadges } from "@/apis/hooks";
import { useEnabledStatus } from "@/apis/hooks/site";
import { buildNavActions } from "@/components/buildNavActions";
import ActivityQueueView from "@/pages/Activity/Queue";
import BlacklistMoviesView from "@/pages/Blacklist/Movies";
import BlacklistSeriesView from "@/pages/Blacklist/Series";
import MoviesHistoryView from "@/pages/History/Movies";
import SeriesHistoryView from "@/pages/History/Series";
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
    ["plex", "/settings/notifications/plex"],
    ["jellyfin", "/settings/notifications/jellyfin"],
  ])("redirects the legacy %s URL", (path, target) => {
    const route = getSettingsRoutes().find((item) => item.path === path);

    expect(route?.hidden).toBe(true);
    expect(route && getRedirectTarget(route)).toBe(target);
  });

  it("redirects integration and grouped settings indexes to their first tabs", () => {
    const routes = getSettingsRoutes();

    for (const [path, target] of [
      ["library", "sonarr"],
      ["integrations", "/settings/notifications/plex"],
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
    ["plex", "/settings/notifications/plex"],
    ["jellyfin", "/settings/notifications/jellyfin"],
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

  it("has no Integrations menu entry", () => {
    const integrations = getSettingsRoutes().find(
      (item) => item.path === "integrations",
    );

    expect(integrations?.hidden).toBe(true);
    expect(integrations?.name).toBeUndefined();
  });

  it("serves the media server screens under Notifications", () => {
    const notifications = getSettingsRoutes().find(
      (item) => item.path === "notifications",
    );
    const children = notifications?.children as CustomRouteObject[];

    expect(notifications?.name).toBe("Notifications");
    expect(children.find((route) => route.index)?.element).toBeDefined();
    for (const path of ["plex", "jellyfin"]) {
      const route = children.find((item) => item.path === path);
      expect(route?.hidden).toBe(true);
      expect(route?.element).toBeDefined();
    }
  });

  it("offers the media server screens in search, and no Integrations", () => {
    const actions = buildNavActions(
      [
        {
          path: "settings",
          name: "Settings",
          children: getSettingsRoutes(),
        },
      ],
      vi.fn(),
    );
    const ids = actions.map((action) => action.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        "/settings/notifications",
        "/settings/notifications/plex",
        "/settings/notifications/jellyfin",
      ]),
    );
    expect(ids.filter((id) => id.includes("integrations"))).toEqual([]);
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

const getRoutes = (sonarr = true, radarr = true): CustomRouteObject[] => {
  mockedUseBadges.mockReturnValue({ data: undefined } as ReturnType<
    typeof useBadges
  >);
  mockedUseEnabledStatus.mockReturnValue({ sonarr, radarr });

  rawRender(<Router />);

  return mockedCreateBrowserRouter.mock.calls.at(
    -1,
  )?.[0] as CustomRouteObject[];
};

const matchedRoute = (routes: CustomRouteObject[], address: string) =>
  matchRoutes(routes, address)?.at(-1)?.route as CustomRouteObject | undefined;

const elementType = (route: CustomRouteObject | undefined) =>
  (route?.element as ReactElement | undefined)?.type;

describe("Activity routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const menu = (routes: CustomRouteObject[]) =>
    routes[0].children as CustomRouteObject[];

  it("lists Activity in the menu instead of History and Blacklist", () => {
    const names = menu(getRoutes())
      .filter((route) => route.hidden !== true)
      .map((route) => route.name);

    expect(names).toContain("Activity");
    expect(names).not.toContain("History");
    expect(names).not.toContain("Blacklist");

    const activity = menu(getRoutes()).find((r) => r.name === "Activity");
    expect(
      ((activity?.children ?? []) as CustomRouteObject[])
        .filter((route) => route.name && route.hidden !== true)
        .map((route) => route.name),
    ).toEqual(["Queue", "History", "Blacklist"]);
  });

  it("keeps the queue without Sonarr and Radarr, but not History or Blacklist", () => {
    const activity = menu(getRoutes(false, false)).find(
      (route) => route.name === "Activity",
    );

    expect(activity?.hidden).not.toBe(true);
    expect(
      ((activity?.children ?? []) as CustomRouteObject[])
        .filter((route) => route.name && route.hidden !== true)
        .map((route) => route.name),
    ).toEqual(["Queue"]);
  });

  it.each([
    ["/history", "/activity/history"],
    ["/history/series", "/activity/history/series"],
    ["/history/movies", "/activity/history/movies"],
    ["/history/stats", "/activity/history/stats"],
    ["/blacklist", "/activity/blacklist"],
    ["/blacklist/series", "/activity/blacklist/series"],
    ["/blacklist/movies", "/activity/blacklist/movies"],
  ])("redirects the old %s address", (path, target) => {
    const route = matchedRoute(getRoutes(), path);

    expect(route && getRedirectTarget(route)).toBe(target);
  });

  it.each([
    ["/activity/history/series", SeriesHistoryView],
    ["/activity/history/movies", MoviesHistoryView],
    ["/activity/blacklist/series", BlacklistSeriesView],
    ["/activity/blacklist/movies", BlacklistMoviesView],
    ["/activity/queue", ActivityQueueView],
  ])("renders the page at %s", (path, view) => {
    expect(elementType(matchedRoute(getRoutes(), path))).toBe(view);
  });

  it("has a page behind the statistics address", () => {
    const route = matchedRoute(getRoutes(), "/activity/history/stats");

    expect(route?.path).toBe("stats");
    expect(route && getRedirectTarget(route)).toBeUndefined();
  });

  it.each([
    [true, true, "/activity", "queue"],
    [true, true, "/activity/history", "series"],
    [false, true, "/activity/history", "movies"],
    [true, true, "/activity/blacklist", "series"],
    [false, true, "/activity/blacklist", "movies"],
  ])("opens a first tab (sonarr %s, radarr %s) at %s", (s, r, path, target) => {
    const route = matchedRoute(getRoutes(s, r), path);

    expect(route && getRedirectTarget(route)).toBe(target);
  });

  it("redirects the old system/providers address", () => {
    const route = matchedRoute(getRoutes(), "/system/providers");

    expect(route?.name).toBeUndefined();
    expect(route?.hidden).toBe(true);
    expect(route && getRedirectTarget(route)).toBe("/system/services");
  });

  it("lists Services in the menu and the search instead of Providers", () => {
    const actions = buildNavActions(getRoutes(), vi.fn());
    const system = actions.filter((action) => action.id.startsWith("/system/"));

    expect(
      system.find((action) => action.id === "/system/services")?.label,
    ).toBe("Services");
    expect(system.map((action) => action.id)).not.toContain(
      "/system/providers",
    );
  });
});
