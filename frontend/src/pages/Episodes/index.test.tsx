import { createMemoryRouter, RouterProvider } from "react-router";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it, vitest } from "vitest";
import queryClient from "@/apis/queries";
import { QueryKeys } from "@/apis/queries/keys";
import { SeriesUploadModal } from "@/components/forms/SeriesUploadForm";
import { SubtitleToolsModal } from "@/components/modals";
import { EpisodeSearchModal } from "@/components/modals/ManualSearchModal";
import { AllProviders } from "@/providers";
import { rawRender, screen, waitFor, within } from "@/tests";
import server from "@/tests/mocks/node";
import SeriesEpisodesView from ".";

const openContextModal = vitest.fn();

vitest.mock("@/modules/modals", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/modals")>();
  return { ...actual, useModals: () => ({ openContextModal }) };
});

const actions: string[] = [];

const flowStatus = {
  id: 7,
  state: "idle",
  lane: null,
  step: null,
  position: null,
  next_attempt_at: null,
  missing: ["es"],
  last: null,
  reasons: [],
};

const renderPage = async () => {
  const router = createMemoryRouter(
    [{ path: "/series/:id", element: <SeriesEpisodesView /> }],
    { initialEntries: ["/series/1"] },
  );

  rawRender(
    <AllProviders>
      <RouterProvider router={router} />
    </AllProviders>,
  );

  // The row is rebuilt when its status arrives, so wait for the badge.
  await screen.findByText("Waiting for search");
};

const openToolbarManual = async () => {
  await userEvent.click(screen.getAllByRole("button", { name: "Manual" })[0]);

  // happy-dom has no layout, so the dropdown counts as hidden.
  return screen.findByRole("menu", { hidden: true });
};

beforeEach(() => {
  openContextModal.mockReset();
  actions.length = 0;

  server.use(
    http.get("/api/system/settings", () =>
      HttpResponse.json({
        general: { theme: "auto" },
        translator: {
          auto_translate_manual_enabled: true,
          auto_translate_pairs: ["en:es"],
        },
      }),
    ),
    http.get("/api/system/languages/profiles", () =>
      HttpResponse.json([
        { profileId: 1, name: "Spanish", items: [], cutoff: null },
      ]),
    ),
    http.get("/api/series", () =>
      HttpResponse.json({
        data: [
          {
            sonarrSeriesId: 1,
            title: "The Show",
            path: "/series/show",
            profileId: 1,
            episodeFileCount: 1,
            episodeMissingCount: 1,
            tags: [],
            alternativeTitles: [],
            audio_language: [],
            monitored: true,
            fanart: "",
            poster: "",
            seriesType: "Standard",
            ended: false,
            lastAired: "",
          },
        ],
        total: 1,
      }),
    ),
    http.get("/api/episodes", () =>
      HttpResponse.json({
        data: [
          {
            sonarrSeriesId: 1,
            sonarrEpisodeId: 7,
            season: 1,
            episode: 1,
            title: "Pilot",
            monitored: true,
            audio_language: [],
            missing_subtitles: [],
            subtitles: [],
          },
        ],
      }),
    ),
    http.get("/api/subtitles/flow-status", () =>
      HttpResponse.json({ data: [flowStatus] }),
    ),
    http.patch("/api/series", async ({ request }) => {
      actions.push(String((await request.formData()).get("action")));
      return new HttpResponse(null, { status: 204 });
    }),
  );
});

