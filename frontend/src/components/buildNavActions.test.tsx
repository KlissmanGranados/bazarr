import { createBrowserRouter } from "react-router";
import { MantineProvider } from "@mantine/core";
import { Spotlight } from "@mantine/spotlight";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useBadges } from "@/apis/hooks";
import { useEnabledStatus } from "@/apis/hooks/site";
import { Router } from "@/Router";
import { CustomRouteObject } from "@/Router/type";
import { act, rawRender, screen } from "@/tests";
import { buildNavActions } from "./buildNavActions";
import { spotlightApi, spotlightStore } from "./spotlight";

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

const actionsFor = (sonarr: boolean, radarr: boolean, navigate = vi.fn()) => {
  vi.mocked(useBadges).mockReturnValue({ data: undefined } as ReturnType<
    typeof useBadges
  >);
  vi.mocked(useEnabledStatus).mockReturnValue({ sonarr, radarr });

  rawRender(<Router />);

  const routes = vi.mocked(createBrowserRouter).mock.calls.at(-1)?.[0];

  return buildNavActions(routes as CustomRouteObject[], navigate);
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

const renderSearch = async (query: string) => {
  const navigate = vi.fn();
  const actions = actionsFor(true, true, navigate);
  // Not customRender: it routes, and this file mocks the router.
  rawRender(
    <MantineProvider>
      <Spotlight
        actions={actions}
        store={spotlightStore}
        searchProps={{ placeholder: "Find" }}
      />
    </MantineProvider>,
  );

  act(() => spotlightApi.open());
  await userEvent.type(await screen.findByPlaceholderText("Find"), query);

  return navigate;
};

describe("flow steps in the search", () => {
  afterEach(() => act(() => spotlightApi.close()));

  it.each([
    ["provid", "Search online", "search"],
    ["translation", "Translate", "translate"],
    ["audio", "Generate from audio", "audio"],
    ["whisper", "Generate from audio", "audio"],
    ["embedded", "Existing subtitles", "existing"],
    ["subsync", "Timing sync", "sync"],
    ["sub-zero", "Fixes", "fixes"],
  ])("offers the step for %s and opens it", async (query, name, step) => {
    const navigate = await renderSearch(query);

    await userEvent.click(
      screen.getByRole("button", { name: new RegExp(name), hidden: true }),
    );

    expect(navigate).toHaveBeenCalledWith(
      `/settings/subtitle-flow?step=${step}`,
    );
  });

  it.each(["provid", "servic", "translator", "audio engine", "health"])(
    "offers System > Services for %s and opens it",
    async (query) => {
      const navigate = await renderSearch(query);

      await userEvent.click(
        screen.getByRole("button", { name: /Services.*System/, hidden: true }),
      );

      expect(navigate).toHaveBeenCalledWith("/system/services");
    },
  );
});
