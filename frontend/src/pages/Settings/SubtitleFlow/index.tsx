import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { Button, Grid, Group, Text } from "@mantine/core";
import { Layout } from "@/pages/Settings/components";
import { EditorPane } from "./EditorPane";
import { PartId, partsOf, validateFlow } from "./flow";
import { StepList } from "./StepList";
import Summary from "./Summary";
import { useFlowConfig } from "./useFlowConfig";
import styles from "./SubtitleFlow.module.scss";

const FlowScreen: FunctionComponent = () => {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const config = useFlowConfig();
  const warnings = validateFlow(config);
  const parts = partsOf(config);
  // The open step lives in the address, so it can be linked to.
  const step = searchParams.get("step");
  const selected = parts.find((part) => part === step) ?? null;
  const setSelected = (part: PartId | null) =>
    setSearchParams(part ? { step: part } : {});

  return (
    <>
      {/* The top margin keeps the content clear of the Save/Discard bar. */}
      <Group justify="space-between" mt="md">
        <Text size="sm" c="dimmed" maw="70ch">
          {t(
            "How a missing subtitle is obtained and then processed. Choose a step to change it, move it within its group, or use the guided setup.",
          )}
        </Text>
        <Button
          type="button"
          className={styles.guided}
          onClick={() => setSelected(parts[0])}
        >
          {t("Guided setup")}
        </Button>
      </Group>
      <Grid gap="xl" mt="xl">
        {/* Below 62em the editor replaces the list. */}
        <Grid.Col
          span={{ base: 12, md: 5 }}
          visibleFrom={selected ? "md" : undefined}
          data-testid="flow-list"
        >
          <StepList
            selected={selected}
            warnings={warnings}
            onSelect={setSelected}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          {selected ? (
            <EditorPane
              parts={parts}
              selected={selected}
              warnings={warnings}
              onSelect={setSelected}
            />
          ) : (
            <Summary warnings={warnings} />
          )}
        </Grid.Col>
      </Grid>
    </>
  );
};

const SettingsSubtitleFlowView: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <Layout name={t("Subtitle flow")}>
      <FlowScreen />
    </Layout>
  );
};

export default SettingsSubtitleFlowView;
