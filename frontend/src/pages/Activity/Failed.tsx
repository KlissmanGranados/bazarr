import { FunctionComponent, useState } from "react";
import { useTranslation } from "react-i18next";
import TimeAgo from "react-timeago";
import {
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
  useRejectedSyncCount,
  useRejectedSyncs,
} from "@/apis/hooks";
import BlacklistChoice from "@/components/BlacklistChoice";
import { FailureReasons, FailureTitle } from "@/components/Failure";
import PageControl from "@/components/tables/PageControl";
import { useModals } from "@/modules/modals";
import { timeAgoFormatter } from "@/utilities/time";
import styles from "./Queue.module.scss";

const fileOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

const isFile = (item: RejectedSync.Item) => item.type !== "job";

/** Everything listed at some moment, also in the other pages, but some items. */
interface Everything {
  upTo: number;
  total: number;
  files: number;
  except: RejectedSync.Item[];
}

const Actions: FunctionComponent<{
  target: RejectedSync.Target;
  /** How many subtitle files there are in the target: a job has none. */
  files: number;
  /** Whether a provider delivered any of the files. */
  fromProvider: boolean;
  disabled?: boolean;
  onDone?: () => void;
}> = ({ target, files, fromProvider, disabled, onDone }) => {
  const { t } = useTranslation();
  const modals = useModals();
  const { mutate, isPending } = useRejectedSyncAction();

  const run = (action: RejectedSync.Action, blacklist?: boolean) =>
    mutate({ action, target, blacklist }, { onSuccess: onDone });

  const confirmDelete = () => {
    const answer = { blacklist: fromProvider };
    modals.openConfirmModal({
      title: t("Delete subtitles"),
      children: (
        <Stack gap="sm">
          <Text size="sm">
            {t("{{count}} subtitle files will be deleted from disk.", {
              count: files,
            })}
          </Text>
          <BlacklistChoice
            available={fromProvider}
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
      {files > 0 && (
        <Button {...common} variant="default" onClick={() => run("retry")}>
          {t("Retry")}
        </Button>
      )}
      <Button {...common} variant="default" onClick={() => run("dismiss")}>
        {t("Dismiss")}
      </Button>
      {files > 0 && (
        <Button
          {...common}
          variant="light"
          color="danger"
          onClick={confirmDelete}
        >
          {t("Delete...")}
        </Button>
      )}
    </div>
  );
};

/** What failed, subtitles and jobs, until the user settles it. */
const Failed: FunctionComponent = () => {
  const { t, i18n } = useTranslation();
  const { data, isError, paginationStatus, controls } = useRejectedSyncs();
  const { data: languages } = useLanguages();
  // Items and not ids: the chosen ones may be in another page.
  const [some, setSome] = useState<RejectedSync.Item[]>([]);
  const [everything, setEverything] = useState<Everything | null>(null);

  const target: RejectedSync.Target | null = everything
    ? {
        upTo: everything.upTo,
        except: everything.except.map(({ id }) => id),
      }
    : some.length > 0
      ? { ids: some.map(({ id }) => id) }
      : null;
  const { data: counted } = useRejectedSyncCount(target);

  const items = data?.data ?? [];
  const total = data?.total ?? 0;
  // Ours until the server answers: what was chosen may have been settled.
  const { total: count, files } = counted ?? {
    total: everything
      ? everything.total - everything.except.length
      : some.length,
    files: everything
      ? everything.files - everything.except.filter(isFile).length
      : some.filter(isFile).length,
  };

  const clear = () => {
    setSome([]);
    setEverything(null);
  };

  // Nothing of it is left: do not bring it back with what fails later.
  if (target && counted?.total === 0) {
    clear();
  }

  const isChosen = ({ id }: RejectedSync.Item) =>
    everything
      ? id <= everything.upTo && !everything.except.some((e) => e.id === id)
      : some.some((chosen) => chosen.id === id);

  const toggle = (item: RejectedSync.Item, checked: boolean) => {
    const without = (list: RejectedSync.Item[]) =>
      list.filter(({ id }) => id !== item.id);

    if (!everything) {
      setSome(checked ? [...without(some), item] : without(some));
    } else if (item.id > everything.upTo) {
      // It failed after everything was chosen, and is not part of it.
      return;
    } else {
      const except = checked
        ? without(everything.except)
        : [...without(everything.except), item];
      setEverything({ ...everything, except });
    }
  };

  return (
    <Stack component="section" aria-label={t("Failed")} gap="xs">
      <Group gap="xs">
        <Title order={3} size="h4">
          {t("Failed")}
        </Title>
        {total > 0 && (
          <Badge variant="light" color="danger">
            {total}
          </Badge>
        )}
      </Group>
      {isError ? (
        <Text size="sm" c="danger">
          {t("Could not load what failed.")}
        </Text>
      ) : total === 0 ? (
        <Text size="sm" c="dimmed">
          {t("Nothing has failed.")}
        </Text>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            {t(
              "Jobs that failed and subtitles whose timing could not be synced. Those files were left as they were, so they may be out of sync or belong to another version.",
            )}
          </Text>
          <Group justify="space-between" gap="xs">
            <Checkbox
              label={
                count > 0
                  ? t("{{count}} selected", { count })
                  : t("Select all ({{total}})", { total })
              }
              aria-label={t("Select all ({{total}})", { total })}
              checked={everything !== null && everything.except.length === 0}
              indeterminate={
                everything ? everything.except.length > 0 : some.length > 0
              }
              onChange={(event) => {
                clear();
                if (event.currentTarget.checked && data) {
                  setEverything({
                    upTo: data.last_id,
                    total: data.total,
                    files: data.files,
                    except: [],
                  });
                }
              }}
            />
            {target && count > 0 && (
              <Actions
                target={target}
                files={files}
                // The other pages are unknown; what has no provider is only deleted.
                fromProvider={
                  everything !== null || some.some((item) => item.provider)
                }
                onDone={clear}
              />
            )}
          </Group>
          {items.map((item) => {
            const name = item.path ? fileOf(item.path) : item.title;
            return (
              <Card key={item.id} withBorder padding="xs">
                <Group gap="sm" wrap="nowrap" align="flex-start">
                  <Checkbox
                    aria-label={t("Select {{name}}", { name })}
                    checked={isChosen(item)}
                    disabled={everything !== null && item.id > everything.upTo}
                    onChange={(event) =>
                      toggle(item, event.currentTarget.checked)
                    }
                  />
                  <Stack gap={4} flex={1} miw={0}>
                    <Group justify="space-between" gap="xs">
                      <FailureTitle item={item} />
                      <Group gap="xs">
                        {item.language && (
                          <Badge variant="light" color="gray">
                            {languages?.find(
                              ({ code2 }) => code2 === item.language,
                            )?.name ?? item.language}
                            {item.hi && " HI"}
                          </Badge>
                        )}
                        <Text size="xs" c="dimmed">
                          <TimeAgo
                            date={item.timestamp}
                            minPeriod={5}
                            formatter={timeAgoFormatter(i18n.language)}
                          />
                        </Text>
                      </Group>
                    </Group>
                    {item.path && (
                      <Text size="xs" c="dimmed" className={styles.name}>
                        {name}
                      </Text>
                    )}
                    <FailureReasons item={item} />
                    {isFile(item) && (
                      <Text size="xs" c="dimmed">
                        {item.provider
                          ? t("From {{provider}}", { provider: item.provider })
                          : t(
                              "Not from a provider, there is nothing to blacklist",
                            )}
                      </Text>
                    )}
                    <Actions
                      target={{ ids: [item.id] }}
                      files={isFile(item) ? 1 : 0}
                      fromProvider={item.provider !== null}
                      disabled={count > 0}
                    />
                  </Stack>
                </Group>
              </Card>
            );
          })}
          <PageControl
            count={paginationStatus.pageCount}
            index={paginationStatus.page}
            size={paginationStatus.pageSize}
            total={total}
            goto={controls.gotoPage}
          />
        </>
      )}
    </Stack>
  );
};

export default Failed;
