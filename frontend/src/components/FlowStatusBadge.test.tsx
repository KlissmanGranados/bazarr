import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import FlowStatusBadge from "./FlowStatusBadge";

const base: FlowStatus.Item = {
  id: 1,
  state: "idle",
  lane: null,
  step: null,
  position: null,
  nextAttemptAt: null,
  missing: ["es"],
  last: null,
  reasons: [],
};

const render = (status: Partial<FlowStatus.Item>, now?: number) =>
  customRender(<FlowStatusBadge status={{ ...base, ...status }} now={now} />);

const colorOf = (text: string) =>
  screen
    .getByText(text)
    .closest(".mantine-Badge-root")
    ?.getAttribute("data-flow-color");

const last = (
  stage: FlowStatus.Step,
  status: string,
): FlowStatus.Item["last"] => ({ stage, status, at: "2026-01-01T00:00:00" });

const steps = [
  ["existing", "Existing subtitles", "blue", "Obtain"],
  ["search", "Search online", "blue", "Obtain"],
  ["audio", "Generate from audio", "yellow", "Obtain"],
  ["sync", "Timing sync", "cyan", "Process"],
  ["translate", "Translate", "green", "Process"],
  ["fixes", "Fixes", "grape", "Process"],
] as const;

const openDetail = () => userEvent.click(screen.getByRole("button"));

