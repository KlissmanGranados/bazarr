import { FunctionComponent } from "react";
import { Card, Code, Stack, Text, Title } from "@mantine/core";
import { samplePayload } from "./samples";
import styles from "./Notifications.module.scss";

interface Props {
  event: Destination.EventDefinition;
  destinations: Destination.Item[];
  catalog: Destination.Catalog;
}

const Preview: FunctionComponent<Props> = ({
  event,
  destinations,
  catalog,
}) => {
  const payload = samplePayload(event.id);
  const autoscans = destinations.filter((item) => item.kind === "autoscan");
  const scanned =
    payload.directory !== null &&
    catalog.kinds
      .find((entry) => entry.kind === "autoscan")
      ?.events.includes(event.id);

  const paths = [
    ["Directory", payload.directory],
    ["Video", payload.video_path],
    ["Subtitle", payload.subtitle_path],
  ].filter(([, path]) => path !== null);

  return (
    <Card withBorder component="section" aria-label="Preview">
      <Stack gap="sm">
        <Title order={5}>Preview: {event.label}</Title>
        <Text>{payload.message}</Text>
        {paths.map(([label, path]) => (
          <div key={label}>
            <Text size="sm" c="dimmed">
              {label}
            </Text>
            <Code className={styles.wrap}>{path}</Code>
          </div>
        ))}
        {autoscans.length > 0 && (
          <div>
            <Text size="sm" c="dimmed">
              Request Autoscan receives
            </Text>
            {scanned ? (
              autoscans.map(({ id, config }) => (
                <Code block key={id} className={styles.wrap}>
                  {`POST ${config.url?.replace(/\/+$/, "")}/triggers/manual?dir=${payload.directory}`}
                </Code>
              ))
            ) : (
              <Text size="sm">Autoscan does not receive this event.</Text>
            )}
          </div>
        )}
        <div>
          <Text size="sm" c="dimmed">
            Event data, as a custom webhook receives it
          </Text>
          <Code block className={styles.wrap} data-testid="preview-json">
            {JSON.stringify(payload, null, 2)}
          </Code>
        </div>
        <Text size="sm" c="dimmed">
          Sample values. Select an event in the list to see its preview.
        </Text>
      </Stack>
    </Card>
  );
};

export default Preview;
