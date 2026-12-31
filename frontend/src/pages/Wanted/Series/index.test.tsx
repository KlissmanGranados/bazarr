import { http, HttpResponse } from "msw/http";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import WantedSeriesView from ".";

describe("Wanted Series", () => {
  it("should render with wanted series", async () => {
    const mockData = {
      data: [
        {
          sonarrSeriesId: 1,
          sonarrEpisodeId: 101,
          seriesTitle: "Breaking Bad",
          episode_number: "S01E01",
          episodeTitle: "Pilot",
          missing_subtitles: [
            {
              code2: "en",
              name: "English",
              hi: false,
              forced: false,
            },
          ],
        },
      ],
      total: 1,
      page: 1,
      per_page: 10,
    };

    server.use(
      http.get("/api/episodes/wanted", () => {
        return HttpResponse.json(mockData);
      }),
    );

    customRender(<WantedSeriesView />);

    await screen.findByText("Breaking Bad");
    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Episode")).toBeInTheDocument();
    expect(screen.getByText("Missing")).toBeInTheDocument();
    expect(screen.getByText("Breaking Bad")).toBeInTheDocument();
    expect(screen.getByText("S01E01")).toBeInTheDocument();
    expect(screen.getByText("Pilot")).toBeInTheDocument();
  });

  it("should render empty state when no wanted series", async () => {
    server.use(
      http.get("/api/episodes/wanted", () => {
        return HttpResponse.json({
          data: [],
          total: 0,
          page: 1,
          per_page: 10,
        });
      }),
    );

    customRender(<WantedSeriesView />);

    await screen.findByText(/No missing Series subtitles/i);
  });

  it("shows the flow step per row, asking once for the page", async () => {
    const requests: string[][] = [];

    server.use(
      http.get("/api/episodes/wanted", () =>
        HttpResponse.json({
          data: [101, 102].map((id) => ({
            sonarrSeriesId: 1,
            sonarrEpisodeId: id,
            seriesTitle: `Show ${id}`,
            episode_number: "1x01",
            episodeTitle: "Pilot",
            missing_subtitles: [],
          })),
          total: 2,
        }),
      ),
      http.get("/api/subtitles/flow-status", ({ request }) => {
        const params = new URL(request.url).searchParams;
        requests.push([params.get("type") ?? "", ...params.getAll("id[]")]);

        return HttpResponse.json({
          data: [101, 102].map((id) => ({
            id,
            state: id === 101 ? "running" : "queued",
            lane: "translate",
            step: "translate",
            position: id === 101 ? null : 2,
            next_attempt_at: null,
            missing: ["es"],
            last: null,
            reasons: [],
          })),
        });
      }),
    );

    customRender(<WantedSeriesView />);

    expect(await screen.findByText("Translate: running")).toBeInTheDocument();
    expect(screen.getByText("Translate: queued #2")).toBeInTheDocument();
    expect(screen.getByText("Flow status")).toBeInTheDocument();
    expect(requests).toEqual([["episode", "101", "102"]]);
  });
});
