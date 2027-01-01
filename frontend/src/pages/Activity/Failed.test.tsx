import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import queryClient from "@/apis/queries";
import { QueryKeys } from "@/apis/queries/keys";
import api from "@/apis/raw";
import JobsManager from "@/App/JobsManager";
import { createDefaultReducer } from "@/modules/socketio/reducer";
import { customRender, screen, waitFor, within } from "@/tests";
import server from "@/tests/mocks/node";
import Failed from "./Failed";

const item = (
  id: number,
  more: Partial<RejectedSync.Item> = {},
): RejectedSync.Item => ({
  id,
  type: "episode",
  series_id: 7,
  media_id: 42,
  title: "Show",
  season: 2,
  episode: 3,
  episode_title: "Pilot",
  path: `/tv/show/ep${id}.es.srt`,
  language: "es",
  hi: false,
  reasons: [{ code: "offset", value: -42.13, limit: 30 }],
  provider: "opensubtitles",
  timestamp: "2030-01-01T10:00:00+00:00",
  ...more,
});

const failedJob = (id: number, title = "Syncing with Sonarr") =>
  item(id, {
    type: "job",
    series_id: null,
    media_id: null,
    title,
    path: null,
    language: null,
    provider: null,
    reasons: [{ code: "job", detail: "Connection refused" }],
  });

const ranges: [string | null, string | null][] = [];

const serve = (items: RejectedSync.Item[]) =>
  server.use(
    http.get("/api/subtitles/rejected", ({ request }) => {
      const { searchParams } = new URL(request.url);
      const start = Number(searchParams.get("start"));
      ranges.push([searchParams.get("start"), searchParams.get("length")]);
      return HttpResponse.json({
        data: items.slice(start, start + Number(searchParams.get("length"))),
        total: items.length,
        files: items.filter(({ type }) => type !== "job").length,
        last_id: Math.max(0, ...items.map(({ id }) => id)),
      });
    }),
    http.get("/api/subtitles/rejected/count", ({ request }) => {
      const { searchParams } = new URL(request.url);
      const numbers = (name: string) => searchParams.getAll(name).map(Number);
      const upTo = searchParams.get("up_to");
      const reached = items.filter(({ id }) =>
        upTo === null
          ? numbers("id[]").includes(id)
          : id <= Number(upTo) && !numbers("except[]").includes(id),
      );
      return HttpResponse.json({
        total: reached.length,
        files: reached.filter(({ type }) => type !== "job").length,
      });
    }),
    http.get("/api/system/jobs", () => HttpResponse.json({ data: [] })),
    http.get("/api/system/languages", () =>
      HttpResponse.json([{ code2: "es", name: "Spanish", enabled: true }]),
    ),
  );

const click = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

const choose = async (name: string) =>
  userEvent.click(await screen.findByRole("checkbox", { name }));

