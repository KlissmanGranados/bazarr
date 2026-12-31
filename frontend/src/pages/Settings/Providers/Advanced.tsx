import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Check, Message, Section } from "@/pages/Settings/components";

const ProviderAdvancedSection: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <Section header={t("Advanced")}>
      <Check
        label={t("Disable All Providers HTTPS Certificate Validation")}
        settingKey="settings-general-disable_all_providers_ssl_verify"
      ></Check>
      <Message>
        {t(
          "Disable all providers HTTPS certificate validation. Do not change unless you get SSL issues with providers and you understand the risks.",
        )}
      </Message>
    </Section>
  );
};

export default ProviderAdvancedSection;
