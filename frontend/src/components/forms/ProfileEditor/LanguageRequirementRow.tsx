import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Select, Stack, Text } from "@mantine/core";
import { faBullseye, faTrash } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Action } from "@/components";
import {
  inclusionOptions,
  inclusionPatch,
  inclusionValue,
  subtitlesTypeOptions,
  subtitleTypePatch,
  subtitleTypeValue,
} from "@/components/forms/profileOptions";
import { useTranslatedOptions } from "@/i18n";
import styles from "./ProfileEditor.module.scss";

export interface LanguageOption {
  value: string;
  label: string;
}

export interface LanguageRequirementRowProps {
  item: Language.ProfileItem;
  languageData: readonly LanguageOption[];
  languageName: string;
  isCutoff: boolean;
  error?: string;
  condition?: string;
  onChange: (patch: Partial<Language.ProfileItem>) => void;
  onRemove: () => void;
  onToggleCutoff?: () => void;
}

const LanguageRequirementRow: FunctionComponent<
  LanguageRequirementRowProps
> = ({
  condition,
  error,
  isCutoff,
  item,
  languageData,
  languageName,
  onChange,
  onRemove,
  onToggleCutoff,
}) => {
  const { t } = useTranslation();
  const types = useTranslatedOptions(subtitlesTypeOptions);
  const inclusions = useTranslatedOptions(inclusionOptions);

  return (
    <Stack gap={4}>
      <div className={styles.row}>
        <Select
          id={`profile-language-${item.id}`}
          aria-label={t("Language")}
          searchable
          placeholder={t("Select a language")}
          data={languageData}
          value={item.language.length > 0 ? item.language : null}
          error={error}
          onChange={(value) => onChange({ language: value ?? "" })}
        ></Select>
        <Select
          aria-label={t("Subtitle type")}
          allowDeselect={false}
          data={types}
          value={subtitleTypeValue(item)}
          onChange={(value) => {
            if (value) {
              onChange(subtitleTypePatch(value));
            }
          }}
        ></Select>
        <Select
          aria-label={t("Search only when")}
          allowDeselect={false}
          data={inclusions}
          value={inclusionValue(item)}
          onChange={(value) => {
            if (value) {
              onChange(inclusionPatch(value));
            }
          }}
        ></Select>
        <div className={styles.rowActions}>
          {onToggleCutoff && (
            <Action
              label={
                isCutoff
                  ? t("Stop searching after {{name}}", { name: languageName })
                  : t("Stop searching when {{name}} is found", {
                      name: languageName,
                    })
              }
              icon={faBullseye}
              className={styles.touchAction}
              variant={isCutoff ? "filled" : "subtle"}
              color={isCutoff ? "brand" : "secondary"}
              onClick={onToggleCutoff}
            ></Action>
          )}
          <Action
            label={t("Remove {{name}}", { name: languageName })}
            icon={faTrash}
            c="danger"
            className={styles.touchAction}
            onClick={onRemove}
          ></Action>
        </div>
      </div>
      {condition && (
        <Text size="xs" c="dimmed">
          {condition}
        </Text>
      )}
      {isCutoff && (
        <Text size="xs" className={styles.cutoffHint}>
          <FontAwesomeIcon icon={faBullseye} />
          {t("Stops searching once this language is found.")}
        </Text>
      )}
    </Stack>
  );
};

export default LanguageRequirementRow;
