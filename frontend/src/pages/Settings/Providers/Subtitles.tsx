import { FunctionComponent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Text } from "@mantine/core";
import { Message, Section } from "@/pages/Settings/components";
import { ProviderView } from "./components";
import { ProviderList } from "./list";

const EnabledProvidersSection: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <Section name="Enabled providers" header={t("Enabled providers")}>
      <Message>
        <Trans
          i18nKey="Whisper is not a search provider. It is configured in <1>Subtitle flow → Generate from audio</1>."
          components={{
            1: (
              <Text
                component={Link}
                to="/settings/subtitle-flow?step=audio"
                fw={500}
                c="info"
                td="none"
                inherit
                span
              />
            ),
          }}
        />
      </Message>
      <ProviderView
        availableOptions={ProviderList}
        settingsKey="settings-general-enabled_providers"
      ></ProviderView>
    </Section>
  );
};

export default EnabledProvidersSection;
