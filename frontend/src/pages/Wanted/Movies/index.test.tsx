import { http, HttpResponse } from "msw/http";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import WantedMoviesView from ".";

describe("Wanted Movies", () => {
  it("should render with wanted movies", async () => {
    const mockMovies = [
      {
        title: "The Shawshank Redemption",
        radarrId: 1,
        missing_subtitles: [
          {
            code2: "en",
            name: "English",
            hi: false,
            forced: false,
          },
        ],
      },
    ];

    server.use(
      http.get("/api/movies/wanted", () => {
        return HttpResponse.json({
          data: mockMovies,
        });
      }),
    );

    customRender(<WantedMoviesView />);

    const movieTitle = await screen.findByText("The Shawshank Redemption");
    expect(movieTitle).toBeInTheDocument();

    const movieLink = screen.getByRole("link", {
      name: "The Shawshank Redemption",
    });
    expect(movieLink).toHaveAttribute("href", "/movies/1");
  });

  it("should render empty state when no wanted movies", async () => {
    server.use(
      http.get("/api/movies/wanted", () => {
        return HttpResponse.json({
          data: [],
        });
      }),
    );

    customRender(<WantedMoviesView />);

    const table = await screen.findByRole("table");
    expect(table).toBeInTheDocument();

    const movieTitle = screen.queryByText("The Shawshank Redemption");
    expect(movieTitle).not.toBeInTheDocument();
  });

  it("shows the flow step per row, asking once for the page", async () => {
    const requests: string[][] = [];

    server.use(
      http.get("/api/movies/wanted", () =>
        HttpResponse.json({
          data: [101, 102].map((id) => ({
            radarrId: id,
            title: `Movie ${id}`,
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

    customRender(<WantedMoviesView />);

    expect(await screen.findByText("Translate: running")).toBeInTheDocument();
    expect(screen.getByText("Translate: queued #2")).toBeInTheDocument();
    expect(screen.getByText("Flow status")).toBeInTheDocument();
    expect(requests).toEqual([["movie", "101", "102"]]);
  });
});

describe("Wanted movies language badges", () => {
  it("say the language is missing", async () => {
    server.use(
      http.get("/api/movies/wanted", () =>
        HttpResponse.json({
          data: [
            {
              radarrId: 1,
              title: "Show",
              missing_subtitles: [{ code2: "es", name: "Spanish" }],
            },
          ],
          total: 1,
        }),
      ),
    );

    customRender(<WantedMoviesView />);

    expect(
      await screen.findByRole("button", { name: "es missing" }),
    ).toBeInTheDocument();
  });
});
