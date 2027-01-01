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
import Rejected from "./Rejected";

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

const serve = (items: RejectedSync.Item[]) =>
  server.use(
    http.get("/api/subtitles/rejected", () =>
      HttpResponse.json({ data: items }),
    ),
    http.get("/api/system/jobs", () => HttpResponse.json({ data: [] })),
    http.get("/api/system/languages", () =>
      HttpResponse.json([{ code2: "es", name: "Spanish", enabled: true }]),
    ),
  );

const click = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

const choose = async (name: string) =>
  userEvent.click(await screen.findByRole("checkbox", { name }));

describe("Rejected subtitles", () => {
  const act = vi.spyOn(api.subtitles, "actOnRejected");

  beforeEach(() => {
    queryClient.clear();
    act.mockReset().mockResolvedValue();
  });

  it("says so when there are none", async () => {
    serve([]);
    customRender(<Rejected />);

    expect(await screen.findByText("No rejected subtitles.")).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows the media, the file, its language and why it was rejected", async () => {
    serve([item(1)]);
    customRender(<Rejected />);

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
    customRender(<Rejected />);

    expect(await screen.findByText(text)).toBeVisible();
  });

  it.each([
    ["keeps", true],
    ["drops", false],
  ])(
    "asks before deleting: the user %s the blacklist",
    async (_, blacklist) => {
      serve([item(1)]);
      customRender(<Rejected />);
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
        expect(act.mock.calls).toEqual([["delete", [1], blacklist]]),
      );
    },
  );

  it("offers only to delete what no provider delivered", async () => {
    serve([item(1, { provider: null, type: "movie", title: "Film" })]);
    customRender(<Rejected />);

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
      expect(act.mock.calls).toEqual([["delete", [1], false]]),
    );
  });

  it.each([
    ["Retry", "retry"],
    ["Dismiss", "dismiss"],
  ])("runs %s on one subtitle", async (label, action) => {
    serve([item(1)]);
    customRender(<Rejected />);
    await screen.findByText("ep1.es.srt");

    await click(label);

    await waitFor(() =>
      expect(act.mock.calls).toEqual([[action, [1], undefined]]),
    );
  });

  it("acts on the chosen ones", async () => {
    serve([item(1), item(2), item(3, { provider: null })]);
    customRender(<Rejected />);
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
      expect(act.mock.calls).toEqual([["delete", [1, 3], true]]),
    );
  });

  it("selects every item, also those not shown yet", async () => {
    serve(Array.from({ length: 22 }, (_, index) => item(index + 1)));
    customRender(<Rejected />);
    await screen.findByText("ep20.es.srt");
    expect(screen.queryByText("ep21.es.srt")).toBeNull();

    await choose("Select all");
    await userEvent.click(screen.getAllByRole("button", { name: "Retry" })[0]);

    await waitFor(() => expect(act.mock.calls[0]?.[1]).toHaveLength(22));
    await click("Show all (22)");
    expect(screen.getByText("ep22.es.srt")).toBeVisible();
  });

  it("is counted in the jobs drawer", async () => {
    serve([item(1), item(2)]);
    customRender(<JobsManager opened onClose={() => undefined} />);

    expect(
      await screen.findByRole("link", { name: "Review rejected subtitles" }),
    ).toHaveAttribute("href", "/activity/queue");
    expect(screen.getByText("2")).toBeVisible();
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

describe("Rejected subtitles request", () => {
  it("sends what the API expects", async () => {
    const sent: [string, FormDataEntryValue][] = [];
    server.use(
      http.patch("/api/subtitles/rejected", async ({ request }) => {
        sent.push(...(await request.formData()).entries());
        return new HttpResponse(null, { status: 204 });
      }),
    );
    vi.restoreAllMocks();

    await api.subtitles.actOnRejected("delete", [1, 3], true);

    expect(sent).toEqual([
      ["action", "delete"],
      ["id[]", "1"],
      ["id[]", "3"],
      ["blacklist", "true"],
    ]);
  });
});
