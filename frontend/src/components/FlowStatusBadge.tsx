import { FunctionComponent, useState } from "react";
import {
  Badge,
  List,
  Popover,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";

interface Props {
  status: FlowStatus.Item | undefined;
  /** Reference time in ms for relative times; defaults to mount time. */
  now?: number;
}

const STEPS: Record<FlowStatus.Step, { label: string; color: string }> = {
  existing: { label: "Existing subtitles", color: "blue" },
  search: { label: "Search online", color: "blue" },
  translate: { label: "Translate", color: "green" },
  audio: { label: "Generate from audio", color: "yellow" },
};

// Jobs that do not name their step are still told apart by their queue lane.
const LANE_STEP: Record<FlowStatus.Lane, FlowStatus.Step> = {
  search: "search",
  translate: "translate",
  whisper: "audio",
};

const UNKNOWN_STEP = { label: "Subtitle flow", color: "gray" };

const stepOf = (step: string | null | undefined) =>
  STEPS[step as FlowStatus.Step] ?? UNKNOWN_STEP;

const NO_RESULT_STATUSES = new Set([
  "no_result",
  "no_source",
  "whisper_empty",
  "whisper_unknown_language",
  "missing_source",
  "missing_video",
]);

const FOUND_STATUSES = new Set([
  "resolved",
  "completed",
  "resolved_by_whisper",
  "already_resolved",
]);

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

// Null when there is nothing worth saying.
const describe = (status: FlowStatus.Item, now: Date) => {
  switch (status.state) {
    case "running":
    case "queued": {
      const step = stepOf(
        status.step ?? LANE_STEP[status.lane ?? ("search" as const)],
      );
      const position =
        status.state === "queued" && status.position
          ? ` #${status.position}`
          : "";
      return {
        color: step.color,
        text: `${step.label}: ${status.state}${position}`,
      };
    }
    case "backoff":
      return {
        color: "gray",
        text: status.nextAttemptAt
          ? `Next attempt in ${formatRelative(status.nextAttemptAt, now)}`
          : "Waiting for the next attempt",
      };
    case "idle":
      return NO_RESULT_STATUSES.has(status.last?.status ?? "")
        ? { color: "red", text: "No result" }
        : { color: "gray", text: "Waiting for search" };
    case "resolved": {
      // Found is only claimed for what a step of the flow reported.
      const last = status.last;
      if (!last || !FOUND_STATUSES.has(last.status)) return null;
      return {
        color: "teal",
        text:
          last.status === "already_resolved"
            ? "Found"
            : `${stepOf(last.stage).label}: found`,
      };
    }
    default:
      return { color: "gray", text: "Status unknown" };
  }
};

const FlowStatusBadge: FunctionComponent<Props> = ({ status, now }) => {
  // Reference time in ms; callers pass the time the status was fetched.
  const [mounted] = useState(() => Date.now());
  const reference = new Date(now ?? mounted);

  const description = status && describe(status, reference);

  if (!status || !description) {
    return null;
  }

  const { color, text } = description;

  return (
    <Popover withArrow shadow="md" width={300}>
      <Popover.Target>
        {/* The button is the touch target: 44px tall on phones. */}
        <UnstyledButton mih={{ base: 44, sm: "auto" }}>
          <Badge
            variant="light"
            color={color}
            data-flow-color={color}
            h="auto"
            styles={{ label: { whiteSpace: "normal" } }}
            style={{ cursor: "pointer" }}
          >
            {text}
          </Badge>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="xs">
          {status.missing.length > 0 && (
            <Text size="sm">Missing: {status.missing.join(", ")}</Text>
          )}
          {status.state === "backoff" && status.nextAttemptAt && (
            <Text size="sm">
              Next attempt: {new Date(status.nextAttemptAt).toLocaleString()}
            </Text>
          )}
          {status.reasons.length > 0 ? (
            <List size="sm">
              {status.reasons.map((reason) => (
                <List.Item key={reason}>{reason}</List.Item>
              ))}
            </List>
          ) : (
            <Text size="sm" c="dimmed">
              No subtitle flow step has run for this item yet.
            </Text>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
};

export default FlowStatusBadge;
