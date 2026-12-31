import { FunctionComponent } from "react";
import { Card, List, Stack, Text, Title } from "@mantine/core";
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
    "Obtain ends at the first step that gets a subtitle.",
    "No step can get a subtitle.",
  ],
  process: [
    "Every step that is on runs, in this order.",
    "The subtitle is saved as it was obtained.",
  ],
};

/** What Bazarr will do for a missing subtitle, from staged values. */
const Summary: FunctionComponent<{ warnings: FlowWarning[] }> = ({
  warnings,
}) => {
  const config = useFlowConfig();
  const languages = config.wantedLanguages;

  return (
    <Card withBorder padding="md" data-testid="subtitle-flow-summary">
      <Stack gap="md">
        {languages.length === 0 && (
          <Message>
            No wanted language yet. Create a language profile and make it the
            default for new series and movies.
          </Message>
        )}
        {languages.map((language) => {
          const lines = buildLanguageSummary(config, language);
          return (
            <Stack gap="xs" key={language.code}>
              <Title order={4}>For a missing {language.name} subtitle</Title>
              {groupIds.map((group) => (
                <Stack
                  key={group}
                  gap={4}
                  component="section"
                  aria-label={`${groupNames[group]} for ${language.name}`}
                >
                  <Title order={5}>{groupNames[group]}</Title>
                  <List type="ordered" size="sm" spacing={4}>
                    {lines[group].map((line, index) => (
                      <List.Item key={index}>{line}</List.Item>
                    ))}
                  </List>
                  <Text size="sm" c="dimmed">
                    {groupEnds[group][lines[group].length > 0 ? 0 : 1]}
                  </Text>
                </Stack>
              ))}
            </Stack>
          );
        })}
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            After saving
          </Text>
          <Text size="sm">
            {afterText(
              config,
              languages.length === 1 ? languages[0] : undefined,
            )}
          </Text>
          <Text size="sm" fw={500}>
            When it runs
          </Text>
          <Text size="sm">{whenText(config)}</Text>
        </Stack>
        {warnings.map((warning) => (
          <Message key={warning.message} type="warning">
            {warning.message}
          </Message>
        ))}
        <Text size="xs" c="dimmed">
          Reflects your changes before you save them.
        </Text>
      </Stack>
    </Card>
  );
};

export default Summary;
