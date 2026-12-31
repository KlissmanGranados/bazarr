import { FunctionComponent } from "react";
import { Badge, Group } from "@mantine/core";
import { stepOf } from "./flowSteps";

interface Props {
  status: FlowStatus.Series | undefined;
}

const episodes = (count: number) =>
  `${count} ${count === 1 ? "episode" : "episodes"}`;

// How many of a series' episodes missing subtitles are in each flow state.
const SeriesFlowSummary: FunctionComponent<Props> = ({ status }) => {
  if (!status || status.missing === 0) {
    return null;
  }

  const counts = [
    ...status.running.map(({ step, count }) => ({
      color: stepOf(step).color,
      text: `${stepOf(step).label}: ${episodes(count)} running`,
    })),
    { color: "blue", count: status.queued, text: "queued" },
    {
      color: "gray",
      count: status.backoff,
      text: "waiting for the next attempt",
    },
    { color: "red", count: status.noResult, text: "with no result" },
    { color: "gray", count: status.idle, text: "waiting for search" },
  ];

  return (
    <Group gap="xs">
      {counts.map((item) => {
        if ("count" in item && item.count === 0) {
          return null;
        }

        const text =
          "count" in item ? `${episodes(item.count)} ${item.text}` : item.text;

        return (
          <Badge key={text} variant="light" color={item.color}>
            {text}
          </Badge>
        );
      })}
    </Group>
  );
};

export default SeriesFlowSummary;
