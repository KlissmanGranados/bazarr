import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mantine/core";
import { faGraduationCap } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useOnboarding } from "@/contexts/Onboarding";
import { uiLanguageKey, useTranslatedOptions } from "@/i18n";
import {
  Layout,
  Message,
  Section,
  Selector,
} from "@/pages/Settings/components";
import { uiPageSizeKey } from "@/utilities/storage";
import {
  colorSchemeOptions,
  pageSizeOptions,
  showLiveBadgeOption,
  uiLanguageOptions,
} from "./options";

const SettingsUIView: FunctionComponent = () => {
  const { t } = useTranslation();
  const { startTour } = useOnboarding();
  const languages = useTranslatedOptions(uiLanguageOptions);
  const colorSchemes = useTranslatedOptions(colorSchemeOptions);
  const liveBadge = useTranslatedOptions(showLiveBadgeOption);

  return (
    <Layout name={t("UI")}>
      <Section header={t("Language")}>
        <Selector
          label={t("Interface Language")}
          options={languages}
          settingKey={uiLanguageKey}
          defaultValue={"auto"}
        ></Selector>
        <Message>
          {t(
            "Changes the language of this interface only. The languages of your subtitles are set in Languages.",
          )}
        </Message>
      </Section>
      <Section header={t("Onboarding")}>
        <Message>
          {t(
            "Replay the guided tour that walks through connecting Sonarr and Radarr, choosing subtitle languages and providers, and applying a language profile to your library.",
          )}
        </Message>
        <Button
          type="button"
          variant="light"
          leftSection={<FontAwesomeIcon icon={faGraduationCap} />}
          onClick={startTour}
          w="fit-content"
        >
          {t("Restart guided setup")}
        </Button>
      </Section>
      <Section header={t("List View")}>
        <Selector
          label={t("Page Size")}
          options={pageSizeOptions}
          settingKey={uiPageSizeKey}
          defaultValue={50}
        ></Selector>
      </Section>
      <Section header={t("Style")}>
        <Selector
          label={t("Theme")}
          options={colorSchemes}
          settingKey="settings-general-theme"
          defaultValue={"auto"}
        ></Selector>
      </Section>
      <Section header={t("Badge Display")}>
        <Selector
          label={t("Show Live Badge")}
          options={liveBadge}
          settingKey="settings-general-show_live_badge"
          defaultValue={"auto"}
        ></Selector>
        <Message>
          {t(
            "Controls whether the “LIVE” badge appears while Bazarr is connected to Sonarr or Radarr. Turn this off if you prefer a cleaner interface. The “DOWN” badge (connection lost) and the “OFF” badge (real-time updates disabled) are always shown so the two states stay distinguishable. This option affects badge visibility only, not the actual connection status.",
          )}
        </Message>
      </Section>
    </Layout>
  );
};

export default SettingsUIView;
