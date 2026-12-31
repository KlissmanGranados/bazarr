import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useLanguages } from "@/apis/hooks";
import { Selector } from "@/components/inputs";
import { useSelectorOptions } from "@/utilities";
import { normalizeAudioLanguage } from "@/utilities/languages";

interface Props {
  value?: string | null;
  onChange: (value: string | null) => void;
  sonarrAudio: Language.Info[];
}

// Clearable ISO 639-1 select used by the series and episode audio overrides
const AudioLanguageField: FunctionComponent<Props> = ({
  value,
  onChange,
  sonarrAudio,
}) => {
  const { data } = useLanguages();
  const { t } = useTranslation();

  const languages = useMemo(() => (data ?? []).filter((v) => v.code2), [data]);

  const options = useSelectorOptions(
    languages,
    (v) => v.name,
    (v) => v.code2,
  );

  const sonarr = sonarrAudio
    .map((v) => normalizeAudioLanguage(v.name))
    .join(", ");

  return (
    <Selector
      {...options}
      value={languages.find((v) => v.code2 === value) ?? null}
      onChange={(v) => onChange(v?.code2 ?? null)}
      searchable
      clearable
      clearButtonProps={{ "aria-label": t("Clear audio language") }}
      label={t("Audio language")}
      description={t(
        "Set in Bazarr, overrides the language reported by Sonarr",
      )}
      placeholder={t("Use Sonarr's ({{language}})", {
        language: sonarr || t("Unknown"),
      })}
    ></Selector>
  );
};

export default AudioLanguageField;
