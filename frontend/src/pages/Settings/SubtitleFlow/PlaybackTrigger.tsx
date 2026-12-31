import { FunctionComponent } from "react";
import { Link } from "react-router";
import { Anchor, Text } from "@mantine/core";
import { usePlexAuthValidationQuery } from "@/apis/hooks/plex";
import { Message, Section } from "@/pages/Settings/components";
import { plexEnabledKey } from "@/pages/Settings/keys";
import WebhookSelector from "@/pages/Settings/Plex/WebhookSelector";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import styles from "./SubtitleFlow.module.scss";

const PlexWebhook: FunctionComponent = () => {
  const used = useSettingValue<boolean>(plexEnabledKey);
  const { data: auth, isLoading } = usePlexAuthValidationQuery();

  if (isLoading) {
    return null;
  }

  // Webhooks live on the plex.tv account, so they need the sign in.
  if (used && auth?.valid && auth.authMethod === "oauth") {
    return (
      <WebhookSelector
        label="Webhooks"
        description="Create a Bazarr webhook in Plex to automatically search for subtitles when content starts playing. Manage and remove existing webhooks for convenience."
      />
    );
  }

  return (
    <>
      <Text size="sm">Plex is not connected.</Text>
      <Anchor
        component={Link}
        to="/settings/notifications/plex"
        size="sm"
        className={styles.triggerLink}
      >
        Open the Plex destination
      </Anchor>
    </>
  );
};

/** The inbound Plex webhook: a playback that starts the flow. */
const PlaybackTrigger: FunctionComponent = () => (
  <Section header="When playback starts in Plex">
    <Message>
      Plex can tell Bazarr that something started playing, and the flow runs for
      its missing subtitles.
    </Message>
    <PlexWebhook />
  </Section>
);

export default PlaybackTrigger;
