import { FunctionComponent } from "react";
import { Link } from "react-router";
import { Text } from "@mantine/core";
import { Message, Section } from "@/pages/Settings/components";
import { ProviderView } from "./components";
import { ProviderList } from "./list";

const EnabledProvidersSection: FunctionComponent = () => {
  return (
    <Section header="Enabled providers">
      <Message>
        Whisper is not a search provider. It is configured in{" "}
        <Text
          component={Link}
          to="/settings/subtitle-flow?step=audio"
          fw={500}
          c="info"
          td="none"
          inherit
          span
        >
          Subtitle flow → Generate from audio
        </Text>
        .
      </Message>
      <ProviderView
        availableOptions={ProviderList}
        settingsKey="settings-general-enabled_providers"
      ></ProviderView>
    </Section>
  );
};

export default EnabledProvidersSection;
