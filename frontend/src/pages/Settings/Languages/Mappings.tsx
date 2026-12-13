import { FunctionComponent } from "react";
import { Link } from "react-router";
import { Text as MantineText } from "@mantine/core";
import {
  Layout,
  Message,
  MovedToSubtitleFlow,
  Section,
} from "@/pages/Settings/components";
import LanguageMappings from "./LanguageMappings";
import { useLatestEnabledLanguages } from "./useLatestLanguages";

const SettingsLanguageMappingsView: FunctionComponent = () => {
  return (
    <Layout name="Languages">
      <Section header="Language mappings">
        <MovedToSubtitleFlow
          what="Language mappings"
          step="Already have it"
        ></MovedToSubtitleFlow>
      </Section>
    </Layout>
  );
};

/** Editor for `language_equals`, shown in Subtitle flow → Already have it. */
export const MappingsEditor: FunctionComponent = () => {
  const enabledLanguages = useLatestEnabledLanguages() ?? [];

  return (
    <>
      <Message>
        Accept subtitles reported as one language as another canonical language.
        Mappings are one-way and apply globally.
      </Message>
      {enabledLanguages.length === 0 && (
        <Message type="warning">
          Mappings need at least one enabled language.{" "}
          <MantineText
            component={Link}
            to="/settings/languages/general"
            fw={500}
            c="info"
            td="none"
            span
          >
            Enable languages in the General tab
          </MantineText>
          .
        </Message>
      )}
      <LanguageMappings></LanguageMappings>
    </>
  );
};

export default SettingsLanguageMappingsView;
