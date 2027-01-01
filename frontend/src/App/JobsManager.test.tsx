import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it, vi } from "vitest";
import queryClient from "@/apis/queries";
import api from "@/apis/raw";
import { customRender, screen, waitFor, within } from "@/tests";
import server from "@/tests/mocks/node";
import JobsManager from "./JobsManager";

const media: System.JobMedia = {
  type: "episode",
  series_id: 7,
  media_id: 42,
  title: "Show",
  year: "2020",
  season: 2,
  episode: 3,
  episode_title: "Pilot",
};

const job = (more: Partial<System.Jobs>): System.Jobs => ({
  job_id: 1,
  job_name: "Syncing /tv/show/ep.es.srt",
  status: "running",
  last_run_time: "2030-01-01T10:00:00",
  is_cancellable: true,
  is_progress: true,
  is_signalr: false,
  progress_value: 1,
  progress_max: 4,
  progress_message: "Reading the audio",
  duration: 75,
  queue_lane: null,
  flow_step: null,
  media,
  paths: ["/tv/show/ep.es.srt"],
  ...more,
});

const open = (...jobs: System.Jobs[]) => {
  const onClose = vi.fn();
  server.use(
    http.get("/api/system/jobs", () => HttpResponse.json({ data: jobs })),
    http.get("/api/subtitles/rejected", () =>
      HttpResponse.json({ data: [], total: 0, files: 0, last_id: 0 }),
    ),
  );
  customRender(<JobsManager opened onClose={onClose} />);
  return onClose;
};

describe("Jobs drawer", () => {
  beforeEach(() => {
    queryClient.clear();
    window.history.replaceState(null, "", "/");
  });

  it.each(["running", "pending", "completed", "canceled"])(
    "links a %s job to its series, with its file and what it does",
    async (status) => {
      const onClose = open(job({ status }));

      const link = await screen.findByRole("link", {
        name: "Show - 2x03 - Pilot",
      });
      expect(link).toHaveAttribute("href", "/series/7");
      expect(screen.getByText("ep.es.srt")).toBeVisible();
      expect(screen.getByText("Syncing")).toBeVisible();
      expect(screen.getByText("Reading the audio")).toBeVisible();

      await userEvent.click(link);
      expect(onClose).toHaveBeenCalledOnce();
    },
  );

  it("links a movie", async () => {
    open(
      job({
        job_name: "[Search] Film",
        media: { ...media, type: "movie", media_id: 5, title: "Film" },
        paths: [],
      }),
    );

    expect(await screen.findByRole("link", { name: "Film" })).toHaveAttribute(
      "href",
      "/movies/5",
    );
    expect(screen.getByText("Search")).toBeVisible();
  });

  it("shows the name of a job that is not about one media", async () => {
    open(
      job({ job_name: "Syncing series with Sonarr", media: null, paths: [] }),
    );

    expect(await screen.findByText("Syncing series with Sonarr")).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("shows the progress while it runs, and the duration once done", async () => {
    open(job({}), job({ job_id: 2, status: "completed" }));

    expect(await screen.findByText("25%")).toBeVisible();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(screen.getAllByText("Duration: 1m 15s")).toHaveLength(1);
  });

  it("moves and cancels a waiting job, and cancels a running one", async () => {
    const act = vi.spyOn(api.system, "actionOnJobs").mockResolvedValue();
    const remove = vi.spyOn(api.system, "deleteJobs").mockResolvedValue();
    open(job({}), job({ job_id: 2, status: "pending" }));
    await screen.findByText("25%");
    const choose = async (index: number, name: string) => {
      await userEvent.click(
        screen.getAllByRole("button", { name: "More" })[index],
      );
      await userEvent.click(
        await screen.findByRole("menuitem", { name, hidden: true }),
      );
    };
    const confirm = async (name: string) => {
      const dialog = await screen.findByRole("dialog", { name: "Cancel Job" });
      await userEvent.click(within(dialog).getByRole("button", { name }));
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
    };

    await choose(1, "Move to top");
    await waitFor(() => expect(act).toHaveBeenCalledWith(2, "move_top"));
    await choose(1, "Cancel");
    await confirm("Cancel Job");
    await waitFor(() => expect(remove).toHaveBeenCalledWith(2));
    await choose(0, "Cancel");
    await confirm("Cancel");
    await waitFor(() => expect(act).toHaveBeenCalledWith(1, "cancel"));
  });
});
