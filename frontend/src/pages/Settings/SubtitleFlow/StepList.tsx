import { FunctionComponent } from "react";
import {
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Switch,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { Message } from "@/pages/Settings/components";
import {
  FlowStep,
  FlowWarning,
  PartId,
  partNames,
  partSummary,
  waitsText,
} from "./flow";
import { useFlowConfig } from "./useFlowConfig";
import { useFlowSettings } from "./useFlowSettings";
import styles from "./SubtitleFlow.module.scss";

interface Props {
  parts: PartId[];
  selected: PartId | null;
  warnings: FlowWarning[];
  onSelect: (part: PartId) => void;
}

const StepControls: FunctionComponent<{ step: FlowStep }> = ({ step }) => {
  const config = useFlowConfig();
  const { order, setEnabled } = useFlowSettings();
  const index = config.order.indexOf(step);
  const name = partNames[step];

  const move = (delta: -1 | 1) => {
    const next = [...config.order];
    next.splice(index, 1);
    next.splice(index + delta, 0, step);
    order.update(next);
  };

  return (
    <Group gap="xs" justify="space-between">
      <Text size="xs" c="dimmed">
        {waitsText(config, step)}
      </Text>
      <Group gap="xs" className={styles.controls}>
        <Button
          type="button"
          size="xs"
          variant="default"
          className={styles.move}
          aria-label={`Move ${name} up`}
          disabled={index === 0}
          onClick={() => move(-1)}
        >
          Move up
        </Button>
        <Button
          type="button"
          size="xs"
          variant="default"
          className={styles.move}
          aria-label={`Move ${name} down`}
          disabled={index === config.order.length - 1}
          onClick={() => move(1)}
        >
          Move down
        </Button>
        <Switch
          className={styles.toggle}
          aria-label={`Use ${name}`}
          label={config.enabled[step] ? "On" : "Off"}
          checked={config.enabled[step]}
          onChange={(e) => setEnabled(step, e.currentTarget.checked)}
        />
      </Group>
    </Group>
  );
};

/** The numbered list of everything the flow is made of. */
export const StepList: FunctionComponent<Props> = ({
  parts,
  selected,
  warnings,
  onSelect,
}) => {
  const config = useFlowConfig();

  return (
    <Stack gap="xs">
      {parts.map((part, index) => (
        <Card
          key={part}
          withBorder
          padding="sm"
          data-testid={`flow-step-${part}`}
          data-selected={part === selected || undefined}
          className={styles.card}
        >
          <Stack gap="xs">
            <UnstyledButton
              type="button"
              className={styles.pick}
              aria-label={`Edit ${partNames[part]}`}
              aria-current={part === selected ? "step" : undefined}
              onClick={() => onSelect(part)}
            >
              <Group gap="sm" wrap="nowrap">
                <Badge circle size="lg" variant="light">
                  {index + 1}
                </Badge>
                <Stack gap={0}>
                  <Text fw={500}>{partNames[part]}</Text>
                  <Text size="sm" c="dimmed">
                    {partSummary(config, part)}
                  </Text>
                </Stack>
              </Group>
            </UnstyledButton>
            {part !== "wanted" && part !== "after" && part !== "when" && (
              <StepControls step={part} />
            )}
            {warnings
              .filter((warning) => warning.parts.includes(part))
              .map((warning) => (
                <Message key={warning.message} type="warning">
                  {warning.message}
                </Message>
              ))}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
};