describe("Series page actions", () => {
  it("has no Auto-Translate button in the toolbar or the rows", async () => {
    await renderPage();

    expect(screen.queryByRole("button", { name: "Auto-Translate" })).toBeNull();
  });

  it("runs the flow from Search", async () => {
    await renderPage();

    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => expect(actions).toEqual(["search-missing"]));
  });

  it("offers the subtitle tools in the Manual menu", async () => {
    await renderPage();
    const menu = await openToolbarManual();

    await userEvent.click(
      within(menu).getByRole("menuitem", { name: "Mass Edit", hidden: true }),
    );

    expect(openContextModal).toHaveBeenCalledWith(SubtitleToolsModal, {
      payload: [expect.objectContaining({ sonarrEpisodeId: 7 })],
    });
  });

  it("opens the file picker from Upload in the Manual menu", async () => {
    const click = vitest.spyOn(HTMLInputElement.prototype, "click");
    await renderPage();
    const menu = await openToolbarManual();

    await userEvent.click(
      within(menu).getByRole("menuitem", { name: "Upload", hidden: true }),
    );

    expect(click).toHaveBeenCalled();
    expect(openContextModal).not.toHaveBeenCalledWith(
      SeriesUploadModal,
      expect.anything(),
    );
    click.mockRestore();
  });

  it("has no row Search button when nothing is missing", async () => {
    await renderPage();

    expect(screen.getAllByRole("button", { name: "Search" })).toHaveLength(1);
  });

  it("runs the flow for one episode from its row and refreshes the status", async () => {
    const searched: string[] = [];
    server.use(
      http.get("/api/episodes", () =>
        HttpResponse.json({
          data: [
            {
              sonarrSeriesId: 1,
              sonarrEpisodeId: 7,
              season: 1,
              episode: 1,
              title: "Pilot",
              monitored: true,
              audio_language: [],
              missing_subtitles: [{ code2: "es", name: "Spanish" }],
              subtitles: [],
            },
          ],
        }),
      ),
      http.patch("/api/episodes", async ({ request }) => {
        const form = await request.formData();
        searched.push(`${form.get("action")} ${form.get("episodeid")}`);
        server.use(
          http.get("/api/subtitles/flow-status", () =>
            HttpResponse.json({
              data: [{ ...flowStatus, state: "queued", step: "search" }],
            }),
          ),
        );
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await renderPage();

    const row = screen.getByText("Pilot").closest("tr") as HTMLElement;
    await userEvent.click(within(row).getByRole("button", { name: "Search" }));

    expect(
      await screen.findByText("Search online: queued"),
    ).toBeInTheDocument();
    expect(searched).toEqual(["search-missing 7"]);
  });

  it("keeps a status popover open when the flow status refreshes", async () => {
    await renderPage();
    await userEvent.click(
      screen.getByRole("button", { name: "Waiting for search" }),
    );
    await screen.findByText("Missing: es");

    server.use(
      http.get("/api/subtitles/flow-status", () =>
        HttpResponse.json({
          data: [{ ...flowStatus, state: "running", step: "translate" }],
        }),
      ),
    );
    await queryClient.invalidateQueries({ queryKey: [QueryKeys.Subtitles] });
    await screen.findByText("Translate: running");

    expect(screen.getByText("Missing: es")).toBeInTheDocument();
  });

  it("searches an episode by hand from its row Manual menu", async () => {
    await renderPage();

    await userEvent.click(screen.getAllByRole("button", { name: "Manual" })[1]);
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: "Manual Search",
        hidden: true,
      }),
    );

    expect(openContextModal).toHaveBeenCalledWith(
      EpisodeSearchModal,
      expect.objectContaining({
        item: expect.objectContaining({ sonarrEpisodeId: 7 }),
      }),
    );
  });

  it("keeps a row Manual menu open when the flow status refreshes", async () => {
    await renderPage();
    await userEvent.click(screen.getAllByRole("button", { name: "Manual" })[1]);

    server.use(
      http.get("/api/subtitles/flow-status", () =>
        HttpResponse.json({
          data: [{ ...flowStatus, state: "running", step: "translate" }],
        }),
      ),
    );
    await queryClient.invalidateQueries({ queryKey: [QueryKeys.Subtitles] });
    await screen.findByText("Translate: running");

    expect(
      screen.getByRole("menuitem", { name: "Manual Search", hidden: true }),
    ).toBeInTheDocument();
  });
});
