import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Section } from "@/pages/Settings/components";
import { ProviderView } from "./components";
import { IntegrationList } from "./list";

const MetadataProvidersSection: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <Section header={t("Metadata providers")}>
      <ProviderView
        availableOptions={IntegrationList}
        settingsKey="settings-general-enabled_integrations"
      ></ProviderView>
    </Section>
  );
};

export default MetadataProvidersSection;
