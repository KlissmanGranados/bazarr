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
import ActivityQueueView from "./Queue";
import styles from "./Queue.module.scss";

const job = (id: number, name: string, more: Partial<System.Jobs> = {}) => ({
  job_id: id,
  job_name: name,
  status: "pending",
  last_run_time: "2030-01-01T10:00:00+00:00",
  is_cancellable: false,
  is_progress: false,
  is_signalr: false,
  progress_value: 0,
  progress_max: 0,
  progress_message: "",
  duration: 0,
  queue_lane: null,
  flow_step: null,
  ...more,
});

const jobs = [
  job(1, "Searching One", {
    status: "running",
    queue_lane: "search",
    flow_step: "search",
    is_cancellable: true,
    is_progress: true,
    progress_value: 3,
    progress_max: 6,
    progress_message: "3 of 6 providers",
  }),
  job(2, "Searching Two", { queue_lane: "search", flow_step: "search" }),
  job(3, "Searching Three", { queue_lane: "search", flow_step: "search" }),
  job(4, "Translating One", {
    queue_lane: "translate",
    flow_step: "translate",
  }),
  job(5, "Indexing", { status: "running" }),
  job(6, "Stale audio", { queue_lane: "whisper", flow_step: "audio" }),
  job(7, "Broken job", { status: "failed" }),
  job(8, "Done job", { status: "completed" }),
  job(9, "Stopped job", { status: "canceled" }),
];

const flow = {
  obtain_order: ["existing", "search", "audio"],
  process_order: ["translate", "sync", "fixes"],
  existing_enabled: true,
  search_enabled: true,
  audio_enabled: false,
  sync_enabled: false,
  translate_enabled: true,
  fixes_enabled: false,
  existing_wait_for: [],
  search_wait_for: [],
  audio_wait_for: [],
  sync_wait_for: [],
  translate_wait_for: [],
  fixes_wait_for: [],
};

const allOn = {
  ...flow,
  audio_enabled: true,
  sync_enabled: true,
  fixes_enabled: true,
};

const serve = (saved: object, queued: object[] = jobs) =>
  server.use(
    http.get("/api/system/settings", () =>
      HttpResponse.json({ general: {}, flow: saved }),
    ),
    http.get("/api/system/jobs", () => HttpResponse.json({ data: queued })),
    http.get("/api/subtitles/rejected", () =>
      HttpResponse.json({ data: [], total: 0, files: 0, last_id: 0 }),
    ),
  );

const regionNames = (scope: HTMLElement = document.body) =>
  within(scope)
    .queryAllByRole("region")
    .map((region) => region.getAttribute("aria-label"));

const column = (name: string) => within(screen.getByRole("region", { name }));

const renderQueue = async () => {
  customRender(<ActivityQueueView />);
  await screen.findByText("Searching One");
};

const confirm = async (name: string) =>
  userEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name }),
  );

