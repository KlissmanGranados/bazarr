import { FunctionComponent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Anchor, Blockquote, Container, Text } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { faQuoteLeftAlt } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useInstanceName } from "@/apis/hooks/site";
import Destinations from "./Destinations";
import Events from "./Events";

// Everything here saves at once, so there is no settings form nor Save bar.
const SettingsNotificationsView: FunctionComponent = () => {
  const { t } = useTranslation();
  useDocumentTitle(
    t("Notifications - {{instance}} (Settings)", {
      instance: useInstanceName(),
    }),
  );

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
          <Trans
            i18nKey="Thanks to caronc for his work on <1>apprise</1>, the core of the Bazarr notification system."
            components={{
              1: (
                <Anchor
                  href="https://github.com/caronc/apprise"
                  target="_blank"
                  rel="noopener noreferrer"
                />
              ),
            }}
          />
        </Text>
        <Text>
          <Trans
            i18nKey="Please use the URL Builder on his <1>Wiki</1> to configure your notification providers."
            components={{
              1: (
                <Anchor
                  href="https://appriseit.com/url-builder/"
                  target="_blank"
                  rel="noopener noreferrer"
                />
              ),
            }}
          />
        </Text>
      </Blockquote>
    </Container>
  );
};

export default SettingsNotificationsView;
