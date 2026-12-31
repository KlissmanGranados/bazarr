import { FunctionComponent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  List,
  Popover,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { useUncontrolled } from "@mantine/hooks";
import i18next from "i18next";
import { useLanguages } from "@/apis/hooks";
import { LANE_STEP, stepOf } from "@/components/bazarr/flowSteps";
import { t } from "@/i18n";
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
  if (!group) {
    return null;
  }

  const names = { step: t(label), group: t(group) };

  return active
    ? t("Step: {{step}}, in {{group}}", names)
    : t("Last step: {{step}}, in {{group}}", names);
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
      const name = t(step.label);
      const position = status.state === "queued" ? status.position : null;
      return {
        color: step.color,
        text:
          status.state === "running"
            ? t("{{step}}: running", { step: name })
            : position
              ? t("{{step}}: queued #{{position}}", { step: name, position })
              : t("{{step}}: queued", { step: name }),
      };
    }
    case "backoff":
      return {
        color: "gray",
        text: status.nextAttemptAt
          ? t("Next attempt in {{time}}", {
              time: formatRelative(status.nextAttemptAt, now),
            })
          : t("Waiting for the next attempt"),
      };
    case "idle":
      return NO_RESULT_STATUSES.has(status.last?.status ?? "")
        ? { color: "red", text: t("No result") }
        : { color: "gray", text: t("Waiting for search") };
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
            ? t("Found")
            : t("{{step}}: found", { step: t(stepOf(last.stage).label) }),
      };
    }
    default:
      return { color: "gray", text: t("Status unknown") };
  }
};

// A missing language is stored as "es", "es:hi" or "es:forced".
const MissingLanguages: FunctionComponent<{ missing: string[] }> = ({
  missing,
}) => {
  const { t } = useTranslation();
  const { data: languages } = useLanguages();
  const nameOf = createLanguageNameResolver(languages ?? []);

  const names = missing.map((item) => {
    const [code, flag] = item.split(":");
    const language = nameOf(code);
    if (flag === "forced") {
      return t("{{language}} Forced", { language });
    }
    return flag === "hi" ? `${language} HI` : language;
  });

  return (
    <Text size="sm">
      {t("Missing: {{languages}}", { languages: names.join(", ") })}
    </Text>
  );
};

const FlowStatusBadge: FunctionComponent<Props> = ({
  status,
  now,
  opened,
  onOpenedChange,
}) => {
  // Re-renders the badge, and so its helpers, on a language change.
  const { t } = useTranslation();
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
              {t("Next attempt: {{date}}", {
                date: new Date(status.nextAttemptAt).toLocaleString(
                  // English keeps the format of the browser, as it always did.
                  i18next.language === "en" ? undefined : i18next.language,
                ),
              })}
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
                {t("No subtitle flow step has run for this item yet.")}
              </Text>
            )
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
};

export default FlowStatusBadge;
