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
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { showNotification } from "@mantine/notifications";
import {
  faChevronDown,
  faChevronUp,
  faEllipsis,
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
import { JobCard } from "./JobCard";
import classes from "./JobsManager.module.css";

import Jobs = System.Jobs;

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

  const cancelWaiting = (job: Jobs) =>
    modals.openConfirmModal({
      title: t("Cancel Job"),
      children: (
        <Text size="sm">{t("Are you sure you want to cancel this job?")}</Text>
      ),
      labels: { confirm: t("Cancel Job"), cancel: t("Cancel") },
      confirmProps: { color: "danger" },
      onConfirm: () => debouncedDeleteJob(job.job_id),
    });

  const cancelRunning = (job: Jobs) =>
    modals.openConfirmModal({
      title: t("Cancel Job"),
      children: (
        <Text size="sm">
          {t("Are you sure you want to cancel this running job?")}
        </Text>
      ),
      labels: { confirm: t("Cancel"), cancel: t("Keep Running") },
      confirmProps: { color: "danger" },
      onConfirm: () =>
        debouncedActionOnJobs({ id: job.job_id, action: "cancel" }),
    });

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
                              <JobCard
                                key={`job-${job.job_id}-${job.status}`}
                                job={job}
                                color={statusColors[status] || "secondary"}
                                position={
                                  status === "pending" ? index + 1 : undefined
                                }
                                isCancelling={isCancelling}
                                onNavigate={onClose}
                                onAction={(action) =>
                                  debouncedActionOnJobs({
                                    id: job.job_id,
                                    action,
                                  })
                                }
                                onCancelWaiting={() => cancelWaiting(job)}
                                onCancelRunning={() => cancelRunning(job)}
                              />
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
