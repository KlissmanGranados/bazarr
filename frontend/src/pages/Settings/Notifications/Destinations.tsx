import { FunctionComponent } from "react";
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
import { useSystemSettings } from "@/apis/hooks";
import {
  useDeleteDestination,
  useDestinations,
  useTestDestination,
  useUpdateDestination,
} from "@/apis/hooks/destinations";
import { useModals } from "@/modules/modals";
import { DestinationModal } from "./DestinationForm";
import { kinds } from "./kinds";
import styles from "./Notifications.module.scss";

const ServerState: FunctionComponent<{
  setting: "use_plex" | "use_jellyfin";
}> = ({ setting }) => {
  const { data: settings } = useSystemSettings();

  if (!settings) {
    return null;
  }

  return (
    <Text size="sm">
      {settings.general[setting] ? "Connected" : "Not connected"}
    </Text>
  );
};

const DestinationCard: FunctionComponent<{
  destination: Destination.Item;
}> = ({ destination }) => {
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
      title: `Remove ${name}?`,
      children: (
        <Text size="sm">
          {server
            ? "It stops receiving events. The server stays connected."
            : "It stops receiving events and its connection data is deleted."}
        </Text>
      ),
      labels: { confirm: "Remove", cancel: "Cancel" },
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
          { title: `Configure ${name}` },
        );

  return (
    <Card
      withBorder
      role="group"
      aria-label={`Destination ${name}`}
      className={enabled ? undefined : styles.empty}
    >
      <Stack gap="xs" h="100%">
        <Group justify="space-between" wrap="nowrap">
          <Text fw={600} className={styles.wrap}>
            {name}
          </Text>
          <Switch
            className={styles.switch}
            aria-label={`Use ${name}`}
            label={enabled ? "On" : "Off"}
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
          {definition?.label ?? kind}
        </Text>
        {server ? (
          <ServerState setting={server.usedSetting} />
        ) : (
          <Text size="sm" className={styles.wrap}>
            {definition?.summary(config)}
          </Text>
        )}
        <Text size="sm">
          Receives {count} {count === 1 ? "event" : "events"}
        </Text>
        {test.isSuccess && <Alert color="green">Connection works.</Alert>}
        {test.isError && (
          <Alert color="red" title="Test failed" className={styles.wrap}>
            {test.error.message}
          </Alert>
        )}
        <Group mt="auto">
          <Button
            variant="default"
            className={styles.button}
            onClick={configure}
          >
            Configure
          </Button>
          {server && (
            <Button
              variant="default"
              className={styles.button}
              loading={test.isPending}
              onClick={() => test.mutate({ kind, config: {} })}
            >
              Test
            </Button>
          )}
          <Button
            variant="default"
            className={styles.button}
            onClick={confirmRemove}
          >
            Remove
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

  return (
    <Stack my="lg" gap="sm">
      <Group justify="space-between">
        <Title order={4}>Destinations</Title>
        <Button
          className={styles.button}
          onClick={() =>
            modals.openContextModal(
              DestinationModal,
              { onServerAdded: (path: string) => navigate(path) },
              { title: "New destination" },
            )
          }
        >
          Add destination
        </Button>
      </Group>
      {isError && <Alert color="red">Could not load the destinations.</Alert>}
      {destinations?.length === 0 && (
        <Card withBorder className={styles.empty}>
          <Text fw={600}>No destinations yet</Text>
          <Text size="sm" c="dimmed">
            Add the places that should hear about your subtitles. Only the ones
            you add and configure appear here, and until then no events are
            sent.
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
