import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { vi } from "vitest";
import api from "@/apis/raw";
import { customRender, screen, waitFor } from "@/tests";
import server from "@/tests/mocks/node";
import BlacklistSeriesView from ".";

describe("Blacklist Series", () => {
  it("should render without blacklisted series", async () => {
    server.use(
      http.get("/api/episodes/blacklist", () => {
        return HttpResponse.json({
          data: [],
        });
      }),
    );

    customRender(<BlacklistSeriesView />);

    await waitFor(() => {
      expect(
        screen.getByText("No blacklisted series subtitles"),
      ).toBeInTheDocument();
    });
  });

  it("should render with blacklisted series", async () => {
    server.use(
      http.get("/api/episodes/blacklist", () => {
        // TODO: Replace with Factory
        return HttpResponse.json({
          data: [
            {
              seriesTitle: "Dragon Ball DAIMA",
              episode_number: "1x14",
              episodeTitle: "Taboo",
              sonarrSeriesId: 56,
              provider: "animetosho",
              subs_id:
                "https://animetosho.org/storage/attach/0022fd50/2293072.xz",
              language: {
                name: "English",
                code2: "en",
                code3: "eng",
                forced: false,
                hi: false,
              },
              timestamp: "now",
              parsed_timestamp: "01/24/25 01:38:03",
            },
          ],
        });
      }),
    );

    customRender(<BlacklistSeriesView />);

    await waitFor(() => {
      expect(screen.getByText("Anime Tosho")).toBeInTheDocument();
    });
  });
});

describe("Blacklist Series removal", () => {
  it("takes one entry off the blacklist", async () => {
    const remove = vi
      .spyOn(api.episodes, "deleteBlacklist")
      .mockResolvedValue();
    server.use(
      http.get("/api/episodes/blacklist", () =>
        HttpResponse.json({
          data: [{ provider: "opensubtitles", subs_id: "wrong" }],
        }),
      ),
    );
    customRender(<BlacklistSeriesView />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Remove from Blacklist" }),
    );

    await waitFor(() =>
      expect(remove.mock.calls).toEqual([
        [false, { provider: "opensubtitles", subsId: "wrong" }],
      ]),
    );
    remove.mockRestore();
  });
});

describe("Blacklist Series provider names", () => {
  it.each([
    ["opensubtitlescom", "OpenSubtitles.com"],
    ["someprovider", "someprovider"],
  ])("names %s as %s", async (provider, name) => {
    server.use(
      http.get("/api/episodes/blacklist", () =>
        HttpResponse.json({ data: [{ provider, subs_id: "1" }] }),
      ),
    );

    customRender(<BlacklistSeriesView />);

    expect(await screen.findByText(name)).toBeInTheDocument();
  });
});
