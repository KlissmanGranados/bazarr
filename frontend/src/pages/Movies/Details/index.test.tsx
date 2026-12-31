import { createMemoryRouter, RouterProvider } from "react-router";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it, vitest } from "vitest";
import { MovieHistoryModal, SubtitleToolsModal } from "@/components/modals";
import { MovieSearchModal } from "@/components/modals/ManualSearchModal";
import { AllProviders } from "@/providers";
import { rawRender, screen, waitFor, within } from "@/tests";
import server from "@/tests/mocks/node";
import MovieDetailView from ".";

const openContextModal = vitest.fn();

vitest.mock("@/modules/modals", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/modals")>();
  return { ...actual, useModals: () => ({ openContextModal }) };
});

const actions: string[] = [];

const renderPage = async () => {
  const router = createMemoryRouter(
    [{ path: "/movies/:id", element: <MovieDetailView /> }],
    { initialEntries: ["/movies/3"] },
  );

  rawRender(
    <AllProviders>
      <RouterProvider router={router} />
    </AllProviders>,
  );

  await screen.findByText("The Movie");
};

const chooseManual = async (name: string) => {
  await userEvent.click(screen.getByRole("button", { name: "Manual" }));
  // happy-dom has no layout, so the dropdown counts as hidden.
  const menu = await screen.findByRole("menu", { hidden: true });
  await userEvent.click(
    within(menu).getByRole("menuitem", { name, hidden: true }),
  );
};

const movieArgument = expect.objectContaining({ radarrId: 3 });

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
    http.get("/api/movies", () =>
      HttpResponse.json({
        data: [
          {
            radarrId: 3,
            title: "The Movie",
            path: "/movies/movie.mkv",
            profileId: 1,
            tags: [],
            alternativeTitles: [],
            audio_language: [],
            missing_subtitles: [],
            subtitles: [
              {
                code2: "en",
                name: "English",
                hi: false,
                forced: false,
                path: "/movies/movie.en.srt",
              },
            ],
            monitored: true,
            fanart: "",
            poster: "",
          },
        ],
        total: 1,
      }),
    ),
    http.get("/api/subtitles/flow-status", () =>
      HttpResponse.json({
        data: [
          {
            id: 3,
            state: "resolved",
            lane: null,
            step: null,
            position: null,
            next_attempt_at: null,
            missing: [],
            last: { stage: "search", status: "resolved", at: "" },
            reasons: [],
          },
        ],
      }),
    ),
    http.patch("/api/movies", async ({ request }) => {
      actions.push(String((await request.formData()).get("action")));
      return new HttpResponse(null, { status: 204 });
    }),
  );
});

describe("Movie page actions", () => {
  it("has no Auto-Translate button", async () => {
    await renderPage();

    expect(screen.queryByRole("button", { name: "Auto-Translate" })).toBeNull();
  });

  it("shows which step found the subtitle", async () => {
    await renderPage();

    expect(await screen.findByText("Search online: found")).toBeInTheDocument();
  });

  it("shows the flow status in a labelled Flow status column", async () => {
    server.use(
      http.get("/api/movies", () =>
        HttpResponse.json({
          data: [
            {
              radarrId: 3,
              title: "The Movie",
              path: "/movies/movie.mkv",
              profileId: 1,
              tags: [],
              alternativeTitles: [],
              audio_language: [],
              missing_subtitles: [
                { code2: "es", name: "Spanish", hi: false, forced: false },
                { code2: "fr", name: "French", hi: false, forced: false },
              ],
              subtitles: [],
              monitored: true,
              fanart: "",
              poster: "",
            },
          ],
          total: 1,
        }),
      ),
    );
    await renderPage();

    expect(
      screen.getByRole("columnheader", { name: "Flow status" }),
    ).toBeInTheDocument();
    const badges = await screen.findAllByText("Search online: found");
    expect(badges).toHaveLength(2);
    badges.forEach((badge) =>
      expect(badge.closest("td")).toHaveAttribute("data-label", "Flow status"),
    );
  });

  it("runs the flow from Search", async () => {
    await renderPage();

    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => expect(actions).toEqual(["search-missing"]));
  });

  it("refreshes the flow status right after Search", async () => {
    await renderPage();
    await screen.findByText("Search online: found");
    server.use(
      http.get("/api/subtitles/flow-status", () =>
        HttpResponse.json({
          data: [
            {
              id: 3,
              state: "queued",
              lane: "search",
              step: "search",
              position: null,
              next_attempt_at: null,
              missing: ["es"],
              last: null,
              reasons: [],
            },
          ],
        }),
      ),
    );

    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    expect(
      await screen.findByText("Search online: queued"),
    ).toBeInTheDocument();
  });

  it("offers manual search in the Manual menu", async () => {
    await renderPage();

    await chooseManual("Manual Search");

    expect(openContextModal).toHaveBeenCalledWith(
      MovieSearchModal,
      expect.objectContaining({ item: movieArgument }),
    );
  });

  it("offers the subtitle tools in the Manual menu", async () => {
    await renderPage();

    await chooseManual("Mass Edit");

    expect(openContextModal).toHaveBeenCalledWith(SubtitleToolsModal, {
      payload: [movieArgument],
    });
  });

  it("opens the file picker from Upload in the Manual menu", async () => {
    const click = vitest.spyOn(HTMLInputElement.prototype, "click");
    await renderPage();

    await chooseManual("Upload");

    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it("keeps History on the toolbar", async () => {
    await renderPage();

    await userEvent.click(screen.getByRole("button", { name: "History" }));

    expect(openContextModal).toHaveBeenCalledWith(MovieHistoryModal, {
      movie: movieArgument,
    });
  });
});
