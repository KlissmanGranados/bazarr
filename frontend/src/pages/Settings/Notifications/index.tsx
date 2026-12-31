import { FunctionComponent } from "react";
import { Anchor, Blockquote, Container, Text } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { faQuoteLeftAlt } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useInstanceName } from "@/apis/hooks/site";
import Destinations from "./Destinations";
import Events from "./Events";

// Everything here saves at once, so there is no settings form nor Save bar.
const SettingsNotificationsView: FunctionComponent = () => {
  useDocumentTitle(`Notifications - ${useInstanceName()} (Settings)`);

  return (
    <Container size="xl" mx={0}>
      <Destinations></Destinations>
      <Events></Events>
      <Blockquote
        bg="transparent"
        mt="xl"
        icon={<FontAwesomeIcon icon={faQuoteLeftAlt}></FontAwesomeIcon>}
      >
        <Text>
          Thanks to caronc for his work on{" "}
          <Anchor
            href="https://github.com/caronc/apprise"
            target="_blank"
            rel="noopener noreferrer"
          >
            apprise
          </Anchor>
          , the core of the Bazarr notification system.
        </Text>
        <Text>
          Please use the URL Builder on his{" "}
          <Anchor
            href="https://appriseit.com/url-builder/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Wiki
          </Anchor>{" "}
          to configure your notification providers.
        </Text>
      </Blockquote>
    </Container>
  );
};

export default SettingsNotificationsView;