describe("What failed", () => {
  const act = vi.spyOn(api.subtitles, "actOnRejected");

  beforeEach(() => {
    queryClient.clear();
    act.mockReset().mockResolvedValue();
    ranges.length = 0;
  });

  it("says so when there are none", async () => {
    serve([]);
    customRender(<Failed />);

    expect(await screen.findByText("Nothing has failed.")).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows the media, the file, its language and why it was rejected", async () => {
    serve([item(1)]);
    customRender(<Failed />);

    expect(
      await screen.findByRole("link", { name: "Show - 2x03 - Pilot" }),
    ).toHaveAttribute("href", "/series/7");
    expect(screen.getByText("ep1.es.srt")).toBeVisible();
    expect(await screen.findByText("Spanish")).toBeVisible();
    expect(
      screen.getByText("Offset of 42.1 s, above the limit of 30 s"),
    ).toBeVisible();
    expect(screen.getByText("From opensubtitles")).toBeVisible();
  });

  it.each([
    [
      { code: "score", value: -3, limit: 0 },
      "Match score of -3, below the minimum of 0",
    ],
    [
      { code: "framerate", value: 0.25, limit: 0.1 },
      "Framerate deviation of 0.25, above the limit of 0.1",
    ],
    [
      { code: "unsure", detail: "only 3 cues" },
      "The sync engine was not sure of the result: only 3 cues",
    ],
    [
      { code: "error", detail: "FFmpeg not found" },
      "The sync could not run: FFmpeg not found",
    ],
    [{ code: "unknown" }, "The sync failed. See the log for the details."],
  ])("explains the reason %j", async (reason, text) => {
    serve([item(1, { reasons: [reason] })]);
    customRender(<Failed />);

    expect(await screen.findByText(text)).toBeVisible();
  });

  it.each([
    ["keeps", true],
    ["drops", false],
  ])(
    "asks before deleting: the user %s the blacklist",
    async (_, blacklist) => {
      serve([item(1)]);
      customRender(<Failed />);
      await screen.findByText("ep1.es.srt");

      await click("Delete...");
      const dialog = within(await screen.findByRole("dialog"));
      const choice = dialog.getByRole("checkbox", {
        name: "Also send to the blacklist",
      });
      expect(choice).toBeChecked();
      expect(act).not.toHaveBeenCalled();
      if (!blacklist) {
        await userEvent.click(choice);
      }
      await userEvent.click(dialog.getByRole("button", { name: "Delete" }));

      await waitFor(() =>
        expect(act.mock.calls).toEqual([["delete", { ids: [1] }, blacklist]]),
      );
    },
  );

  it("offers only to delete what no provider delivered", async () => {
    serve([item(1, { provider: null, type: "movie", title: "Film" })]);
    customRender(<Failed />);

    expect(
      await screen.findByText(
        "Not from a provider, there is nothing to blacklist",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Film" })).toHaveAttribute(
      "href",
      "/movies/42",
    );
    await click("Delete...");
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("checkbox")).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(act.mock.calls).toEqual([["delete", { ids: [1] }, false]]),
    );
  });

  it.each([
    ["Retry", "retry"],
    ["Dismiss", "dismiss"],
  ])("runs %s on one subtitle", async (label, action) => {
    serve([item(1)]);
    customRender(<Failed />);
    await screen.findByText("ep1.es.srt");

    await click(label);

    await waitFor(() =>
      expect(act.mock.calls).toEqual([[action, { ids: [1] }, undefined]]),
    );
  });

  it("acts on the chosen ones", async () => {
    serve([item(1), item(2), item(3, { provider: null })]);
    customRender(<Failed />);
    await choose("Select ep1.es.srt");
    await choose("Select ep3.es.srt");

    expect(screen.getByText("2 selected")).toBeVisible();
    await userEvent.click(
      screen.getAllByRole("button", { name: "Delete..." })[0],
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText("2 subtitle files will be deleted from disk."),
    ).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(act.mock.calls).toEqual([["delete", { ids: [1, 3] }, true]]),
    );
  });

  it("lists a job by its name and error, and only offers to dismiss it", async () => {
    serve([failedJob(1)]);
    customRender(<Failed />);

    expect(await screen.findByText("Syncing with Sonarr")).toBeVisible();
    expect(screen.getByText("Connection refused")).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete..." })).toBeNull();
    await click("Dismiss");

    await waitFor(() =>
      expect(act.mock.calls).toEqual([["dismiss", { ids: [1] }, undefined]]),
    );
  });

  describe("with several pages", () => {
    const many = [
      ...Array.from({ length: 58 }, (_, index) => item(60 - index)),
      failedJob(2),
      failedJob(1, "Another job"),
    ];

    it("asks the server for each page", async () => {
      serve(many);
      customRender(<Failed />);
      await screen.findByText("ep60.es.srt");
      expect(screen.queryByText("ep10.es.srt")).toBeNull();

      await click("2");

      expect(await screen.findByText("ep10.es.srt")).toBeVisible();
      expect(screen.queryByText("ep60.es.srt")).toBeNull();
      expect(ranges).toEqual([
        ["0", "50"],
        ["50", "50"],
      ]);
    });

    it("acts on everything, also on the other pages, but what is unchecked", async () => {
      serve(many);
      customRender(<Failed />);
      await choose("Select all (60)");
      expect(screen.getByText("60 selected")).toBeVisible();

      await click("2");
      const other = await screen.findByRole("checkbox", {
        name: "Select ep10.es.srt",
      });
      expect(other).toBeChecked();
      await userEvent.click(other);
      expect(screen.getByText("59 selected")).toBeVisible();
      await userEvent.click(
        screen.getAllByRole("button", { name: "Delete..." })[0],
      );
      const dialog = within(await screen.findByRole("dialog"));
      // the two jobs have no file
      expect(
        dialog.getByText("57 subtitle files will be deleted from disk."),
      ).toBeVisible();
      await userEvent.click(dialog.getByRole("button", { name: "Delete" }));

      await waitFor(() =>
        expect(act.mock.calls).toEqual([
          ["delete", { upTo: 60, except: [10] }, true],
        ]),
      );
    });

    it("keeps what was chosen in another page", async () => {
      serve(many);
      customRender(<Failed />);
      await choose("Select ep60.es.srt");
      await click("2");
      await choose("Select ep10.es.srt");

      await userEvent.click(
        screen.getAllByRole("button", { name: "Retry" })[0],
      );

      await waitFor(() =>
        expect(act.mock.calls).toEqual([
          ["retry", { ids: [60, 10] }, undefined],
        ]),
      );
    });

    it("does not choose what failed after everything was chosen", async () => {
      serve(many);
      customRender(<Failed />);
      await choose("Select all (60)");

      serve([item(61), ...many]);
      await queryClient.invalidateQueries();

      expect(
        await screen.findByRole("checkbox", { name: "Select ep61.es.srt" }),
      ).not.toBeChecked();
      expect(screen.getByText("60 selected")).toBeVisible();
    });
  });

  it("counts again when something chosen is settled meanwhile", async () => {
    serve([item(3), item(2), failedJob(1)]);
    customRender(<Failed />);
    await choose("Select all (3)");

    serve([item(3), failedJob(1)]);
    await queryClient.invalidateQueries();

    expect(await screen.findByText("2 selected")).toBeVisible();
    await userEvent.click(
      screen.getAllByRole("button", { name: "Delete..." })[0],
    );
    expect(
      within(await screen.findByRole("dialog")).getByText(
        "1 subtitle file will be deleted from disk.",
      ),
    ).toBeVisible();
  });

  it("forgets the selection once nothing of it is left", async () => {
    serve([item(2), item(1)]);
    customRender(<Failed />);
    await choose("Select all (2)");

    serve([item(3)]);
    await queryClient.invalidateQueries();

    const next = await screen.findByRole("checkbox", {
      name: "Select ep3.es.srt",
    });
    await waitFor(() => expect(next).toBeEnabled());
    expect(next).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled();
  });

  it("is listed in the jobs drawer with the reasons and a single link to the queue", async () => {
    serve([failedJob(7), ...[6, 5, 4, 3, 2, 1].map((id) => item(id))]);
    customRender(<JobsManager opened onClose={() => undefined} />);

    expect(await screen.findByText("Connection refused")).toBeVisible();
    expect(
      screen.getAllByText("Offset of 42.1 s, above the limit of 30 s"),
    ).toHaveLength(4);
    expect(screen.getByRole("heading", { name: "Failed" })).toBeVisible();
    expect(screen.getByText("7")).toBeVisible();
    expect(screen.getByText("And 2 more in the queue.")).toBeVisible();
    expect(screen.queryByText("Rejected")).toBeNull();
    expect(
      screen
        .getAllByRole("link")
        .filter((link) => link.getAttribute("href") === "/activity/queue"),
    ).toHaveLength(1);
  });

  it.each([
    ["rejected-syncs", [QueryKeys.Subtitles, QueryKeys.Rejected]],
    [
      "episode-blacklist",
      [QueryKeys.Series, QueryKeys.Episodes, QueryKeys.Blacklist],
    ],
    ["movie-blacklist", [QueryKeys.Movies, QueryKeys.Blacklist]],
  ])("refreshes what the %s event changed", (event, queryKey) => {
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    createDefaultReducer()
      .find(({ key }) => key === event)
      ?.any?.();

    expect(invalidate).toHaveBeenCalledWith({ queryKey });
  });
});

describe("Failed items request", () => {
  it("sends what the API expects", async () => {
    const sent: [string, FormDataEntryValue][] = [];
    server.use(
      http.patch("/api/subtitles/rejected", async ({ request }) => {
        sent.push(...(await request.formData()).entries());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    vi.restoreAllMocks();

    await api.subtitles.actOnRejected("delete", { ids: [1, 3] }, true);

    expect(sent).toEqual([
      ["action", "delete"],
      ["id[]", "1"],
      ["id[]", "3"],
      ["blacklist", "true"],
    ]);

    sent.length = 0;
    await api.subtitles.actOnRejected("dismiss", { upTo: 9, except: [] });

    expect(sent).toEqual([
      ["action", "dismiss"],
      ["up_to", "9"],
      ["blacklist", "false"],
    ]);

    sent.length = 0;
    await api.subtitles.actOnRejected("dismiss", { upTo: 9, except: [4, 5] });

    expect(sent).toEqual([
      ["action", "dismiss"],
      ["up_to", "9"],
      ["except[]", "4"],
      ["except[]", "5"],
      ["blacklist", "false"],
    ]);
  });
});
