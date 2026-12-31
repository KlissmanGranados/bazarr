import { FunctionComponent } from "react";
import { Section } from "@/pages/Settings/components";
import { ProviderView } from "./components";
import { IntegrationList } from "./list";

const MetadataProvidersSection: FunctionComponent = () => {
  return (
    <Section header="Metadata providers">
      <ProviderView
        availableOptions={IntegrationList}
        settingsKey="settings-general-enabled_integrations"
      ></ProviderView>
    </Section>
  );
};

export default MetadataProvidersSection;