describe("Activity queue", () => {
  const actionOnJobs = vi.spyOn(api.system, "actionOnJobs");
  const deleteJobs = vi.spyOn(api.system, "deleteJobs");

  beforeEach(() => {
    actionOnJobs.mockReset().mockResolvedValue();
    deleteJobs.mockReset().mockResolvedValue();
    serve(flow);
  });

  it("groups the enabled steps under Obtain and Process, then Other", async () => {
    await renderQueue();

    expect(regionNames()).toEqual([
      "Obtain",
      "Existing subtitles",
      "Search online",
      "Process",
      "Translate",
      "Other",
      "Failed",
      "Recent",
    ]);
  });

  it("lists all six steps in the saved order of each group", async () => {
    serve({
      ...allOn,
      obtain_order: ["audio", "search", "existing"],
      process_order: ["fixes", "translate", "sync"],
    });
    await renderQueue();

    expect(regionNames(screen.getByRole("region", { name: "Obtain" }))).toEqual(
      ["Generate from audio", "Search online", "Existing subtitles"],
    );
    expect(
      regionNames(screen.getByRole("region", { name: "Process" })),
    ).toEqual(["Fixes", "Translate", "Timing sync"]);
  });

  it("runs a step after what it waits for", async () => {
    serve({
      ...allOn,
      process_order: ["fixes", "translate", "sync"],
      translate_wait_for: ["sync"],
    });
    await renderQueue();

    expect(
      regionNames(screen.getByRole("region", { name: "Process" })),
    ).toEqual(["Fixes", "Timing sync", "Translate"]);
  });

  it("puts the job of every step in its column and unknown ones in Other", async () => {
    const names = {
      existing: "Existing subtitles",
      search: "Search online",
      audio: "Generate from audio",
      sync: "Timing sync",
      translate: "Translate",
      fixes: "Fixes",
      ocr: "Other",
    };
    serve(
      allOn,
      Object.keys(names).map((step, index) =>
        job(index + 1, `Job ${step}`, { flow_step: step }),
      ),
    );
    customRender(<ActivityQueueView />);
    await screen.findByText("Job ocr");

    Object.entries(names).forEach(([step, name]) =>
      expect(column(name).getByText(`Job ${step}`)).toBeVisible(),
    );
  });

  it("omits a group with every step off", async () => {
    serve({ ...flow, translate_enabled: false });
    await renderQueue();

    expect(screen.queryByRole("region", { name: "Process" })).toBeNull();
  });

  it("puts each job in the column of its step, the rest in Other", async () => {
    await renderQueue();

    expect(column("Search online").getByText("Searching One")).toBeVisible();
    expect(column("Translate").getByText("Translating One")).toBeVisible();
    expect(column("Other").getByText("Indexing")).toBeVisible();
    // Its step is off, so it has no column of its own.
    expect(column("Other").getByText("Stale audio")).toBeVisible();
    expect(
      column("Search online").getByText("1 running, 2 waiting"),
    ).toBeVisible();
  });

  it("shows the waiting jobs in queue order with their position", async () => {
    await renderQueue();

    const items = column("Search online").getAllByRole("listitem");

    expect(items[0]).toHaveTextContent("1.Searching Two");
    expect(items[1]).toHaveTextContent("2.Searching Three");
  });

  it("shows the progress and message of a job that reports them", async () => {
    await renderQueue();

    const search = column("Search online");
    expect(search.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
    expect(search.getByText("3 of 6 providers")).toBeVisible();
    expect(column("Other").queryByRole("progressbar")).toBeNull();
  });

  it("lists completed and canceled jobs below: what failed has its own list", async () => {
    await renderQueue();

    const recent = column("Recent");
    expect(recent.queryByText("Broken job")).toBeNull();
    expect(recent.getByText("Done job")).toBeVisible();
    expect(recent.getByText("Stopped job")).toBeVisible();
  });

  it("links to the Subtitle flow settings", async () => {
    await renderQueue();

    expect(
      screen.getByRole("link", { name: "Change the order" }),
    ).toHaveAttribute("href", "/settings/subtitle-flow");
  });

  it("cancels a running job with the drawer's call", async () => {
    await renderQueue();

    await userEvent.click(
      column("Search online").getByRole("button", { name: "Cancel" }),
    );
    await confirm("Cancel job");

    await waitFor(() =>
      expect(actionOnJobs.mock.calls).toEqual([[1, "cancel"]]),
    );
  });

  it("removes a waiting job with the drawer's call", async () => {
    await renderQueue();

    await userEvent.click(
      column("Translate").getByRole("button", { name: "Remove" }),
    );
    await confirm("Remove");

    await waitFor(() => expect(deleteJobs.mock.calls).toEqual([[4]]));
  });

  it.each([
    ["Move to top", "move_top"],
    ["Move to bottom", "move_bottom"],
    ["Force start", "force_start"],
  ])("runs %s with the drawer's call", async (label, action) => {
    await renderQueue();

    await userEvent.click(
      column("Translate").getByRole("button", { name: "More" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: label, hidden: true }),
    );

    await waitFor(() => expect(actionOnJobs.mock.calls).toEqual([[4, action]]));
  });

  it("marks the actions as touch sized phone buttons", async () => {
    await renderQueue();

    ["Cancel", "Remove", "More"].forEach((name) => {
      expect(
        column("Search online").getAllByRole("button", { name })[0],
      ).toHaveClass(styles.action);
    });
  });

  it("is linked from the jobs drawer", async () => {
    customRender(<JobsManager opened onClose={() => undefined} />);

    expect(
      await screen.findByRole("link", { name: "Open the queue" }),
    ).toHaveAttribute("href", "/activity/queue");
  });
});

describe("jobs socket event", () => {
  it("keeps the lane and step of a job it did not know", () => {
    const reducer = createDefaultReducer().find((r) => r.key === "jobs");

    reducer?.update?.([
      {
        job_id: 1,
        status: "running",
        progress_value: 1,
        progress_max: 2,
        queue_lane: "search",
        flow_step: "search",
      },
    ] as never);

    expect(
      queryClient.getQueryData([QueryKeys.System, QueryKeys.Jobs]),
    ).toEqual([
      expect.objectContaining({ queue_lane: "search", flow_step: "search" }),
    ]);
  });
});

describe("Activity queue Other box", () => {
  it("is hidden when it has no job to show", async () => {
    serve(allOn, [job(1, "Done", { status: "completed" })]);

    customRender(<ActivityQueueView />);

    await screen.findByRole("region", { name: "Recent" });
    expect(
      screen.queryByRole("region", { name: "Other" }),
    ).not.toBeInTheDocument();
  });
});
