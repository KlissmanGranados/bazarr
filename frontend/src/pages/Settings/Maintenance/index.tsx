import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Layout,
  Message,
  Section,
  Selector,
  Text,
} from "@/pages/Settings/components";
import { Environment } from "@/utilities";
import { branchOptions } from "./options";

const SettingsMaintenanceView: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <Layout name={t("Maintenance")}>
      <Section header={t("Updates")} hidden={!Environment.canUpdate}>
        <Check
          label={t("Automatic")}
          settingKey="settings-general-auto_update"
        ></Check>
        <Message>{t("Automatically download and install updates")}</Message>
        <Selector
          options={branchOptions}
          settingKey="settings-general-branch"
        ></Selector>
        <Message>{t("Branch used by update mechanism")}</Message>
      </Section>
      <Section header={t("Logging")}>
        <Check label={t("Debug")} settingKey="settings-general-debug"></Check>
        <Message>
          {t("Debug logging should only be enabled temporarily")}
        </Message>
        <Text
          label={t("Include Filter")}
          settingKey="settings-log-include_filter"
        ></Text>
        <Text
          label={t("Exclude Filter")}
          settingKey="settings-log-exclude_filter"
        ></Text>
        <Check
          label={t("Use Regular Expressions (Regex)")}
          settingKey="settings-log-use_regex"
        ></Check>
        <Check
          label={t("Ignore Case")}
          settingKey="settings-log-ignore_case"
        ></Check>
      </Section>
    </Layout>
  );
};

export default SettingsMaintenanceView;
