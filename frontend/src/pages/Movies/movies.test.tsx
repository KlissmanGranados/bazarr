import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import queryClient from "@/apis/queries";
import { QueryKeys } from "@/apis/queries/keys";
import { changeLanguage } from "@/i18n";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import MovieView from ".";

const movie = (radarrId: number) => ({
  radarrId,
  title: `Movie ${radarrId}`,
  profileId: null,
  monitored: true,
  audio_language: [],
  missing_subtitles: [],
  subtitles: [],
  tags: [],
  alternativeTitles: [],
});

const status = (id: number) => ({
  id,
  state: "idle",
  lane: null,
  step: null,
  position: null,
  next_attempt_at: null,
  missing: ["es"],
  last: null,
  reasons: [],
});

describe("Movies page", () => {
  const requests: string[][] = [];

  beforeEach(() => {
    requests.length = 0;
    server.use(
      http.get("/api/movies", () =>
        HttpResponse.json({ data: [movie(1), movie(2)], total: 2 }),
      ),
      http.get("/api/movies/tags", () => HttpResponse.json([])),
      http.get("/api/system/languages", () => HttpResponse.json([])),
      http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
      http.get("/api/system/settings", () =>
        HttpResponse.json({ general: { theme: "auto" } }),
      ),
      http.get("/api/subtitles/flow-status", ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push([params.get("type") ?? "", ...params.getAll("id[]")]);
        return HttpResponse.json({ data: [status(1), status(2)] });
      }),
    );
  });

  it("shows each movie's flow status, asking once for the page", async () => {
    customRender(<MovieView />);

    expect(await screen.findAllByText("Waiting for search")).toHaveLength(2);
    expect(screen.getByText("Flow status")).toBeInTheDocument();
    expect(requests).toEqual([["movie", "1", "2"]]);
  });

  it("keeps a status popover open when the flow status refreshes", async () => {
    customRender(<MovieView />);
    const badges = await screen.findAllByRole("button", {
      name: "Waiting for search",
    });
    await userEvent.click(badges[0]);
    await screen.findByText("Missing: es");

    server.use(
      http.get("/api/subtitles/flow-status", () =>
        HttpResponse.json({
          data: [{ ...status(1), state: "running", step: "translate" }],
        }),
      ),
    );
    await queryClient.invalidateQueries({ queryKey: [QueryKeys.Subtitles] });
    await screen.findByText("Translate: running");

    expect(screen.getByText("Missing: es")).toBeInTheDocument();
  });
});

describe("Movies missing subtitles", () => {
  it.each(["table", "poster"])("says so in the %s view", async (mode) => {
    localStorage.setItem("movies-view-mode", JSON.stringify(mode));
    server.use(
      http.get("/api/movies", () =>
        HttpResponse.json({
          data: [
            {
              ...movie(1),
              missing_subtitles: [{ code2: "es", name: "Spanish" }],
            },
          ],
          total: 1,
        }),
      ),
      http.get("/api/movies/tags", () => HttpResponse.json([])),
      http.get("/api/system/languages", () => HttpResponse.json([])),
      http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
      http.get("/api/system/settings", () =>
        HttpResponse.json({ general: { theme: "auto" } }),
      ),
      http.get("/api/subtitles/flow-status", () =>
        HttpResponse.json({ data: [] }),
      ),
    );

    customRender(<MovieView />);

    const code = await screen.findByText("es");
    expect(code.parentElement).toHaveTextContent("es missing");
    localStorage.clear();
  });
});

describe("Movies page in Spanish", () => {
  afterEach(async () => {
    await changeLanguage("en");
    localStorage.clear();
  });

  it("translates the columns and the missing badge", async () => {
    server.use(
      http.get("/api/movies", () =>
        HttpResponse.json({
          data: [
            {
              ...movie(1),
              missing_subtitles: [{ code2: "es", name: "Spanish" }],
            },
          ],
          total: 1,
        }),
      ),
      http.get("/api/movies/tags", () => HttpResponse.json([])),
      http.get("/api/system/languages", () => HttpResponse.json([])),
      http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
      http.get("/api/system/settings", () =>
        HttpResponse.json({ general: { theme: "auto" } }),
      ),
      http.get("/api/subtitles/flow-status", () =>
        HttpResponse.json({ data: [] }),
      ),
    );
    await changeLanguage("es");

    customRender(<MovieView />);

    const code = await screen.findByText("es");
    expect(code.parentElement).toHaveTextContent("Falta es");
    expect(screen.getByText("Subtítulos faltantes")).toBeInTheDocument();
  });
});
