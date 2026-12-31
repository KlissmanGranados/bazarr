import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Group } from "@mantine/core";
import { stepOf } from "./flowSteps";

interface Props {
  status: FlowStatus.Series | undefined;
}

// How many of a series' episodes missing subtitles are in each flow state.
const SeriesFlowSummary: FunctionComponent<Props> = ({ status }) => {
  const { t } = useTranslation();

  if (!status || status.missing === 0) {
    return null;
  }

  const counts = [
    ...status.running.map(({ step, count }) => ({
      color: stepOf(step).color,
      count,
      text: t("{{step}}: {{count}} episodes running", {
        step: t(stepOf(step).label),
        count,
      }),
    })),
    {
      color: "blue",
      count: status.queued,
      text: t("{{count}} episodes queued", { count: status.queued }),
    },
    {
      color: "gray",
      count: status.backoff,
      text: t("{{count}} episodes waiting for the next attempt", {
        count: status.backoff,
      }),
    },
    {
      color: "red",
      count: status.noResult,
      text: t("{{count}} episodes with no result", { count: status.noResult }),
    },
    {
      color: "gray",
      count: status.idle,
      text: t("{{count}} episodes waiting for search", { count: status.idle }),
    },
  ];
  const running = status.running.length;

  return (
    <Group gap="xs">
      {counts.map((item, index) => {
        // A running step is listed whatever its count.
        if (index >= running && item.count === 0) {
          return null;
        }

        return (
          <Badge key={item.text} variant="light" color={item.color}>
            {item.text}
          </Badge>
        );
      })}
    </Group>
  );
};

export default SeriesFlowSummary;
