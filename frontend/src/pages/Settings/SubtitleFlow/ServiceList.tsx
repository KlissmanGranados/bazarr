import {
  FunctionComponent,
  ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Collapse,
  Group,
  List,
  Select,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import {
  faArrowDown,
  faArrowUp,
  faChevronDown,
  faChevronRight,
  faCircleCheck,
  faCircleXmark,
  faPlus,
  faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useSystemServices } from "@/apis/hooks/system";
import { moveItem } from "./flow";
import styles from "./SubtitleFlow.module.scss";

export interface ServiceOption {
  id: string;
  name: string;
  /** What it uses now: its model, its address. */
  detail: string;
  /** Names of the required settings that are empty. */
  missing: string;
  /** Its name in System > Services, when it is not `id`. */
  statusName?: string;
  /** Its own fields. */
  settings: ReactNode;
}

interface Props {
  kind: System.Service["kind"];
  services: ServiceOption[];
  /** The services in use, in the order they are tried. Never empty. */
  order: string[];
  onChange: (order: string[]) => void;
  /** What happens when the last one fails. */
  whenAllFail: ReactNode;
  /** What makes the next one be tried. */
  failures: string[];
}

/** Icon and text, so the state is not told by the color alone. */
const ServiceStatus: FunctionComponent<{ missing: string; down: boolean }> = ({
  missing,
  down,
}) => {
  const { t } = useTranslation();
  const [icon, color, text] = missing
    ? [
        faTriangleExclamation,
        "light-dark(var(--mantine-color-yellow-9), var(--mantine-color-yellow-5))",
        t("Missing: {{missing}}", { missing }),
      ]
    : down
      ? [
          faCircleXmark,
          "light-dark(var(--mantine-color-red-8), var(--mantine-color-red-5))",
          t("Unavailable"),
        ]
      : [
          faCircleCheck,
          "light-dark(var(--mantine-color-green-9), var(--mantine-color-green-5))",
          t("Ready"),
        ];
  return (
    <Group gap={6} wrap="nowrap" c={color}>
      <FontAwesomeIcon icon={icon} aria-hidden />
      <Text size="sm">{text}</Text>
    </Group>
  );
};

const Failures: FunctionComponent<{ items: string[] }> = ({ items }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <Stack gap="xs">
      <UnstyledButton
        type="button"
        className={styles.pick}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Group gap="xs">
          <FontAwesomeIcon
            icon={open ? faChevronDown : faChevronRight}
            size="xs"
          />
          <Text size="sm">{t("What counts as a failure")}</Text>
        </Group>
      </UnstyledButton>
      <Collapse expanded={open}>
        <List size="sm" c="dimmed">
          {items.map((item) => (
            <List.Item key={item}>{item}</List.Item>
          ))}
        </List>
      </Collapse>
    </Stack>
  );
};

