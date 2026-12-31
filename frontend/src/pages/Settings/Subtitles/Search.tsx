import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  CollapseBox,
  Message,
  Section,
  Slider,
} from "@/pages/Settings/components";

export const UpgradeOptions: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <Section header={t("Upgrading subtitles")}>
      <Check
        label={t("Upgrade previously downloaded subtitles")}
        settingKey="settings-general-upgrade_subs"
      ></Check>
      <Message>
        {t(
          "Schedule a task to upgrade subtitles previously downloaded by Bazarr.",
        )}
      </Message>
      <CollapseBox settingKey="settings-general-upgrade_subs">
        <Slider
          label={t("Days to look back")}
          suffix={t(" days")}
          settingKey="settings-general-days_to_upgrade_subs"
          max={30}
          mb="lg"
        ></Slider>
        <Message>
          {t("Number of days to go back in history to upgrade subtitles.")}
        </Message>
        <Check
          label={t("Upgrade manually downloaded or translated subtitles")}
          settingKey="settings-general-upgrade_manual"
        ></Check>
        <Message>
          {t(
            "Enable or disable upgrade of manually downloaded or translated subtitles.",
          )}
        </Message>
      </CollapseBox>
    </Section>
  );
};

export const PerformanceOptions: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <Section header={t("Performance / optimization")}>
      <Check
        label={t("Search enabled providers simultaneously")}
        settingKey="settings-general-multithreading"
      ></Check>
      <Message>
        {t(
          "Search multiple providers at once. (Don't choose this on low powered devices).",
        )}
      </Message>
      <Check
        label={t("Skip video file hash calculation")}
        settingKey="settings-general-skip_hashing"
      ></Check>
      <Message>
        {t(
          "Skip video file hashing during search process to prevent a sleeping hard disk drive from waking up. However, this may decrease your search results scores.",
        )}
      </Message>
    </Section>
  );
};
