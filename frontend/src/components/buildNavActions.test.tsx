import { createBrowserRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { useBadges } from "@/apis/hooks";
import { useEnabledStatus } from "@/apis/hooks/site";
import { Router } from "@/Router";
import { CustomRouteObject } from "@/Router/type";
import { rawRender } from "@/tests";
import { buildNavActions } from "./buildNavActions";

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

const actionsFor = (sonarr: boolean, radarr: boolean) => {
  vi.mocked(useBadges).mockReturnValue({ data: undefined } as ReturnType<
    typeof useBadges
  >);
  vi.mocked(useEnabledStatus).mockReturnValue({ sonarr, radarr });

  rawRender(<Router />);

  const routes = vi.mocked(createBrowserRouter).mock.calls.at(-1)?.[0];

  return buildNavActions(routes as CustomRouteObject[], vi.fn());
};

const activityActions = (sonarr: boolean, radarr: boolean) =>
  actionsFor(sonarr, radarr)
    .filter(({ id }) => /(history|blacklist)/.test(id))
    .map(({ id, label }) => [id, label]);

describe("buildNavActions", () => {
  it("lists the Activity sub-pages with their titles and no redirects", () => {
    expect(activityActions(true, true)).toEqual([
      ["/activity/history", "History"],
      ["/activity/history/series", "History: Episodes"],
      ["/activity/history/movies", "History: Movies"],
      ["/activity/history/stats", "History: Statistics"],
      ["/activity/blacklist", "Blacklist"],
      ["/activity/blacklist/series", "Blacklist: Episodes"],
      ["/activity/blacklist/movies", "Blacklist: Movies"],
    ]);
  });

  it("lists none of them without Sonarr and Radarr", () => {
    expect(activityActions(false, false)).toEqual([]);
  });
});
