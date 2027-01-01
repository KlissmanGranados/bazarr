import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import TimeAgo from "react-timeago";
import {
  ActionIcon,
  Badge,
  Card,
  Group,
  Menu,
  Progress,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import {
  faEllipsis,
  faPlay,
  faTowerBroadcast,
  faTurnDown,
  faTurnUp,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { MediaLink } from "@/components/MediaLink";
import { msg } from "@/i18n";
import { jobAction } from "@/utilities/jobs";
import { timeAgoFormatter } from "@/utilities/time";
import classes from "./JobsManager.module.css";

const formatDuration = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.round(seconds % 60);

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);

  return parts.join(" ");
};

// The backend names the jobs in English: these are the ones about one episode or movie.
const actions: Record<string, string> = Object.fromEntries(
  [
    msg("Search"),
    msg("Sync"),
    msg("Syncing"),
    msg("Synced"),
    msg("Sync failed"),
    msg("Sync canceled"),
    msg("Translate"),
    msg("Downloading missing subtitles"),
    msg("Manually downloading Subtitles"),
    msg("Manually downloaded Subtitles"),
    msg("Extracting embedded subtitles"),
  ].map((text) => [text, text]),
);

interface Props {
  job: System.Jobs;
  color: string;
  /** Place in the queue of a waiting job, from 1. */
  position?: number;
  isCancelling: boolean;
  onNavigate: () => void;
  onAction: (action: string) => void;
  onCancelWaiting: () => void;
  onCancelRunning: () => void;
}

/** A job of any queue: what it is about, linked, its files, and what it does. */
export const JobCard: FunctionComponent<Props> = ({
  job,
  color,
  position,
  isCancelling,
  onNavigate,
  onAction,
  onCancelWaiting,
  onCancelRunning,
}) => {
  const { t, i18n } = useTranslation();
  const { status, media } = job;
  const running = status === "running";
  const pending = status === "pending";

  const { action, detail } = jobAction(job);
  const description = [actions[action] ? t(actions[action]) : action, detail]
    .filter(Boolean)
    .join(" ");
  const percent =
    job.is_progress && job.progress_max > 0
      ? Math.round((job.progress_value / job.progress_max) * 100)
      : null;
  const hasDuration =
    !running && !pending && job.duration !== null && job.duration !== undefined;

  return (
    <Card
      withBorder
      radius="md"
      padding="xs"
      className={classes.jobCard}
      style={{
        borderLeftColor: `var(--mantine-color-${color}-6)`,
        borderLeftWidth: "3px",
      }}
    >
      <Group gap="xs" align="flex-start" wrap="nowrap">
        {position !== undefined && (
          <Badge size="sm" variant="filled" color="warning" circle>
            {position}
          </Badge>
        )}
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          {media ? (
            <div>
              <MediaLink media={media} onNavigate={onNavigate} />
            </div>
          ) : (
            <Tooltip label={t("Job ID: {{id}}", { id: job.job_id })}>
              <Text size="sm" fw={600} style={{ overflowWrap: "anywhere" }}>
                {description}
              </Text>
            </Tooltip>
          )}
          {media &&
            job.paths?.map((path) => (
              <Text
                key={path}
                size="xs"
                c="dimmed"
                style={{ overflowWrap: "anywhere" }}
              >
                {path.split(/[\\/]/).pop()}
              </Text>
            ))}
          {media && (
            <Tooltip label={t("Job ID: {{id}}", { id: job.job_id })}>
              <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                {description}
              </Text>
            </Tooltip>
          )}
          {percent !== null && (running || status === "canceled") && (
            <Group gap="xs" wrap="nowrap">
              <Progress
                aria-label={t("Progress of {{name}}", { name: job.job_name })}
                value={percent}
                animated={running}
                color={running ? "brand" : color}
                style={{ flex: 1 }}
              />
              <Tooltip label={`${job.progress_value}/${job.progress_max}`}>
                <Text size="xs" fw={600}>
                  {percent}%
                </Text>
              </Tooltip>
            </Group>
          )}
          {job.progress_message && (
            <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
              {job.progress_message}
            </Text>
          )}
          {!pending && (
            <Group gap="md">
              {job.last_run_time && (
                <Text size="xs" c="dimmed">
                  <TimeAgo
                    date={job.last_run_time}
                    minPeriod={5}
                    formatter={timeAgoFormatter(i18n.language)}
                  />
                </Text>
              )}
              {hasDuration && (
                <Text size="xs" c="dimmed">
                  {t("Duration: {{duration}}", {
                    duration: formatDuration(job.duration),
                  })}
                </Text>
              )}
            </Group>
          )}
        </Stack>
        {job.is_signalr && (
          <Tooltip label={t("Live event initiated")}>
            <FontAwesomeIcon icon={faTowerBroadcast} />
          </Tooltip>
        )}
        {(pending || (running && job.is_cancellable)) && (
          <Menu position="bottom-end" withArrow>
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="secondary"
                size="sm"
                aria-label={t("More")}
              >
                <FontAwesomeIcon icon={faEllipsis} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              {pending && (
                <>
                  <Menu.Item
                    leftSection={<FontAwesomeIcon icon={faTurnUp} />}
                    onClick={() => onAction("move_top")}
                  >
                    {t("Move to top")}
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<FontAwesomeIcon icon={faTurnDown} />}
                    onClick={() => onAction("move_bottom")}
                  >
                    {t("Move to bottom")}
                  </Menu.Item>
                  <Menu.Divider />
                  <Menu.Item
                    leftSection={<FontAwesomeIcon icon={faPlay} />}
                    onClick={() => onAction("force_start")}
                  >
                    {t("Force Start")}
                  </Menu.Item>
                  <Menu.Divider />
                </>
              )}
              <Menu.Item
                leftSection={
                  <FontAwesomeIcon
                    icon={faXmark}
                    color="var(--mantine-color-danger-6)"
                  />
                }
                disabled={pending && isCancelling}
                onClick={pending ? onCancelWaiting : onCancelRunning}
              >
                {t("Cancel")}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      </Group>
    </Card>
  );
};
