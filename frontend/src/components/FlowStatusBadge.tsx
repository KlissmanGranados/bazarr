import { FunctionComponent, useState } from "react";
import { Badge, List, Popover, Stack, Text } from "@mantine/core";

interface Props {
  status: FlowStatus.Item | undefined;
  /** Reference time in ms for relative times; defaults to mount time. */
  now?: number;
}

const LANE_COLOR: Record<FlowStatus.Lane, string> = {
  search: "blue",
  translate: "green",
  whisper: "yellow",
};

const LANE_LABEL: Record<FlowStatus.Lane, string> = {
  search: "Search",
  translate: "Translate",
  whisper: "Whisper",
};

const formatRelative = (target: string, now: Date) => {
  const minutes = Math.max(
    1,
    Math.round((new Date(target).getTime() - now.getTime()) / 60_000),
  );
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
};

const describe = (status: FlowStatus.Item, now: Date) => {
  const lane = status.lane ?? "search";
  switch (status.state) {
    case "running":
      return { color: LANE_COLOR[lane], text: `${LANE_LABEL[lane]}: running` };
    case "queued":
      return {
        color: LANE_COLOR[lane],
        text: `${LANE_LABEL[lane]}: queued${status.position ? ` #${status.position}` : ""}`,
      };
    case "backoff":
      return {
        color: "gray",
        text: status.nextAttemptAt
          ? `Next search in ${formatRelative(status.nextAttemptAt, now)}`
          : "Waiting to search again",
      };
    default:
      return { color: "gray", text: "Waiting for search" };
  }
};

const FlowStatusBadge: FunctionComponent<Props> = ({ status, now }) => {
  // Reference time in ms; callers pass the time the status was fetched.
  const [mounted] = useState(() => Date.now());
  const reference = new Date(now ?? mounted);

  if (!status || status.state === "resolved") {
    return null;
  }

  const { color, text } = describe(status, reference);

  return (
    <Popover withArrow shadow="md" width={300}>
      <Popover.Target>
        <Badge
          component="button"
          type="button"
          variant="light"
          color={color}
          data-flow-color={color}
          style={{ cursor: "pointer" }}
        >
          {text}
        </Badge>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          {status.missing.length > 0 && (
            <Text size="sm">Missing: {status.missing.join(", ")}</Text>
          )}
          {status.reasons.length > 0 ? (
            <List size="sm">
              {status.reasons.map((reason) => (
                <List.Item key={reason}>{reason}</List.Item>
              ))}
            </List>
          ) : (
            <Text size="sm" c="dimmed">
              No pipeline step has run for this item yet.
            </Text>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
};

export default FlowStatusBadge;
