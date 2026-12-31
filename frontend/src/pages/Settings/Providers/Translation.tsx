import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Check, Message, Section } from "@/pages/Settings/components";

const AutomaticTranslationSection: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <Section header={t("Automatic translation")}>
      <Check
        label={t("Enable on-demand auto-translation (manual / API)")}
        settingKey="settings-translator-auto_translate_manual_enabled"
      ></Check>
      <Message>
        {t(
          "Allow running configured language-pair translation manually from the UI or via the REST API. Checks external subtitles (.srt/.ass) first, then extracts compatible embedded tracks (srt/subrip, ass/ssa) via ffmpeg.",
        )}
      </Message>
      <Check
        label={t("Preserve original format")}
        settingKey="settings-translator-auto_translate_original_format"
      ></Check>
      <Message>
        {t(
          "Keep the source subtitle format (e.g., .ass, .ssa) instead of always writing .srt when supported by the active translator.",
        )}
      </Message>
    </Section>
  );
};

export default AutomaticTranslationSection;
