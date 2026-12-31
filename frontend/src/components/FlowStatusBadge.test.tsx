import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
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
  ["existing", "Existing subtitles", "blue"],
  ["search", "Search online", "blue"],
  ["translate", "Translate", "green"],
  ["audio", "Generate from audio", "yellow"],
] as const;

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

  it.each(steps)("says the %s step found the subtitle", (step, label) => {
    render({ state: "resolved", missing: [], last: last(step, "resolved") });

    expect(colorOf(`${label}: found`)).toBe("teal");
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
});
