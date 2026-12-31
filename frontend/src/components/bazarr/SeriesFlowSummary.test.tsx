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
  it("counts the missing subtitles in each state", () => {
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
      "Search online: 1 running",
      "Generate from audio: 2 running",
      "3 queued",
      "4 waiting for the next attempt",
      "5 no result",
      "6 waiting for search",
    ].forEach((text) => expect(screen.getByText(text)).toBeInTheDocument());
  });

  it("says nothing when nothing is missing", () => {
    customRender(<SeriesFlowSummary status={empty} />);

    expect(
      screen.queryByText(/running|queued|result|waiting/),
    ).not.toBeInTheDocument();
  });
});