describe("FlowStatusBadge", () => {
  it("renders nothing without a status", () => {
    customRender(<FlowStatusBadge status={undefined} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing when nothing is missing and no step ever ran", () => {
    render({ state: "resolved", missing: [] });

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows waiting for search when idle", () => {
    render({});

    expect(screen.getByText("Waiting for search")).toBeInTheDocument();
  });

  it.each(steps)("names the running %s step", (step, label, color) => {
    render({ state: "running", lane: "search", step });

    expect(colorOf(`${label}: running`)).toBe(color);
  });

  it.each(steps)("names the queued %s step", (step, label) => {
    render({ state: "queued", step, position: 3 });

    expect(screen.getByText(`${label}: queued #3`)).toBeInTheDocument();
  });

  it.each([
    ["search", "Search online"],
    ["translate", "Translate"],
    ["whisper", "Generate from audio"],
  ] as const)("names the step from the %s lane alone", (lane, label) => {
    render({ state: "queued", lane });

    expect(screen.getByText(`${label}: queued`)).toBeInTheDocument();
  });

  it.each([
    ["existing", "Existing subtitles: found"],
    ["search", "Search online: found"],
    ["audio", "Generate from audio: found"],
    ["translate", "Translate: found"],
    // These two only work on a subtitle another step got.
    ["sync", "Found"],
    ["fixes", "Found"],
  ] as const)("says what was found after the %s step", (step, text) => {
    render({ state: "resolved", missing: [], last: last(step, "resolved") });

    expect(colorOf(text)).toBe("teal");
  });

  it("says found without a step when the subtitle was already there", () => {
    render({
      state: "resolved",
      missing: [],
      last: last("audio", "already_resolved"),
    });

    expect(screen.getByText("Found")).toBeInTheDocument();
  });

  it.each([
    "no_result",
    "no_source",
    "whisper_empty",
    "whisper_unknown_language",
    "missing_source",
    "missing_video",
  ])("says no result after %s and lists the reasons", async (status) => {
    render({ last: last("audio", status), reasons: [`Reason ${status}`] });

    expect(colorOf("No result")).toBe("red");

    await userEvent.click(screen.getByRole("button"));

    expect(await screen.findByText(`Reason ${status}`)).toBeInTheDocument();
    expect(screen.getByText("Missing: es")).toBeInTheDocument();
  });

  it("shows when the next attempt is", async () => {
    const now = new Date("2026-01-01T00:00:00Z").getTime();
    const next = new Date(now + 2 * 3600 * 1000 + 60_000);
    render(
      {
        state: "backoff",
        nextAttemptAt: next.toISOString(),
        last: last("search", "no_result"),
      },
      now,
    );

    expect(colorOf("Next attempt in 2 h")).toBe("gray");

    await userEvent.click(screen.getByRole("button"));

    expect(
      await screen.findByText(`Next attempt: ${next.toLocaleString()}`),
    ).toBeInTheDocument();
  });

  it("falls back for a step the screen does not know", () => {
    render({ state: "running", step: "ocr" as FlowStatus.Step });

    expect(colorOf("Subtitle flow: running")).toBe("gray");
  });

  it("falls back for a state the screen does not know", () => {
    render({ state: "paused" as FlowStatus.State });

    expect(screen.getByText("Status unknown")).toBeInTheDocument();
  });

  it("keeps waiting for a result the screen does not know", () => {
    render({ last: last("search", "brand_new") });

    expect(screen.getByText("Waiting for search")).toBeInTheDocument();
  });

  it("speaks of the flow, not of a pipeline", async () => {
    render({});

    await userEvent.click(screen.getByRole("button"));

    expect(
      await screen.findByText(
        "No subtitle flow step has run for this item yet.",
      ),
    ).toBeInTheDocument();
  });

  it.each(steps)(
    "details the running %s step and its group",
    async (step, label, _color, group) => {
      render({ state: "running", step });

      await openDetail();

      expect(
        await screen.findByText(`Step: ${label}, in ${group}`),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("No subtitle flow step has run for this item yet."),
      ).not.toBeInTheDocument();
    },
  );

  it.each(steps)(
    "details the queued %s step and its group",
    async (step, label, _color, group) => {
      render({
        state: "queued",
        step,
        last: last("existing", "no_result"),
        reasons: ["Why"],
      });

      await openDetail();

      expect(
        await screen.findByText(`Step: ${label}, in ${group}`),
      ).toBeInTheDocument();
      expect(screen.getByText("Why")).toBeInTheDocument();
      expect(screen.queryByText(/^Last step:/)).not.toBeInTheDocument();
    },
  );

  it.each(steps)(
    "details the %s step that ran last and its group",
    async (step, label, _color, group) => {
      render({ last: last(step, "no_result"), reasons: ["Why"] });

      await openDetail();

      expect(
        await screen.findByText(`Last step: ${label}, in ${group}`),
      ).toBeInTheDocument();
    },
  );

  it.each([
    ["backoff", { state: "backoff", nextAttemptAt: "2030-01-01T00:00:00Z" }],
    ["resolved", { state: "resolved", missing: [] }],
    ["idle", { state: "idle" }],
    ["unknown", { state: "paused" as FlowStatus.State }],
  ] satisfies [string, Partial<FlowStatus.Item>][])(
    "details the last step in the %s state",
    async (_, status) => {
      render({ ...status, last: last("fixes", "completed") });

      await openDetail();

      expect(
        await screen.findByText("Last step: Fixes, in Process"),
      ).toBeInTheDocument();
    },
  );

  it("details the step told apart by its lane alone", async () => {
    render({ state: "queued", lane: "whisper" });

    await openDetail();

    expect(
      await screen.findByText("Step: Generate from audio, in Obtain"),
    ).toBeInTheDocument();
  });

  it("names no step or group for one the screen does not know", async () => {
    render({ state: "running", step: "ocr" as FlowStatus.Step });

    await openDetail();

    expect(
      await screen.findByText(
        "No subtitle flow step has run for this item yet.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^(Last step|Step):/)).not.toBeInTheDocument();
  });
});

describe("FlowStatusBadge missing languages", () => {
  it("names them, keeping an unknown code", async () => {
    server.use(
      http.get("/api/system/languages", () =>
        HttpResponse.json([
          { code2: "es", code3: "spa", name: "Spanish", enabled: true },
        ]),
      ),
    );
    render({ missing: ["es", "es:hi", "es:forced", "qq"] });

    await openDetail();

    expect(
      await screen.findByText(
        "Missing: Spanish, Spanish HI, Spanish Forced, qq",
      ),
    ).toBeInTheDocument();
  });
});
