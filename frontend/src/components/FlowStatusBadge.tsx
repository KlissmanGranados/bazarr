import { FunctionComponent, useState } from "react";
import {
  Badge,
  List,
  Popover,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { useUncontrolled } from "@mantine/hooks";
import { useLanguages } from "@/apis/hooks";
import { LANE_STEP, stepOf } from "@/components/bazarr/flowSteps";
import { createLanguageNameResolver } from "@/utilities/languages";

interface Props {
  status: FlowStatus.Item | undefined;
  /** Reference time in ms for relative times; defaults to mount time. */
  now?: number;
  /** Controlled open state of the details, for tables that rebuild cells. */
  opened?: boolean;
  onOpenedChange?: (opened: boolean) => void;
}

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

/** The step a running or queued item is at. */
const currentStep = (status: FlowStatus.Item) =>
  status.step ?? LANE_STEP[status.lane ?? "search"];

// The step the details speak of: the current one, or else the last that ran.
const detailStep = (status: FlowStatus.Item) => {
  const active = status.state === "running" || status.state === "queued";
  const id = active ? currentStep(status) : status.last?.stage;
  const { label, group } = stepOf(id);
  return group
    ? `${active ? "Step" : "Last step"}: ${label}, in ${group}`
    : null;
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

// Null when there is nothing worth saying.
const describe = (status: FlowStatus.Item, now: Date) => {
  switch (status.state) {
    case "running":
    case "queued": {
      const step = stepOf(currentStep(status));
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
          // Sync and Fixes work on a subtitle, they do not find one.
          last.status === "already_resolved" ||
          last.stage === "sync" ||
          last.stage === "fixes"
            ? "Found"
            : `${stepOf(last.stage).label}: found`,
      };
    }
    default:
      return { color: "gray", text: "Status unknown" };
  }
};

// A missing language is stored as "es", "es:hi" or "es:forced".
const MissingLanguages: FunctionComponent<{ missing: string[] }> = ({
  missing,
}) => {
  const { data: languages } = useLanguages();
  const nameOf = createLanguageNameResolver(languages ?? []);

  const names = missing.map((item) => {
    const [code, flag] = item.split(":");
    const suffix = flag === "hi" ? " HI" : flag === "forced" ? " Forced" : "";
    return nameOf(code) + suffix;
  });

  return <Text size="sm">Missing: {names.join(", ")}</Text>;
};

const FlowStatusBadge: FunctionComponent<Props> = ({
  status,
  now,
  opened,
  onOpenedChange,
}) => {
  const [isOpened, setOpened] = useUncontrolled({
    value: opened,
    defaultValue: false,
    onChange: onOpenedChange,
  });
  // Reference time in ms; callers pass the time the status was fetched.
  const [mounted] = useState(() => Date.now());
  const reference = new Date(now ?? mounted);

  const description = status && describe(status, reference);

  if (!status || !description) {
    return null;
  }

  const { color, text } = description;
  const step = detailStep(status);

  return (
    <Popover
      withArrow
      shadow="md"
      width={300}
      opened={isOpened}
      onChange={setOpened}
    >
      <Popover.Target>
        {/* The button is the touch target: 44px tall on phones. */}
        <UnstyledButton
          mih={{ base: 44, sm: "auto" }}
          onClick={() => setOpened(!isOpened)}
        >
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
          {step && (
            <Text size="sm" fw={600}>
              {step}
            </Text>
          )}
          {status.missing.length > 0 && (
            <MissingLanguages missing={status.missing} />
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
            !step && (
              <Text size="sm" c="dimmed">
                No subtitle flow step has run for this item yet.
              </Text>
            )
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
};

export default FlowStatusBadge;
