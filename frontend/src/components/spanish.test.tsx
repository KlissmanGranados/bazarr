import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import SeriesFlowSummary from "@/components/bazarr/SeriesFlowSummary";
import { changeLanguage } from "@/i18n";
import { customRender, screen } from "@/tests";

const status: FlowStatus.Series = {
  seriesId: 1,
  missing: 3,
  running: [{ step: "search", count: 1 }],
  queued: 2,
  backoff: 0,
  noResult: 0,
  idle: 0,
};

describe("shared components in Spanish", () => {
  afterEach(async () => {
    await act(() => changeLanguage("en"));
  });

  it("re-renders the flow summary in the chosen language", async () => {
    customRender(<SeriesFlowSummary status={status} />);

    expect(screen.getByText("2 episodes queued")).toBeInTheDocument();

    await act(() => changeLanguage("es"));

    expect(screen.getByText("2 episodios en cola")).toBeInTheDocument();
    expect(
      screen.getByText("Buscar en línea: 1 episodio en curso"),
    ).toBeInTheDocument();
  });
});
