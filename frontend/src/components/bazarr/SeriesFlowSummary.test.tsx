import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import SeriesFlowSummary from "./SeriesFlowSummary";

const empty: FlowStatus.Series = {
  seriesId: 1,
  missing: 0,
  running: [],
  queued: 0,
  backoff: 0,
  noResult: 0,
  idle: 0,
};

describe("SeriesFlowSummary", () => {
  it("counts the episodes in each state", () => {
    customRender(
      <SeriesFlowSummary
        status={{
          ...empty,
          missing: 15,
          running: [
            { step: "search", count: 1 },
            { step: "audio", count: 2 },
          ],
          queued: 3,
          backoff: 4,
          noResult: 5,
          idle: 6,
        }}
      />,
    );

    [
      "Search online: 1 episode running",
      "Generate from audio: 2 episodes running",
      "3 episodes queued",
      "4 episodes waiting for the next attempt",
      "5 episodes with no result",
      "6 episodes waiting for search",
    ].forEach((text) => expect(screen.getByText(text)).toBeInTheDocument());
  });

  it("says episode for a single one", () => {
    customRender(
      <SeriesFlowSummary status={{ ...empty, missing: 1, idle: 1 }} />,
    );

    expect(
      screen.getByText("1 episode waiting for search"),
    ).toBeInTheDocument();
  });

  it("says nothing when nothing is missing", () => {
    customRender(<SeriesFlowSummary status={empty} />);

    expect(
      screen.queryByText(/running|queued|result|waiting/),
    ).not.toBeInTheDocument();
  });
});
