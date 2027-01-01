import { FunctionComponent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import TimeAgo from "react-timeago";
import {
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import {
  useLanguages,
  useRejectedSyncAction,
  useRejectedSyncs,
} from "@/apis/hooks";
import BlacklistChoice from "@/components/BlacklistChoice";
import { useModals } from "@/modules/modals";
import { timeAgoFormatter } from "@/utilities/time";
import styles from "./Queue.module.scss";

const PAGE = 20;

const nameOf = (item: RejectedSync.Item) =>
  item.type === "movie"
    ? item.title
    : `${item.title} - ${item.season}x${String(item.episode).padStart(2, "0")} - ${item.episode_title}`;

const fileOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

const Reason: FunctionComponent<{ reason: RejectedSync.Reason }> = ({
  reason,
}) => {
  const { t } = useTranslation();
  const { code, limit, detail } = reason;
  const value =
    code === "offset" ? Math.abs(reason.value ?? 0).toFixed(1) : reason.value;

  const text = () => {
    switch (code) {
      case "offset":
        return t("Offset of {{value}} s, above the limit of {{limit}} s", {
          value,
          limit,
        });
      case "score":
        return t("Match score of {{value}}, below the minimum of {{limit}}", {
          value,
          limit,
        });
      case "framerate":
        return t(
          "Framerate deviation of {{value}}, above the limit of {{limit}}",
          { value, limit },
        );
      case "unsure":
        return detail
          ? t("The sync engine was not sure of the result: {{detail}}", {
              detail,
            })
          : t("The sync engine was not sure of the result");
      case "error":
        return t("The sync could not run: {{detail}}", { detail });
      default:
        return t("The sync failed. See the log for the details.");
    }
  };

  return (
    <Text size="sm" className={styles.name}>
      {text()}
    </Text>
  );
};

const Actions: FunctionComponent<{
  items: RejectedSync.Item[];
  disabled?: boolean;
  onDone?: () => void;
}> = ({ items, disabled, onDone }) => {
  const { t } = useTranslation();
  const modals = useModals();
  const { mutate, isPending } = useRejectedSyncAction();

  const run = (action: RejectedSync.Action, blacklist?: boolean) =>
    mutate(
      { action, ids: items.map((item) => item.id), blacklist },
      { onSuccess: onDone },
    );
  const fromProvider = items.filter((item) => item.provider).length;

  const confirmDelete = () => {
    const answer = { blacklist: fromProvider > 0 };
    modals.openConfirmModal({
      title: t("Delete rejected subtitles"),
      children: (
        <Stack gap="sm">
          <Text size="sm">
            {t("{{count}} subtitle files will be deleted from disk.", {
              count: items.length,
            })}
          </Text>
          <BlacklistChoice
            available={fromProvider > 0}
            defaultChecked
            onChange={(checked) => {
              answer.blacklist = checked;
            }}
          />
        </Stack>
      ),
      labels: { confirm: t("Delete"), cancel: t("Cancel") },
      confirmProps: { color: "danger" },
      onConfirm: () => run("delete", answer.blacklist),
    });
  };

  const common = {
    size: "compact-sm",
    className: styles.action,
    disabled: disabled || isPending,
  };

  return (
    <div className={styles.actions}>
      <Button {...common} variant="default" onClick={() => run("retry")}>
        {t("Retry")}
      </Button>
      <Button {...common} variant="default" onClick={() => run("dismiss")}>
        {t("Dismiss")}
      </Button>
      <Button
        {...common}
        variant="light"
        color="danger"
        onClick={confirmDelete}
      >
        {t("Delete...")}
      </Button>
    </div>
  );
};

/** Subtitles whose sync was rejected or failed, until the user settles them. */
const Rejected: FunctionComponent = () => {
  const { t, i18n } = useTranslation();
  const { data: items = [], isError } = useRejectedSyncs();
  const { data: languages } = useLanguages();
  const [chosen, setChosen] = useState<number[]>([]);
  const [showAll, setShowAll] = useState(false);

  // An item can leave the list while it is chosen.
  const selected = items.filter((item) => chosen.includes(item.id));
  const shown = showAll ? items : items.slice(0, PAGE);

  return (
    <Stack component="section" aria-label={t("Rejected")} gap="xs">
      <Group gap="xs">
        <Title order={3} size="h4">
          {t("Rejected")}
        </Title>
        {items.length > 0 && (
          <Badge variant="light" color="danger">
            {items.length}
          </Badge>
        )}
      </Group>
      {isError ? (
        <Text size="sm" c="danger">
          {t("Failed to load the rejected subtitles.")}
        </Text>
      ) : items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("No rejected subtitles.")}
        </Text>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            {t(
              "Subtitles whose timing could not be synced. The files were left as they were, so they may be out of sync or belong to another version.",
            )}
          </Text>
          <Group justify="space-between" gap="xs">
            <Checkbox
              label={
                selected.length > 0
                  ? t("{{count}} selected", { count: selected.length })
                  : t("Select all")
              }
              aria-label={t("Select all")}
              checked={selected.length === items.length}
              indeterminate={
                selected.length > 0 && selected.length < items.length
              }
              onChange={(event) =>
                setChosen(
                  event.currentTarget.checked
                    ? items.map((item) => item.id)
                    : [],
                )
              }
            />
            {selected.length > 0 && (
              <Actions items={selected} onDone={() => setChosen([])} />
            )}
          </Group>
          {shown.map((item) => (
            <Card key={item.id} withBorder padding="xs">
              <Group gap="sm" wrap="nowrap" align="flex-start">
                <Checkbox
                  aria-label={t("Select {{name}}", { name: fileOf(item.path) })}
                  checked={chosen.includes(item.id)}
                  onChange={(event) => {
                    const { checked } = event.currentTarget;
                    setChosen((ids) =>
                      checked
                        ? [...ids, item.id]
                        : ids.filter((id) => id !== item.id),
                    );
                  }}
                />
                <Stack gap={4} flex={1} miw={0}>
                  <Group justify="space-between" gap="xs">
                    <Anchor
                      component={Link}
                      to={
                        item.type === "movie"
                          ? `/movies/${item.media_id}`
                          : `/series/${item.series_id}`
                      }
                      size="sm"
                      fw={600}
                      className={styles.name}
                    >
                      {nameOf(item)}
                    </Anchor>
                    <Group gap="xs">
                      <Badge variant="light" color="gray">
                        {languages?.find(({ code2 }) => code2 === item.language)
                          ?.name ?? item.language}
                        {item.hi && " HI"}
                      </Badge>
                      <Text size="xs" c="dimmed">
                        <TimeAgo
                          date={item.timestamp}
                          minPeriod={5}
                          formatter={timeAgoFormatter(i18n.language)}
                        />
                      </Text>
                    </Group>
                  </Group>
                  <Text size="xs" c="dimmed" className={styles.name}>
                    {fileOf(item.path)}
                  </Text>
                  {item.reasons.map((reason) => (
                    <Reason key={reason.code} reason={reason} />
                  ))}
                  <Text size="xs" c="dimmed">
                    {item.provider
                      ? t("From {{provider}}", { provider: item.provider })
                      : t("Not from a provider, there is nothing to blacklist")}
                  </Text>
                  <Actions items={[item]} disabled={selected.length > 0} />
                </Stack>
              </Group>
            </Card>
          ))}
          {shown.length < items.length && (
            <Button
              variant="default"
              className={styles.action}
              onClick={() => setShowAll(true)}
            >
              {t("Show all")} ({items.length})
            </Button>
          )}
        </>
      )}
    </Stack>
  );
};

export default Rejected;
