import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Select, Stack, Text } from "@mantine/core";
import { anyCutoff } from "@/components/forms/profileOptions";
import {
  describeGroupLanguages,
  describeLanguage,
} from "@/utilities/languageProfileSummary";
import { LanguageNameResolver } from "@/utilities/languages";

export interface SearchCompletionProps {
  isEnhanced: boolean;
  cutoff: number | null;
  groups: readonly Language.EnhancedGroup[];
  items: readonly Language.ProfileItem[];
  resolveLanguageName: LanguageNameResolver;
  onChange: (cutoff: number | null) => void;
  notice: string | null;
  onDismissNotice: () => void;
}

const noCutoffValue = "none";

const SearchCompletion: FunctionComponent<SearchCompletionProps> = ({
  cutoff,
  groups,
  isEnhanced,
  items,
  notice,
  onChange,
  onDismissNotice,
  resolveLanguageName,
}) => {
  const { t } = useTranslation();
  const options = useMemo(() => {
    const result = [
      {
        value: noCutoffValue,
        label: t("Keep searching for all unmet requirements"),
      },
    ];

    if (isEnhanced) {
      result.push({
        value: String(anyCutoff),
        label: t("When any requirement is satisfied"),
      });

      for (const group of groups) {
        result.push({
          value: String(group.id),
          label: t("When {{languages}} is satisfied", {
            languages: describeGroupLanguages(group, resolveLanguageName),
          }),
        });
      }

      return result;
    }

    result.push({
      value: String(anyCutoff),
      label: t("When any of these languages is found"),
    });

    for (const item of items) {
      result.push({
        value: String(item.id),
        label: t("When {{language}} is found", {
          language: describeLanguage(item, resolveLanguageName),
        }),
      });
    }

    return result;
  }, [groups, isEnhanced, items, resolveLanguageName, t]);

  return (
    <Stack gap="xs">
      <Select
        label={t("When should Bazarr stop searching?")}
        data={options}
        allowDeselect={false}
        value={cutoff === null ? noCutoffValue : String(cutoff)}
        onChange={(value) =>
          onChange(
            value === null || value === noCutoffValue ? null : Number(value),
          )
        }
      ></Select>
      <Text size="sm" c="dimmed">
        {t(
          "The stopping rule applies to the whole profile. Once it is satisfied, Bazarr stops searching for every remaining requirement, not only the later ones.",
        )}
      </Text>
      <Text size="sm" c="dimmed">
        {t(
          "A requirement with an audio condition counts as satisfied when the audio track does not match, even without downloading a subtitle.",
        )}
      </Text>
      {notice && (
        <Alert
          variant="light"
          role="status"
          aria-live="polite"
          withCloseButton
          onClose={onDismissNotice}
        >
          {t(notice)}
        </Alert>
      )}
    </Stack>
  );
};

export default SearchCompletion;
