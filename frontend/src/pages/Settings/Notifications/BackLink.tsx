import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Alert, Button, Stack, Text } from "@mantine/core";
import { useDestinations } from "@/apis/hooks/destinations";
import { kinds } from "./kinds";
import { useAddServer } from "./useAddServer";
import styles from "./Notifications.module.scss";

/**
 * The way back from the connection screen of a media server. A server can be
 * connected without being a destination, and then no event reaches it, so the
 * screen says it and offers to add it.
 */
const BackLink: FunctionComponent<{ kind: "plex" | "jellyfin" }> = ({
  kind,
}) => {
  const { t } = useTranslation();

  const { data: destinations } = useDestinations();
  const server = useAddServer();
  const label = t(kinds[kind].label);
  const missing =
    destinations !== undefined &&
    !destinations.some((destination) => destination.kind === kind);

  return (
    <Stack gap="xs" mt="md" align="flex-start">
      <Button
        component={Link}
        to="/settings/notifications"
        variant="subtle"
        className={styles.button}
      >
        {t("Back to notifications")}
      </Button>
      {missing && (
        <Alert color="yellow" w="100%">
          <Stack gap="xs" align="flex-start">
            <Text size="sm">
              {t(
                "{{server}} is not a destination yet, so it receives no events.",
                {
                  server: label,
                },
              )}
            </Text>
            <Button
              className={styles.button}
              disabled={!server.ready}
              onClick={() => server.add(kind)}
            >
              {t("Add {{server}} as a destination", { server: label })}
            </Button>
            {server.error && (
              <Text size="sm" c="red">
                {server.error.message}
              </Text>
            )}
          </Stack>
        </Alert>
      )}
    </Stack>
  );
};

export default BackLink;
