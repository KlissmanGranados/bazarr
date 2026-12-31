import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Card, List, Stack, Text, Title } from "@mantine/core";
import { msg } from "@/i18n";
import { Message } from "@/pages/Settings/components";
import {
  afterText,
  buildLanguageSummary,
  FlowGroup,
  FlowWarning,
  groupIds,
  groupNames,
  whenText,
} from "./flow";
import { useFlowConfig } from "./useFlowConfig";

const groupEnds: Record<FlowGroup, [steps: string, none: string]> = {
  obtain: [
    msg("Obtain ends at the first step that gets a subtitle."),
    msg("No step can get a subtitle."),
  ],
  process: [
    msg("Every step that is on runs, in this order."),
    msg("The subtitle is saved as it was obtained."),
  ],
};

/** What Bazarr will do for a missing subtitle, from staged values. */
const Summary: FunctionComponent<{ warnings: FlowWarning[] }> = ({
  warnings,
}) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const languages = config.wantedLanguages;

  return (
    <Card withBorder padding="md" data-testid="subtitle-flow-summary">
      <Stack gap="md">
        {languages.length === 0 && (
          <Message>
            {t(
              "No wanted language yet. Create a language profile and make it the default for new series and movies.",
            )}
          </Message>
        )}
        {languages.map((language) => {
          const lines = buildLanguageSummary(config, language);
          return (
            <Stack gap="xs" key={language.code}>
              <Title order={4}>
                {t("For a missing {{name}} subtitle", { name: language.name })}
              </Title>
              {groupIds.map((group) => (
                <Stack
                  key={group}
                  gap={4}
                  component="section"
                  aria-label={t("{{group}} for {{name}}", {
                    group: t(groupNames[group]),
                    name: language.name,
                  })}
                >
                  <Title order={5}>{t(groupNames[group])}</Title>
                  <List type="ordered" size="sm" spacing={4}>
                    {lines[group].map((line, index) => (
                      <List.Item key={index}>{line}</List.Item>
                    ))}
                  </List>
                  <Text size="sm" c="dimmed">
                    {t(groupEnds[group][lines[group].length > 0 ? 0 : 1])}
                  </Text>
                </Stack>
              ))}
            </Stack>
          );
        })}
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {t("After saving")}
          </Text>
          <Text size="sm">{afterText(config)}</Text>
          <Text size="sm" fw={500}>
            {t("When it runs")}
          </Text>
          <Text size="sm">{whenText(config)}</Text>
        </Stack>
        {warnings.map((warning) => (
          <Message key={warning.message} type="warning">
            {warning.message}
          </Message>
        ))}
        <Text size="xs" c="dimmed">
          {t("Reflects your changes before you save them.")}
        </Text>
      </Stack>
    </Card>
  );
};

export default Summary;
