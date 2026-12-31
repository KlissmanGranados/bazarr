import { FunctionComponent } from "react";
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
  useUpdateDestination,
} from "@/apis/hooks/destinations";
import { useModals } from "@/modules/modals";
import { DestinationModal } from "./DestinationForm";
import { kinds } from "./kinds";
import styles from "./Notifications.module.scss";

const Destinations: FunctionComponent = () => {
  const { data: destinations, isError } = useDestinations();
  const update = useUpdateDestination();
  const remove = useDeleteDestination();
  const modals = useModals();

  const confirmRemove = ({ id, name }: Destination.Item) =>
    modals.openConfirmModal({
      title: `Remove ${name}?`,
      children: (
        <Text size="sm">
          It stops receiving events and its connection data is deleted.
        </Text>
      ),
      labels: { confirm: "Remove", cancel: "Cancel" },
      confirmProps: { color: "red", className: styles.button },
      cancelProps: { className: styles.button },
      onConfirm: () => remove.mutate(id),
    });

  return (
    <Stack my="lg" gap="sm">
      <Group justify="space-between">
        <Title order={4}>Destinations</Title>
        <Button
          className={styles.button}
          onClick={() =>
            modals.openContextModal(
              DestinationModal,
              {},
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
        {destinations?.map((destination) => {
          const count = destination.events.length;
          return (
            <Card
              key={destination.id}
              withBorder
              role="group"
              aria-label={`Destination ${destination.name}`}
              className={destination.enabled ? undefined : styles.empty}
            >
              <Stack gap="xs" h="100%">
                <Group justify="space-between" wrap="nowrap">
                  <Text fw={600} className={styles.wrap}>
                    {destination.name}
                  </Text>
                  <Switch
                    className={styles.switch}
                    aria-label={`Use ${destination.name}`}
                    label={destination.enabled ? "On" : "Off"}
                    checked={destination.enabled}
                    onChange={(event) =>
                      update.mutate({
                        id: destination.id,
                        changes: { enabled: event.currentTarget.checked },
                      })
                    }
                  />
                </Group>
                <Text size="sm" c="dimmed">
                  {kinds[destination.kind]?.label ?? destination.kind}
                </Text>
                <Text size="sm" className={styles.wrap}>
                  {kinds[destination.kind]?.summary(destination.config)}
                </Text>
                <Text size="sm">
                  Receives {count} {count === 1 ? "event" : "events"}
                </Text>
                <Group mt="auto">
                  <Button
                    variant="default"
                    className={styles.button}
                    onClick={() =>
                      modals.openContextModal(
                        DestinationModal,
                        { destination },
                        { title: `Configure ${destination.name}` },
                      )
                    }
                  >
                    Configure
                  </Button>
                  <Button
                    variant="default"
                    className={styles.button}
                    onClick={() => confirmRemove(destination)}
                  >
                    Remove
                  </Button>
                </Group>
              </Stack>
            </Card>
          );
        })}
      </SimpleGrid>
    </Stack>
  );
};

export default Destinations;
