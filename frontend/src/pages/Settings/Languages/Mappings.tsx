import { FunctionComponent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Text as MantineText } from "@mantine/core";
import { Message } from "@/pages/Settings/components";
import LanguageMappings from "./LanguageMappings";
import { useLatestEnabledLanguages } from "./useLatestLanguages";

/** Editor for `language_equals`, shown in Subtitle flow → Existing subtitles. */
export const MappingsEditor: FunctionComponent = () => {
  const { t } = useTranslation();
  const enabledLanguages = useLatestEnabledLanguages() ?? [];

  return (
    <>
      <Message>
        {t(
          "Accept subtitles reported as one language as another canonical language. Mappings are one-way and apply globally.",
        )}
      </Message>
      {enabledLanguages.length === 0 && (
        <Message type="warning">
          <Trans
            i18nKey="Mappings need at least one enabled language. <1>Enable languages in the General tab</1>."
            components={{
              1: (
                <MantineText
                  component={Link}
                  to="/settings/languages/general"
                  fw={500}
                  c="info"
                  td="none"
                  span
                />
              ),
            }}
          />
        </Message>
      )}
      <LanguageMappings></LanguageMappings>
    </>
  );
};
