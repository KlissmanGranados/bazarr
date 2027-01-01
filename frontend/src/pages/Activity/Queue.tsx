import { FunctionComponent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import TimeAgo from "react-timeago";
import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Menu,
  Progress,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import {
  useDeleteJob,
  useJobAction,
  useSystemJobs,
  useSystemSettings,
} from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { msg } from "@/i18n";
import { useModals } from "@/modules/modals";
import {
  effectiveOrder,
  FlowGroup,
  flowGroups,
  FlowStep,
  flowSteps,
  groupIds,
  groupNames,
  groupOf,
  normalizeDependencies,
  normalizeOrder,
  partNames,
} from "@/pages/Settings/SubtitleFlow/flow";
import { timeAgoFormatter } from "@/utilities/time";
import Rejected from "./Rejected";
import styles from "./Queue.module.scss";

const RECENT_LIMIT = 10;

const recentLabels: Record<string, string> = {
  failed: msg("Failed"),
  canceled: msg("Canceled"),
  completed: msg("Completed"),
};

const recentColors: Record<string, string> = {
  failed: "danger",
  canceled: "gray",
  completed: "success",
};

/** The enabled steps of each group in the order they run, as saved. */
const stepsOf = (
  flow: Settings.Flow,
): { group: FlowGroup; steps: FlowStep[] }[] => {
  const enabled = Object.fromEntries(
    flowSteps.map((step) => [step, flow[`${step}_enabled`]]),
  );
  const waitFor = Object.fromEntries(
    flowSteps.map((step) => [
      step,
      normalizeDependencies(
        flow[`${step}_wait_for`] ?? [],
        flowGroups[groupOf(step)],
      ),
    ]),
  );

  return groupIds.map((group) => ({
    group,
    steps: effectiveOrder({
      order: normalizeOrder(flow[`${group}_order`] ?? [], flowGroups[group]),
      enabled,
      waitFor,
    }),
  }));
};

const RunningJob: FunctionComponent<{
  job: System.Jobs;
  onCancel: () => void;
}> = ({ job, onCancel }) => {
  const { t } = useTranslation();

  return (
    <Card withBorder padding="xs">
      <Stack gap="xs">
        <Text fw={600} size="sm" className={styles.name}>
          {job.job_name}
        </Text>
        {job.is_progress && job.progress_max > 0 && (
          <Progress
            aria-label={t("Progress of {{name}}", { name: job.job_name })}
            value={Math.round((job.progress_value / job.progress_max) * 100)}
          />
        )}
        {job.progress_message && (
          <Text size="xs" c="dimmed" className={styles.name}>
            {job.progress_message}
          </Text>
        )}
        {job.is_cancellable && (
          <div className={styles.actions}>
            <Button
              variant="default"
              size="xs"
              className={styles.action}
              onClick={onCancel}
            >
              {t("Cancel")}
            </Button>
          </div>
        )}
      </Stack>
    </Card>
  );
};

const WaitingJob: FunctionComponent<{
  job: System.Jobs;
  position: number;
  onRemove: () => void;
  onAction: (action: string) => void;
}> = ({ job, position, onRemove, onAction }) => {
  const { t } = useTranslation();

  return (
    <Stack component="li" gap={4}>
      <Group gap="xs" wrap="nowrap" align="flex-start">
        <Text size="sm" c="dimmed">
          {position}.
        </Text>
        <Text size="sm" className={styles.name}>
          {job.job_name}
        </Text>
      </Group>
      <div className={styles.actions}>
        <Button
          variant="default"
          size="compact-sm"
          className={styles.action}
          onClick={onRemove}
        >
          {t("Remove")}
        </Button>
        <Menu withArrow>
          <Menu.Target>
            <Button
              variant="subtle"
              size="compact-sm"
              className={styles.action}
            >
              {t("More")}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              className={styles.action}
              onClick={() => onAction("move_top")}
            >
              {t("Move to top")}
            </Menu.Item>
            <Menu.Item
              className={styles.action}
              onClick={() => onAction("move_bottom")}
            >
              {t("Move to bottom")}
            </Menu.Item>
            <Menu.Item
              className={styles.action}
              onClick={() => onAction("force_start")}
            >
              {t("Force start")}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </div>
    </Stack>
  );
};

const Lane: FunctionComponent<{
  name: string;
  jobs: System.Jobs[];
  /** Heading level: a lane inside a group sits one below the group. */
  order?: 3 | 4;
}> = ({ name, jobs, order = 3 }) => {
  const { t } = useTranslation();
  const modals = useModals();
  const { mutate: deleteJob } = useDeleteJob();
  const { mutate: actionOnJob } = useJobAction();

  const running = jobs.filter((job) => job.status === "running");
  const waiting = jobs.filter((job) => job.status === "pending");

  const confirm = (
    title: string,
    message: ReactNode,
    labels: { confirm: string; cancel: string },
    onConfirm: () => void,
  ) =>
    modals.openConfirmModal({
      title,
      children: <Text size="sm">{message}</Text>,
      labels,
      confirmProps: { color: "danger" },
      onConfirm,
    });

  return (
    <Card
      component="section"
      aria-label={name}
      withBorder
      className={styles.lane}
    >
      <Stack gap="sm">
        <Group justify="space-between" gap="xs">
          <Title order={order} size={order === 3 ? "h4" : "h5"}>
            {name}
          </Title>
          <Text size="xs" c="dimmed">
            {t("{{running}} running, {{waiting}} waiting", {
              running: running.length,
              waiting: waiting.length,
            })}
          </Text>
        </Group>
        {running.map((job) => (
          <RunningJob
            key={job.job_id}
            job={job}
            onCancel={() =>
              confirm(
                t("Cancel job"),
                t("Cancel the running job {{name}}?", { name: job.job_name }),
                { confirm: t("Cancel job"), cancel: t("Keep running") },
                () => actionOnJob({ id: job.job_id, action: "cancel" }),
              )
            }
          />
        ))}
        {waiting.length > 0 && (
          <Stack component="ol" gap="sm" m={0} p={0}>
            {waiting.map((job, index) => (
              <WaitingJob
                key={job.job_id}
                job={job}
                position={index + 1}
                onRemove={() =>
                  confirm(
                    t("Remove job"),
                    t("Remove {{name}} from the queue?", {
                      name: job.job_name,
                    }),
                    { confirm: t("Remove"), cancel: t("Keep") },
                    () => deleteJob(job.job_id),
                  )
                }
                onAction={(action) => actionOnJob({ id: job.job_id, action })}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
};

const Recent: FunctionComponent<{ jobs: System.Jobs[] }> = ({ jobs }) => {
  const { t, i18n } = useTranslation();
  const recent = jobs
    .filter((job) => job.status in recentColors)
    .sort(
      (a, b) => Date.parse(b.last_run_time) - Date.parse(a.last_run_time) || 0,
    )
    .slice(0, RECENT_LIMIT);

  return (
    <Stack component="section" aria-label={t("Recent")} gap="xs">
      <Title order={3} size="h4">
        {t("Recent")}
      </Title>
      {recent.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("Nothing has finished yet.")}
        </Text>
      )}
      {recent.map((job) => (
        <Group key={job.job_id} justify="space-between" gap="xs">
          <Text size="sm" className={styles.name}>
            {job.job_name}
          </Text>
          <Group gap="xs">
            <Badge variant="light" color={recentColors[job.status]}>
              {t(recentLabels[job.status])}
            </Badge>
            <Text size="xs" c="dimmed">
              <TimeAgo
                date={job.last_run_time}
                minPeriod={5}
                formatter={timeAgoFormatter(i18n.language)}
              />
            </Text>
          </Group>
        </Group>
      ))}
    </Stack>
  );
};

const ActivityQueueView: FunctionComponent = () => {
  const { t } = useTranslation();
  const { data: jobs, error } = useSystemJobs();
  const { data: settings } = useSystemSettings();

  useDocumentTitle(`${t("Queue")} - ${useInstanceName()}`);

  const groups = settings?.flow ? stepsOf(settings.flow) : [];
  const all = jobs ?? [];
  const inColumn = (step: string | null) =>
    groups.some(({ steps }) => steps.some((known) => known === step));
  const other = all.filter((job) => !inColumn(job.flow_step));

  return (
    <Stack p="xs" gap="md">
      <div>
        <Title order={2}>{t("Queue")}</Title>
        <Text size="sm" c="dimmed">
          {t("The columns follow the order of the flow steps.")}{" "}
          <Anchor component={Link} to="/settings/subtitle-flow" inherit>
            {t("Change the order")}
          </Anchor>
        </Text>
      </div>
      {error && (
        <Text size="sm" c="danger">
          {t("Failed to load jobs.")}
        </Text>
      )}
      {!jobs || !settings ? (
        !error && <Loader size="sm" />
      ) : (
        <>
          {groups
            .filter(({ steps }) => steps.length > 0)
            .map(({ group, steps }) => (
              <Stack
                key={group}
                component="section"
                aria-label={t(groupNames[group])}
                gap="xs"
              >
                <Title order={3} size="h4">
                  {t(groupNames[group])}
                </Title>
                <div className={styles.lanes}>
                  {steps.map((step) => (
                    <Lane
                      key={step}
                      order={4}
                      name={t(partNames[step])}
                      jobs={all.filter((job) => job.flow_step === step)}
                    />
                  ))}
                </div>
              </Stack>
            ))}
          {other.some(
            (job) => job.status === "running" || job.status === "pending",
          ) && <Lane name={t("Other")} jobs={other} />}
          <Rejected />
          <Recent jobs={all} />
        </>
      )}
    </Stack>
  );
};

export default ActivityQueueView;
