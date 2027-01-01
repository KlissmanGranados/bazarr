import { FunctionComponent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import TimeAgo from "react-timeago";
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Collapse,
  Drawer,
  Group,
  Loader,
  Menu,
  RingProgress,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import { showNotification } from "@mantine/notifications";
import {
  faCheck,
  faChevronDown,
  faChevronUp,
  faEllipsis,
  faPlay,
  faTowerBroadcast,
  faTurnDown,
  faTurnUp,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { debounce } from "lodash";
import {
  useDeleteJob,
  useJobAction,
  useLatestRejectedSyncs,
  useSystemJobs,
} from "@/apis/hooks";
import { QueryKeys } from "@/apis/queries/keys";
import api from "@/apis/raw";
import { FailureReasons, FailureTitle } from "@/components/Failure";
import { msg } from "@/i18n";
import { useModals } from "@/modules/modals";
import { notification } from "@/modules/task/notification";
import { timeAgoFormatter } from "@/utilities/time";
import classes from "./JobsManager.module.css";

import Jobs = System.Jobs;

const formatDuration = (seconds: number | null | undefined): string => {
  if (seconds === null || seconds === undefined) return "";

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.round(seconds % 60);

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);

  return parts.join(" ");
};

const statusTitles: Record<string, string> = {
  running: msg("Running"),
  pending: msg("Pending"),
  failed: msg("Failed"),
  completed: msg("Completed"),
  canceled: msg("Canceled"),
  unknown: msg("Unknown"),
};

// Whole sentences per queue: the status is part of each of them.
const clearTexts: Record<
  string,
  { question: string; done: string; failed: string }
> = {
  pending: {
    question: msg(
      "Are you sure you want to clear all Pending jobs from the queue?",
    ),
    done: msg("All pending jobs have been cleared"),
    failed: msg("Unable to clear pending queue"),
  },
  failed: {
    question: msg(
      "Are you sure you want to clear the whole Failed list? Subtitle files stay as they are.",
    ),
    done: msg("The Failed list has been cleared"),
    failed: msg("Unable to clear the Failed list"),
  },
  completed: {
    question: msg(
      "Are you sure you want to clear all Completed jobs from the queue?",
    ),
    done: msg("All completed jobs have been cleared"),
    failed: msg("Unable to clear completed queue"),
  },
  canceled: {
    question: msg(
      "Are you sure you want to clear all Canceled jobs from the queue?",
    ),
    done: msg("All canceled jobs have been cleared"),
    failed: msg("Unable to clear canceled queue"),
  },
  unknown: {
    question: msg(
      "Are you sure you want to clear all Unknown jobs from the queue?",
    ),
    done: msg("All unknown jobs have been cleared"),
    failed: msg("Unable to clear unknown queue"),
  },
};

// The drawer is a summary: the queue page has all of them.
const FAILED_LIMIT = 5;

interface JobsManagerProps {
  opened: boolean;
  onClose: () => void;
}

const JobsManager: FunctionComponent<JobsManagerProps> = ({
  opened,
  onClose,
}) => {
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({});
  const modals = useModals();
  const { t, i18n } = useTranslation();
  const formatter = timeAgoFormatter(i18n.language);

  // Reset open menus when the drawer closes (adjusting state during render
  // avoids an effect-driven render cascade).
  const [prevOpened, setPrevOpened] = useState(opened);
  if (prevOpened !== opened) {
    setPrevOpened(opened);
    if (!opened) {
      setOpenMenus({});
    }
  }

  const handleMenuAction = (
    jobId: number,
    action: () => void,
    menuKey: string,
  ) => {
    setOpenMenus((prev) => ({ ...prev, [menuKey]: false }));
    setTimeout(() => action(), 50);
  };

  const {
    data: jobs,
    isLoading: jobsLoading,
    error: jobsError,
  } = useSystemJobs();
  const { data: failures } = useLatestRejectedSyncs(FAILED_LIMIT);
  const failedCount = failures?.total ?? 0;
  const client = useQueryClient();
  const { mutate: deleteJob, isPending: isCancelling } = useDeleteJob();

  const { mutate: clearQueue } = useMutation({
    mutationKey: [QueryKeys.System, QueryKeys.Jobs, "clear"],
    mutationFn: (queueName: string) =>
      queueName === "failed"
        ? api.subtitles.actOnRejected("dismiss", {
            upTo: failures?.last_id ?? 0,
            except: [],
          })
        : api.system.clearJobs(queueName),
    onSuccess: (_, queueName) => {
      void client.invalidateQueries({
        queryKey: [QueryKeys.System, QueryKeys.Jobs],
      });
      void client.invalidateQueries({
        queryKey: [QueryKeys.Subtitles, QueryKeys.Rejected],
      });
      showNotification(
        notification.success(t("Queue Cleared"), t(clearTexts[queueName].done)),
      );
    },
    onError: (_, queueName) => {
      showNotification(
        notification.error(t("Clear Failed"), t(clearTexts[queueName].failed)),
      );
    },
  });

  const { mutate: actionOnJobs } = useJobAction();

  const debouncedActionOnJobs = useMemo(
    () => debounce(actionOnJobs, 300),
    [actionOnJobs],
  );

  const debouncedDeleteJob = useMemo(
    () => debounce(deleteJob, 300),
    [deleteJob],
  );

  const [collapsedSections, setCollapsedSections] = useState<
    Record<string, boolean>
  >({
    running: false,
    pending: false,
    failed: false,
    canceled: false,
    completed: false,
  });

  const toggleSection = (section: string) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  const statusColors: Record<string, string> = {
    running: "info",
    pending: "warning",
    failed: "danger",
    canceled: "gray",
    completed: "success",
    unknown: "secondary",
  };

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      title={t("Jobs Manager")}
      position="right"
      size="lg"
      overlayProps={{ opacity: 0.35, blur: 2 }}
    >
      <Button
        component={Link}
        to="/activity/queue"
        variant="default"
        fullWidth
        mih={44}
        onClick={onClose}
      >
        {t("Open the queue")}
      </Button>
      {jobsLoading && (
        <Group justify="center" p="md">
          <Loader size="sm" />
          <Text size="sm">{t("Loading jobs…")}</Text>
        </Group>
      )}

      {!jobsLoading && jobsError && (
        <Card withBorder padding="md" radius="sm">
          <Text c="danger.6" size="sm">
            {t("Failed to load jobs.")}
          </Text>
        </Card>
      )}

      {!jobsLoading &&
        !jobsError &&
        (Array.isArray(jobs) ? (
          <>
            {jobs.some((job) => job.status !== "failed") || failedCount > 0 ? (
              (() => {
                const grouped = (jobs as Jobs[]).reduce<Record<string, Jobs[]>>(
                  (acc, job) => {
                    const key = job?.status ?? "unknown";
                    (acc[key] ||= []).push(job);
                    return acc;
                  },
                  {},
                );

                const order: Array<keyof typeof grouped | "unknown"> = [
                  "running",
                  "pending",
                  "failed",
                  "completed",
                  "canceled",
                  "unknown",
                ];

                return order
                  .filter((status) =>
                    status === "failed"
                      ? failedCount > 0
                      : grouped[status as string]?.length,
                  )
                  .map((status) => (
                    <Stack key={status} mt="md">
                      <Group
                        justify="space-between"
                        wrap="nowrap"
                        onClick={() => toggleSection(status)}
                        style={{ cursor: "pointer" }}
                      >
                        <Group gap="xs">
                          <FontAwesomeIcon
                            icon={
                              collapsedSections[status]
                                ? faChevronDown
                                : faChevronUp
                            }
                            size="sm"
                            style={{ opacity: 0.5 }}
                          />
                          <Title order={3}>{t(statusTitles[status])}</Title>
                          <Badge
                            color={statusColors[status] || "secondary"}
                            variant="light"
                            size="sm"
                          >
                            {status === "failed"
                              ? failedCount
                              : grouped[status as string].length}
                          </Badge>
                          {status !== "running" && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <Menu
                                position="bottom-end"
                                withArrow
                                opened={openMenus[`queue-${status}`] || false}
                                onChange={(opened) =>
                                  setOpenMenus((prev) => ({
                                    ...prev,
                                    [`queue-${status}`]: opened,
                                  }))
                                }
                              >
                                <Menu.Target>
                                  <ActionIcon
                                    variant="subtle"
                                    color="secondary"
                                    size="sm"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <FontAwesomeIcon icon={faEllipsis} />
                                  </ActionIcon>
                                </Menu.Target>
                                <Menu.Dropdown>
                                  <Menu.Item
                                    leftSection={
                                      <FontAwesomeIcon
                                        icon={faXmark}
                                        color="var(--mantine-color-danger-6)"
                                      />
                                    }
                                    onClick={() =>
                                      handleMenuAction(
                                        0,
                                        () =>
                                          modals.openConfirmModal({
                                            title: t("Clear Queue"),
                                            children: (
                                              <Text size="sm">
                                                {t(clearTexts[status].question)}
                                              </Text>
                                            ),
                                            labels: {
                                              confirm: t("Clear"),
                                              cancel: t("Cancel"),
                                            },
                                            confirmProps: { color: "danger" },
                                            onConfirm: () => clearQueue(status),
                                          }),
                                        `queue-${status}`,
                                      )
                                    }
                                  >
                                    {t("Clear this queue")}
                                  </Menu.Item>
                                </Menu.Dropdown>
                              </Menu>
                            </div>
                          )}
                        </Group>
                      </Group>

                      <Collapse expanded={!collapsedSections[status]}>
                        <Stack>
                          {status === "failed" && (
                            <>
                              {failures?.data.map((item) => (
                                <Card
                                  key={item.id}
                                  withBorder
                                  radius="md"
                                  padding="xs"
                                  className={classes.jobCard}
                                  style={{
                                    borderLeftColor: `var(--mantine-color-${statusColors.failed}-6)`,
                                    borderLeftWidth: "3px",
                                  }}
                                >
                                  <FailureTitle
                                    item={item}
                                    onNavigate={onClose}
                                  />
                                  {item.path && (
                                    <Text
                                      size="xs"
                                      c="dimmed"
                                      style={{ overflowWrap: "anywhere" }}
                                    >
                                      {item.path.split(/[\\/]/).pop()}
                                    </Text>
                                  )}
                                  <FailureReasons item={item} />
                                  <Text size="xs" c="dimmed">
                                    <TimeAgo
                                      date={item.timestamp}
                                      minPeriod={5}
                                      formatter={formatter}
                                    />
                                  </Text>
                                </Card>
                              ))}
                              {failedCount > FAILED_LIMIT && (
                                <Text size="sm" c="dimmed">
                                  {t("And {{count}} more in the queue.", {
                                    count: failedCount - FAILED_LIMIT,
                                  })}
                                </Text>
                              )}
                            </>
                          )}
                          {(status === "failed"
                            ? []
                            : grouped[status as string]
                          )
                            .slice()
                            .sort((a, b) => {
                              if (status === "pending") {
                                return 0; // Keep original order for pending jobs
                              }
                              // Sort by last_run_time descending (newest first)
                              const aTime = a?.last_run_time
                                ? new Date(a.last_run_time).getTime()
                                : 0;
                              const bTime = b?.last_run_time
                                ? new Date(b.last_run_time).getTime()
                                : 0;
                              return bTime - aTime;
                            })
                            .map((job, index) => (
                              <Card
                                key={`job-${job?.job_id}-${job?.status}`}
                                withBorder
                                radius="md"
                                padding="xs"
                                className={classes.jobCard}
                                style={{
                                  borderLeftColor: `var(--mantine-color-${statusColors[status] || "secondary"}-6)`,
                                  borderLeftWidth: "3px",
                                }}
                              >
                                <Group
                                  gap="xs"
                                  align="flex-start"
                                  wrap="nowrap"
                                >
                                  {status === "pending" && (
                                    <Badge
                                      size="sm"
                                      variant="filled"
                                      color="warning"
                                      circle
                                    >
                                      {index + 1}
                                    </Badge>
                                  )}
                                  {status !== "pending" &&
                                    (job?.is_progress ? (
                                      <Tooltip
                                        label={`${job.progress_value}/${job.progress_max}`}
                                        position="right"
                                      >
                                        <RingProgress
                                          size={status === "running" ? 60 : 42}
                                          thickness={
                                            status === "running" ? 6 : 4
                                          }
                                          sections={[
                                            {
                                              value:
                                                status === "completed" &&
                                                job.progress_max == 0 &&
                                                job.progress_value == 0
                                                  ? 100
                                                  : job.progress_max > 0
                                                    ? (job.progress_value /
                                                        job.progress_max) *
                                                      100
                                                    : 0,
                                              color: "brand",
                                            },
                                          ]}
                                          label={
                                            <Text
                                              ta="center"
                                              size={
                                                status === "running"
                                                  ? "xs"
                                                  : "9px"
                                              }
                                              fw={700}
                                            >
                                              {status === "completed" &&
                                              job.progress_max == 0 &&
                                              job.progress_value == 0
                                                ? 100
                                                : job.progress_max > 0
                                                  ? Math.round(
                                                      (job.progress_value /
                                                        job.progress_max) *
                                                        100,
                                                    )
                                                  : 0}
                                              %
                                            </Text>
                                          }
                                          className={
                                            status === "running"
                                              ? classes.pulse
                                              : undefined
                                          }
                                        />
                                      </Tooltip>
                                    ) : (
                                      <Group
                                        justify="center"
                                        style={{ width: 42, height: 42 }}
                                      >
                                        {status === "completed" ? (
                                          <Tooltip label={t("Completed")}>
                                            <FontAwesomeIcon
                                              icon={faCheck}
                                              color="var(--mantine-color-success-6)"
                                              size="lg"
                                            />
                                          </Tooltip>
                                        ) : status === "failed" ? (
                                          <Tooltip label={t("Failed")}>
                                            <FontAwesomeIcon
                                              icon={faXmark}
                                              color="var(--mantine-color-danger-6)"
                                              size="lg"
                                            />
                                          </Tooltip>
                                        ) : (
                                          <Loader size="sm" />
                                        )}
                                      </Group>
                                    ))}
                                  <Stack
                                    gap={4}
                                    style={{ flex: 1, minWidth: 0 }}
                                  >
                                    <Group
                                      justify="space-between"
                                      gap="xs"
                                      wrap="nowrap"
                                    >
                                      <Tooltip
                                        label={t("Job ID: {{id}}", {
                                          id: job?.job_id,
                                        })}
                                      >
                                        <Text
                                          fw={500}
                                          size="sm"
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            overflowWrap: "anywhere",
                                          }}
                                        >
                                          {job?.job_name}
                                        </Text>
                                      </Tooltip>
                                      {job?.is_signalr && (
                                        <Tooltip
                                          label={t("Live event initiated")}
                                        >
                                          <FontAwesomeIcon
                                            icon={faTowerBroadcast}
                                          />
                                        </Tooltip>
                                      )}
                                      <Group gap={4} style={{ flexShrink: 0 }}>
                                        {status === "pending" ? (
                                          <Menu
                                            position="bottom-end"
                                            withArrow
                                            opened={
                                              openMenus[`job-${job?.job_id}`] ||
                                              false
                                            }
                                            onChange={(opened) =>
                                              setOpenMenus((prev) => ({
                                                ...prev,
                                                [`job-${job?.job_id}`]: opened,
                                              }))
                                            }
                                          >
                                            <Menu.Target>
                                              <ActionIcon
                                                variant="subtle"
                                                color="secondary"
                                                size="sm"
                                              >
                                                <FontAwesomeIcon
                                                  icon={faEllipsis}
                                                />
                                              </ActionIcon>
                                            </Menu.Target>
                                            <Menu.Dropdown>
                                              <Menu.Item
                                                leftSection={
                                                  <FontAwesomeIcon
                                                    icon={faTurnUp}
                                                  />
                                                }
                                                onClick={() =>
                                                  handleMenuAction(
                                                    job?.job_id || 0,
                                                    () =>
                                                      job?.job_id &&
                                                      debouncedActionOnJobs({
                                                        id: job.job_id,
                                                        action: "move_top",
                                                      }),
                                                    `job-${job?.job_id}`,
                                                  )
                                                }
                                              >
                                                {t("Move to top")}
                                              </Menu.Item>
                                              <Menu.Item
                                                leftSection={
                                                  <FontAwesomeIcon
                                                    icon={faTurnDown}
                                                  />
                                                }
                                                onClick={() =>
                                                  handleMenuAction(
                                                    job?.job_id || 0,
                                                    () =>
                                                      job?.job_id &&
                                                      debouncedActionOnJobs({
                                                        id: job.job_id,
                                                        action: "move_bottom",
                                                      }),
                                                    `job-${job?.job_id}`,
                                                  )
                                                }
                                              >
                                                {t("Move to bottom")}
                                              </Menu.Item>
                                              <Menu.Divider />
                                              <Menu.Item
                                                leftSection={
                                                  <FontAwesomeIcon
                                                    icon={faPlay}
                                                  />
                                                }
                                                onClick={() =>
                                                  handleMenuAction(
                                                    job?.job_id || 0,
                                                    () =>
                                                      job?.job_id &&
                                                      debouncedActionOnJobs({
                                                        id: job.job_id,
                                                        action: "force_start",
                                                      }),
                                                    `job-${job?.job_id}`,
                                                  )
                                                }
                                              >
                                                {t("Force Start")}
                                              </Menu.Item>
                                              <Menu.Divider />
                                              <Menu.Item
                                                leftSection={
                                                  <FontAwesomeIcon
                                                    icon={faXmark}
                                                    color="var(--mantine-color-danger-6)"
                                                  />
                                                }
                                                onClick={() =>
                                                  handleMenuAction(
                                                    job?.job_id || 0,
                                                    () =>
                                                      modals.openConfirmModal({
                                                        title: t("Cancel Job"),
                                                        children: (
                                                          <Text size="sm">
                                                            {t(
                                                              "Are you sure you want to cancel this job?",
                                                            )}
                                                          </Text>
                                                        ),
                                                        labels: {
                                                          confirm:
                                                            t("Cancel Job"),
                                                          cancel: t("Cancel"),
                                                        },
                                                        confirmProps: {
                                                          color: "danger",
                                                        },
                                                        onConfirm: () =>
                                                          job?.job_id &&
                                                          debouncedDeleteJob(
                                                            job.job_id,
                                                          ),
                                                      }),
                                                    `job-${job?.job_id}`,
                                                  )
                                                }
                                                disabled={isCancelling}
                                              >
                                                {t("Cancel")}
                                              </Menu.Item>
                                            </Menu.Dropdown>
                                          </Menu>
                                        ) : status === "running" ? (
                                          <Stack gap={2} align="flex-end">
                                            <TimeAgo
                                              key={`job-timestamp-${job?.job_id}`}
                                              date={
                                                job?.last_run_time || new Date()
                                              }
                                              minPeriod={5}
                                              formatter={formatter}
                                            />
                                            {job.is_cancellable && (
                                              <Menu
                                                position="bottom-end"
                                                withArrow
                                                opened={
                                                  openMenus[
                                                    `job-${job?.job_id}`
                                                  ] || false
                                                }
                                                onChange={(opened) =>
                                                  setOpenMenus((prev) => ({
                                                    ...prev,
                                                    [`job-${job?.job_id}`]:
                                                      opened,
                                                  }))
                                                }
                                              >
                                                <Menu.Target>
                                                  <ActionIcon
                                                    variant="subtle"
                                                    color="secondary"
                                                    size="sm"
                                                  >
                                                    <FontAwesomeIcon
                                                      icon={faEllipsis}
                                                    />
                                                  </ActionIcon>
                                                </Menu.Target>
                                                <Menu.Dropdown>
                                                  <Menu.Item
                                                    leftSection={
                                                      <FontAwesomeIcon
                                                        icon={faXmark}
                                                        color="var(--mantine-color-danger-6)"
                                                      />
                                                    }
                                                    onClick={() =>
                                                      handleMenuAction(
                                                        job?.job_id || 0,
                                                        () =>
                                                          modals.openConfirmModal(
                                                            {
                                                              title:
                                                                t("Cancel Job"),
                                                              children: (
                                                                <Text size="sm">
                                                                  {t(
                                                                    "Are you sure you want to cancel this running job?",
                                                                  )}
                                                                </Text>
                                                              ),
                                                              labels: {
                                                                confirm:
                                                                  t("Cancel"),
                                                                cancel:
                                                                  t(
                                                                    "Keep Running",
                                                                  ),
                                                              },
                                                              confirmProps: {
                                                                color: "danger",
                                                              },
                                                              onConfirm: () =>
                                                                job?.job_id &&
                                                                debouncedActionOnJobs(
                                                                  {
                                                                    id: job.job_id,
                                                                    action:
                                                                      "cancel",
                                                                  },
                                                                ),
                                                            },
                                                          ),
                                                        `job-${job?.job_id}`,
                                                      )
                                                    }
                                                  >
                                                    {t("Cancel")}
                                                  </Menu.Item>
                                                </Menu.Dropdown>
                                              </Menu>
                                            )}
                                          </Stack>
                                        ) : (
                                          <Stack gap={2} align="flex-end">
                                            <TimeAgo
                                              key={`job-timestamp-${job?.job_id}`}
                                              date={
                                                job?.last_run_time || new Date()
                                              }
                                              minPeriod={5}
                                              formatter={formatter}
                                            />
                                            {[
                                              "completed",
                                              "canceled",
                                              "failed",
                                            ].includes(status) &&
                                              job?.duration !== null &&
                                              job?.duration !== undefined && (
                                                <Text size="xs" c="dimmed">
                                                  {t("Duration: {{duration}}", {
                                                    duration: formatDuration(
                                                      job.duration,
                                                    ),
                                                  })}
                                                </Text>
                                              )}
                                          </Stack>
                                        )}
                                      </Group>
                                    </Group>
                                    {job?.progress_message && (
                                      <Text size="xs" c="dimmed">
                                        {job.progress_message}
                                      </Text>
                                    )}
                                  </Stack>
                                </Group>
                              </Card>
                            ))}
                        </Stack>
                      </Collapse>
                    </Stack>
                  ));
              })()
            ) : (
              <Text c="dimmed" ta="center" py="xl">
                {t("No jobs to display")}
              </Text>
            )}
          </>
        ) : (
          <Card withBorder padding="md" radius="sm">
            <Text size="sm" c="dimmed" mb="xs">
              {t("Jobs")}
            </Text>
            <Text
              size="xs"
              style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
            >
              {typeof jobs === "string" ? jobs : JSON.stringify(jobs, null, 2)}
            </Text>
          </Card>
        ))}
    </Drawer>
  );
};

export default JobsManager;
