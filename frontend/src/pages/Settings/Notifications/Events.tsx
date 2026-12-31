import { FunctionComponent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { faCheck } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  useDestinationEvents,
  useDestinations,
  useUpdateDestination,
} from "@/apis/hooks/destinations";
import Preview from "./Preview";
import styles from "./Notifications.module.scss";

const Events: FunctionComponent = () => {
  const { t } = useTranslation();

  const { data: catalog, isError } = useDestinationEvents();
  const { data: destinations = [] } = useDestinations();
  const update = useUpdateDestination();
  const [selected, setSelected] = useState<string>();

  const accepted = new Map(
    catalog?.kinds.map(({ kind, events }) => [kind, events]),
  );
  const current =
    catalog?.data.find((event) => event.id === selected) ?? catalog?.data[0];

  const toggle = ({ id, events }: Destination.Item, event: string) =>
    update.mutate({
      id,
      changes: {
        events: events.includes(event)
          ? events.filter((item) => item !== event)
          : [...events, event],
      },
    });

  return (
    <Stack my="lg" gap="sm">
      <Title order={4}>{t("Events")}</Title>
      {isError && <Alert color="red">{t("Could not load the events.")}</Alert>}
      {destinations.length === 0 && (
        <Text size="sm" c="dimmed">
          {t(
            "These are the events that can be sent. A destination will appear next to each event once you add one.",
          )}
        </Text>
      )}
      {catalog && current && (
        <>
          <Card withBorder p={0}>
            {catalog.data.map((event) => {
              const able = destinations.filter((destination) =>
                accepted.get(destination.kind)?.includes(event.id),
              );
              return (
                <div
                  key={event.id}
                  className={styles.event}
                  data-selected={event.id === current.id || undefined}
                >
                  <UnstyledButton
                    className={styles.eventName}
                    aria-pressed={event.id === current.id}
                    onClick={() => setSelected(event.id)}
                  >
                    <Text fw={600}>{t(event.label)}</Text>
                    <Text size="sm" c="dimmed">
                      {t(event.description)}
                    </Text>
                  </UnstyledButton>
                  <Group gap="xs" className={styles.toggles}>
                    {able.map((destination) => {
                      const on = destination.events.includes(event.id);
                      return (
                        <Button
                          key={destination.id}
                          variant={on ? "filled" : "default"}
                          className={styles.button}
                          disabled={!destination.enabled}
                          aria-pressed={on}
                          aria-label={t("Send {{event}} to {{name}}", {
                            event: t(event.label),
                            name: destination.name,
                          })}
                          leftSection={on && <FontAwesomeIcon icon={faCheck} />}
                          onClick={() => toggle(destination, event.id)}
                        >
                          {destination.name}
                        </Button>
                      );
                    })}
                    {destinations.length > 0 && able.length === 0 && (
                      <Text size="sm" c="dimmed">
                        {t("None of your destinations can receive this event.")}
                      </Text>
                    )}
                  </Group>
                </div>
              );
            })}
          </Card>
          <Preview
            event={current}
            destinations={destinations}
            catalog={catalog}
          />
        </>
      )}
    </Stack>
  );
};

export default Events;
