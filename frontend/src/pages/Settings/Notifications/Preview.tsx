import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Card, Code, Stack, Text, Title } from "@mantine/core";
import { msg } from "@/i18n";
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
  const { t } = useTranslation();

  const payload = samplePayload(event.id);
  const autoscans = destinations.filter((item) => item.kind === "autoscan");
  const scanned =
    payload.directory !== null &&
    catalog.kinds
      .find((entry) => entry.kind === "autoscan")
      ?.events.includes(event.id);

  const paths = [
    [msg("Directory"), payload.directory],
    [msg("Video"), payload.video_path],
    [msg("Subtitle"), payload.subtitle_path],
  ].filter(([, path]) => path !== null);

  return (
    <Card withBorder component="section" aria-label={t("Preview")}>
      <Stack gap="sm">
        <Title order={5}>
          {t("Preview: {{event}}", { event: t(event.label) })}
        </Title>
        <Text>{payload.message}</Text>
        {paths.map(([label, path]) => (
          <div key={label}>
            <Text size="sm" c="dimmed">
              {label && t(label)}
            </Text>
            <Code className={styles.wrap}>{path}</Code>
          </div>
        ))}
        {autoscans.length > 0 && (
          <div>
            <Text size="sm" c="dimmed">
              {t("Request Autoscan receives")}
            </Text>
            {scanned ? (
              autoscans.map(({ id, config }) => (
                <Code block key={id} className={styles.wrap}>
                  {/* i18n-ignore: the request as it is sent */}
                  {`POST ${config.url?.replace(/\/+$/, "")}/triggers/manual?dir=${payload.directory}`}
                </Code>
              ))
            ) : (
              <Text size="sm">
                {t("Autoscan does not receive this event.")}
              </Text>
            )}
          </div>
        )}
        <div>
          <Text size="sm" c="dimmed">
            {t("Event data, as a custom webhook receives it")}
          </Text>
          <Code block className={styles.wrap} data-testid="preview-json">
            {JSON.stringify(payload, null, 2)}
          </Code>
        </div>
        <Text size="sm" c="dimmed">
          {t("Sample values. Select an event in the list to see its preview.")}
        </Text>
      </Stack>
    </Card>
  );
};

export default Preview;