/** Services that do the same job, tried from the first to the last. */
export const ServiceList: FunctionComponent<Props> = ({
  kind,
  services,
  order,
  onChange,
  whenAllFail,
  failures,
}) => {
  const { t } = useTranslation();
  const { data: statuses } = useSystemServices();
  const [opened, setOpened] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef<{ id: string; delta: -1 | 1 } | null>(null);

  // A moved card leaves its place in the page, and the focus with it.
  useLayoutEffect(() => {
    const last = moved.current;
    moved.current = null;
    if (last === null) {
      return;
    }
    const button = (delta: number) =>
      list.current?.querySelector<HTMLButtonElement>(
        `[data-move="${last.id}:${delta}"]:not(:disabled)`,
      );
    (button(last.delta) ?? button(-last.delta))?.focus();
  }, [order]);

  const available = services.filter(({ id }) => !order.includes(id));
  const selected = available.some(({ id }) => id === candidate)
    ? candidate
    : null;

  const move = (id: string, delta: -1 | 1) => {
    moved.current = { id, delta };
    onChange(moveItem(order, order.indexOf(id), delta));
  };

  return (
    <Stack gap="xs">
      <Stack gap="xs" ref={list}>
        {order.map((id, index) => {
          const service = services.find((item) => item.id === id) ?? {
            id,
            name: id,
            detail: "",
            missing: "",
            settings: null,
          };
          const { name } = service;
          const status = statuses?.find(
            (item) =>
              item.kind === kind && item.name === (service.statusName ?? id),
          );
          const down = !service.missing && status?.status === "unavailable";
          const last = index === order.length - 1;
          return (
            <Stack gap="xs" key={id}>
              <Card
                withBorder
                padding="sm"
                component="section"
                aria-label={`${index + 1}. ${name}`}
              >
                <Stack gap="sm">
                  <Group justify="space-between" gap="sm">
                    <Group gap="sm" wrap="nowrap" className={styles.service}>
                      <Badge circle size="lg" variant="light" flex="none">
                        {index + 1}
                      </Badge>
                      <Stack gap={0}>
                        <Text fw={500}>{name}</Text>
                        <Text size="sm" c="dimmed">
                          {service.detail}
                        </Text>
                      </Stack>
                    </Group>
                    <Group gap="xs">
                      <ServiceStatus missing={service.missing} down={down} />
                      <ActionIcon
                        variant="default"
                        size="lg"
                        className={styles.icon}
                        data-move={`${id}:-1`}
                        aria-label={t("Move {{name}} up", { name })}
                        disabled={index === 0}
                        onClick={() => move(id, -1)}
                      >
                        <FontAwesomeIcon icon={faArrowUp} />
                      </ActionIcon>
                      <ActionIcon
                        variant="default"
                        size="lg"
                        className={styles.icon}
                        data-move={`${id}:1`}
                        aria-label={t("Move {{name}} down", { name })}
                        disabled={last}
                        onClick={() => move(id, 1)}
                      >
                        <FontAwesomeIcon icon={faArrowDown} />
                      </ActionIcon>
                    </Group>
                  </Group>
                  {down && status.reason && (
                    <Text size="sm" c="dimmed">
                      {t("Last error: {{reason}}", { reason: status.reason })}
                    </Text>
                  )}
                  <Button
                    type="button"
                    variant="default"
                    size="xs"
                    className={styles.settings}
                    aria-expanded={opened === id}
                    aria-label={
                      opened === id
                        ? t("Close the settings of {{name}}", { name })
                        : t("Settings of {{name}}", { name })
                    }
                    onClick={() => setOpened(opened === id ? null : id)}
                  >
                    {opened === id ? t("Close") : t("Settings")}
                  </Button>
                  {opened === id && (
                    <Stack gap="xs">
                      {service.settings}
                      <Button
                        type="button"
                        variant="light"
                        color="red"
                        size="xs"
                        className={styles.settings}
                        disabled={order.length === 1}
                        onClick={() => {
                          setOpened(null);
                          onChange(order.filter((item) => item !== id));
                        }}
                      >
                        {t("Remove from the list")}
                      </Button>
                    </Stack>
                  )}
                </Stack>
              </Card>
              <Text size="sm" c="dimmed" className={styles.next}>
                {!last
                  ? t("If it fails, continue with")
                  : order.length > 1
                    ? t("If all fail")
                    : t("If it fails")}
              </Text>
            </Stack>
          );
        })}
      </Stack>
      <Card padding="sm" className={styles.group}>
        <Text size="sm">{whenAllFail}</Text>
      </Card>
      {available.length > 0 && (
        <Group align="flex-end" gap="xs">
          <Select
            className={styles.grow}
            label={t("Add a backup service")}
            placeholder={t("Choose a service")}
            data={available.map(({ id, name }) => ({ value: id, label: name }))}
            value={selected}
            onChange={setCandidate}
          />
          <Button
            type="button"
            variant="default"
            leftSection={<FontAwesomeIcon icon={faPlus} />}
            disabled={selected === null}
            onClick={() => {
              if (selected !== null) {
                onChange([...order, selected]);
                setOpened(selected);
                setCandidate(null);
              }
            }}
          >
            {t("Add as backup")}
          </Button>
        </Group>
      )}
      <Failures items={failures} />
    </Stack>
  );
};
