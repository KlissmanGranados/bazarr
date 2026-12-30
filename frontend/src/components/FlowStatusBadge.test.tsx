import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import FlowStatusBadge from "./FlowStatusBadge";

const base: FlowStatus.Item = {
  id: 1,
  state: "idle",
  lane: null,
  position: null,
  nextAttemptAt: null,
  missing: ["es"],
  last: null,
  reasons: [],
};

describe("FlowStatusBadge", () => {
  it("renders nothing when the subtitles are resolved", () => {
    customRender(
      <FlowStatusBadge status={{ ...base, state: "resolved", missing: [] }} />,
    );

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders nothing without a status", () => {
    customRender(<FlowStatusBadge status={undefined} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows waiting for search when idle", () => {
    customRender(<FlowStatusBadge status={base} />);

    expect(screen.getByText("Waiting for search")).toBeInTheDocument();
  });

  it.each([
    ["search", "Search", "blue"],
    ["translate", "Translate", "green"],
    ["whisper", "Audio", "yellow"],
  ] as const)("shows the %s lane color when running", (lane, label, color) => {
    customRender(
      <FlowStatusBadge status={{ ...base, state: "running", lane }} />,
    );

    const badge = screen
      .getByText(`${label}: running`)
      .closest(".mantine-Badge-root");
    expect(badge).toHaveAttribute("data-flow-color", color);
  });

  it("shows the queue position when queued", () => {
    customRender(
      <FlowStatusBadge
        status={{ ...base, state: "queued", lane: "whisper", position: 3 }}
      />,
    );

    expect(screen.getByText("Audio: queued #3")).toBeInTheDocument();
  });

  it("shows a relative time when in backoff", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const nowMs = now.getTime();
    const next = new Date(now.getTime() + 2 * 3600 * 1000 + 60_000);
    customRender(
      <FlowStatusBadge
        now={nowMs}
        status={{
          ...base,
          state: "backoff",
          nextAttemptAt: next.toISOString(),
        }}
      />,
    );

    const badge = screen.getByText("Next search in 2 h");
    expect(badge.closest(".mantine-Badge-root")).toHaveAttribute(
      "data-flow-color",
      "gray",
    );
  });

  it("lists the reasons in a popover", async () => {
    customRender(
      <FlowStatusBadge
        status={{
          ...base,
          state: "queued",
          lane: "whisper",
          position: 1,
          reasons: [
            "No subtitle online or on disk; waiting to generate it from audio",
          ],
          missing: ["es", "fr"],
        }}
      />,
    );

    await userEvent.click(screen.getByText("Audio: queued #1"));

    expect(
      await screen.findByText(
        "No subtitle online or on disk; waiting to generate it from audio",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Missing: es, fr")).toBeInTheDocument();
  });
});
