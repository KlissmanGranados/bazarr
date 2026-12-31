import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import SeriesView from ".";

const series = (sonarrSeriesId: number) => ({
  sonarrSeriesId,
  title: `Show ${sonarrSeriesId}`,
  profileId: null,
  monitored: true,
  ended: false,
  audio_language: [],
  episodeFileCount: 2,
  episodeMissingCount: 1,
  tags: [],
  alternativeTitles: [],
});

describe("Series page", () => {
  it("counts each series by flow state, asking once for the page", async () => {
    const requests: string[][] = [];
    server.use(
      http.get("/api/series", () =>
        HttpResponse.json({ data: [series(1), series(2)], total: 2 }),
      ),
      http.get("/api/series/tags", () => HttpResponse.json([])),
      http.get("/api/system/languages", () => HttpResponse.json([])),
      http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
      http.get("/api/system/settings", () =>
        HttpResponse.json({ general: { theme: "auto" } }),
      ),
      http.get("/api/subtitles/flow-status/series", ({ request }) => {
        requests.push(new URL(request.url).searchParams.getAll("seriesid[]"));
        return HttpResponse.json({
          data: [1, 2].map((id) => ({
            series_id: id,
            missing: 3,
            running: [],
            queued: id,
            backoff: 0,
            no_result: 0,
            idle: 0,
          })),
        });
      }),
    );

    customRender(<SeriesView />);

    expect(await screen.findByText("1 episode queued")).toBeInTheDocument();
    expect(screen.getByText("2 episodes queued")).toBeInTheDocument();
    expect(screen.getByText("Flow status")).toBeInTheDocument();
    expect(requests).toEqual([["1", "2"]]);
  });
});
