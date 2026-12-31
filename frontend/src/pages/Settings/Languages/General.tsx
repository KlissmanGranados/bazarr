import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { useLanguages } from "@/apis/hooks";
import {
  Check,
  CollapseBox,
  Layout,
  Message,
  Section,
  Selector,
} from "@/pages/Settings/components";
import {
  defaultUndAudioLang,
  defaultUndEmbeddedSubtitlesLang,
  enabledLanguageKey,
} from "@/pages/Settings/keys";
import { useEnabledLanguages } from "@/utilities/languages";
import { LanguageSelector } from "./components";

const SettingsLanguagesGeneralView: FunctionComponent = () => {
  const { t } = useTranslation();
  const { data: languages } = useLanguages();
  const { data: undAudioLanguages } = useEnabledLanguages();
  const { data: undEmbeddedSubtitlesLanguages } = useEnabledLanguages();
  return (
    <Layout name={t("Languages")}>
      <Section name="Subtitles Language" header={t("Subtitles Language")}>
        <Check
          label={t("Single Language")}
          settingKey="settings-general-single_language"
        ></Check>
        <Message>
          {t(
            "Download a single Subtitles file without adding the language code to the filename.",
          )}
        </Message>
        <Message type="warning">
          {t(
            "We don't recommend enabling this option unless absolutely required (ie: media player not supporting language code in subtitles filename). Results may vary.",
          )}
        </Message>
        <LanguageSelector
          label={t("Languages Filter")}
          placeholder={t("Select languages")}
          settingKey={enabledLanguageKey}
          options={languages ?? []}
        ></LanguageSelector>
      </Section>
      <Section header={t("Embedded Tracks Language")}>
        <Check
          label={t("Deep analyze media file to get audio tracks language.")}
          settingKey="settings-general-parse_embedded_audio_track"
        ></Check>
        <CollapseBox
          indent
          settingKey="settings-general-parse_embedded_audio_track"
        >
          <Selector
            clearable
            settingKey={defaultUndAudioLang}
            label={t("Treat unknown language audio track as")}
            placeholder={t("Select languages")}
            options={undAudioLanguages.map((v) => {
              return { label: v.name, value: v.code2 };
            })}
            settingOptions={{
              onSubmit: (v) => (v === null ? "" : v),
            }}
          ></Selector>
          <Message type="warning">
            {t("Changing this triggers a recalculation of missing subtitles.")}
          </Message>
        </CollapseBox>
        <Selector
          clearable
          settingKey={defaultUndEmbeddedSubtitlesLang}
          label={t("Treat unknown language embedded subtitles track as")}
          placeholder={t("Select languages")}
          options={undEmbeddedSubtitlesLanguages.map((v) => {
            return { label: v.name, value: v.code2 };
          })}
          settingOptions={{
            onSubmit: (v) => (v === null ? "" : v),
          }}
        ></Selector>
        <Message type="warning">
          {t(
            "Changing this triggers a full subtitles indexing using the cache.",
          )}
        </Message>
      </Section>
    </Layout>
  );
};

export default SettingsLanguagesGeneralView;
