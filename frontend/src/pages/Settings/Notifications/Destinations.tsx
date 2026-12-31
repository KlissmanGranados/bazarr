import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import {
  Alert,
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Title,
} from "@mantine/core";
import {
  useDeleteDestination,
  useDestinations,
  useTestDestination,
  useUpdateDestination,
} from "@/apis/hooks/destinations";
import { useModals } from "@/modules/modals";
import { DestinationModal } from "./DestinationForm";
import { kinds } from "./kinds";
import ServerState from "./ServerState";
import styles from "./Notifications.module.scss";

const DestinationCard: FunctionComponent<{
  destination: Destination.Item;
}> = ({ destination }) => {
  const { t } = useTranslation();

  const update = useUpdateDestination();
  const remove = useDeleteDestination();
  const test = useTestDestination();
  const modals = useModals();
  const navigate = useNavigate();

  const { id, name, kind, config, enabled } = destination;
  const definition = kinds[kind];
  const server = definition?.server;
  const count = destination.events.length;

  const confirmRemove = () =>
    modals.openConfirmModal({
      title: t("Remove {{name}}?", { name }),
      children: (
        <Text size="sm">
          {server
            ? t("It stops receiving events. The server stays connected.")
            : t(
                "It stops receiving events and its connection data is deleted.",
              )}
        </Text>
      ),
      labels: { confirm: t("Remove"), cancel: t("Cancel") },
      confirmProps: { color: "red", className: styles.button },
      cancelProps: { className: styles.button },
      onConfirm: () => remove.mutate(id),
    });

  const configure = () =>
    server
      ? navigate(server.path)
      : modals.openContextModal(
          DestinationModal,
          { destination },
          { title: t("Configure {{name}}", { name }) },
        );

  return (
    <Card
      withBorder
      role="group"
      aria-label={t("Destination {{name}}", { name })}
      className={enabled ? undefined : styles.empty}
    >
      <Stack gap="xs" h="100%">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={600} className={styles.wrap}>
            {name}
          </Text>
          <Switch
            className={styles.switch}
            aria-label={t("Use {{name}}", { name })}
            label={enabled ? t("On") : t("Off")}
            checked={enabled}
            onChange={(event) =>
              update.mutate({
                id,
                changes: { enabled: event.currentTarget.checked },
              })
            }
          />
        </Group>
        <Text size="sm" c="dimmed">
          {definition ? t(definition.label) : kind}
        </Text>
        {server ? (
          <ServerState setting={server.usedSetting} />
        ) : (
          <Text size="sm" className={styles.wrap}>
            {definition?.summary(config)}
          </Text>
        )}
        {count === 0 ? (
          <Text size="sm" c="warning">
            {t("Receives no events. Nothing is sent to it.")}
          </Text>
        ) : (
          <Text size="sm">{t("Receives {{count}} events", { count })}</Text>
        )}
        {test.isSuccess && (
          <Alert color="green">{t("Connection works.")}</Alert>
        )}
        {test.isError && (
          <Alert color="red" title={t("Test failed")} className={styles.wrap}>
            {test.error.message}
          </Alert>
        )}
        <Group mt="auto">
          <Button
            variant="default"
            className={styles.button}
            aria-label={t("Configure {{name}}", { name })}
            onClick={configure}
          >
            {t("Configure")}
          </Button>
          {server && (
            <Button
              variant="default"
              className={styles.button}
              aria-label={t("Test {{name}}", { name })}
              loading={test.isPending}
              onClick={() => test.mutate({ kind, config: {} })}
            >
              {t("Test")}
            </Button>
          )}
          <Button
            variant="default"
            className={styles.button}
            aria-label={t("Remove {{name}}", { name })}
            onClick={confirmRemove}
          >
            {t("Remove")}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
};

const Destinations: FunctionComponent = () => {
  const { data: destinations, isError } = useDestinations();
  const modals = useModals();
  const navigate = useNavigate();
  const { t } = useTranslation();

  return (
    <Stack my="lg" gap="sm">
      <Group justify="space-between">
        <Title order={4}>{t("Destinations")}</Title>
        <Button
          className={styles.button}
          onClick={() =>
            modals.openContextModal(
              DestinationModal,
              { onServerAdded: (path: string) => navigate(path) },
              { title: t("New destination") },
            )
          }
        >
          {t("Add destination")}
        </Button>
      </Group>
      {isError && (
        <Alert color="red">{t("Could not load the destinations.")}</Alert>
      )}
      {destinations?.length === 0 && (
        <Card withBorder className={styles.empty}>
          <Text fw={600}>{t("No destinations yet")}</Text>
          <Text size="sm" c="dimmed">
            {t(
              "Add the places that should hear about your subtitles. Only the ones you add and configure appear here, and until then no events are sent.",
            )}
          </Text>
        </Card>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {destinations?.map((destination) => (
          <DestinationCard key={destination.id} destination={destination} />
        ))}
      </SimpleGrid>
    </Stack>
  );
};

export default Destinations;
