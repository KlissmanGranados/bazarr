import { FunctionComponent } from "react";
import { Card, List, Stack, Text, Title } from "@mantine/core";
import { Message } from "@/pages/Settings/components";
import { afterText, buildLanguageSummary, FlowWarning, whenText } from "./flow";
import { useFlowConfig } from "./useFlowConfig";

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
        {languages.map((language) => (
          <Stack gap="xs" key={language.code}>
            <Title order={4}>For a missing {language.name} subtitle</Title>
            <List type="ordered" size="sm" spacing={4}>
              {buildLanguageSummary(config, language).map((line) => (
                <List.Item key={line}>{line}</List.Item>
              ))}
            </List>
          </Stack>
        ))}
        <Text size="sm" c="dimmed">
          The flow stops at the first step that gets the subtitle.
        </Text>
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
