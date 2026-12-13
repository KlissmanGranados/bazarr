import { FunctionComponent } from "react";
import { Card, List, Stack, Text, Title } from "@mantine/core";
import { Message } from "@/pages/Settings/components";
import {
  buildClassicSummary,
  buildLanguageSummary,
  validateFlow,
} from "./flow";
import { useFlowConfig } from "./useFlowConfig";

/** Side panel: what Bazarr will do for a missing subtitle, from staged values. */
const Summary: FunctionComponent = () => {
  const config = useFlowConfig();
  const warnings = validateFlow(config);

  return (
    <Card
      withBorder
      padding="md"
      data-testid="subtitle-flow-summary"
      style={{ position: "sticky", top: "4.5rem" }}
    >
      <Stack gap="xs">
        <Title order={4}>Summary</Title>
        <Text size="xs" c="dimmed">
          Reflects your changes before you save them.
        </Text>

        {warnings.map((warning) => (
          <Message key={warning} type="warning">
            {warning}
          </Message>
        ))}

        {config.pipelineEnabled ? (
          config.wantedLanguages.length > 0 ? (
            config.wantedLanguages.map((language) => (
              <Stack gap={4} key={language.code}>
                <Text size="sm" fw={500}>
                  For a missing {language.name} subtitle, Bazarr will:
                </Text>
                <List type="ordered" size="sm" spacing={2}>
                  {buildLanguageSummary(config, language).map((line) => (
                    <List.Item key={line}>{line}</List.Item>
                  ))}
                </List>
              </Stack>
            ))
          ) : (
            <Message>
              No wanted language yet. Create a language profile and make it the
              default for new series and movies.
            </Message>
          )
        ) : (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              The subtitle flow is off. Classic behavior:
            </Text>
            <List size="sm" spacing={2}>
              {buildClassicSummary(config).map((line) => (
                <List.Item key={line}>{line}</List.Item>
              ))}
            </List>
          </Stack>
        )}
      </Stack>
    </Card>
  );
};

export default Summary;
