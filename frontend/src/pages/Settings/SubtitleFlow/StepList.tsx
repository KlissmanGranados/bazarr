import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Switch,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { msg } from "@/i18n";
import {
  FlowGroup,
  FlowStep,
  FlowWarning,
  groupIds,
  groupNames,
  groupOf,
  PartId,
  partNames,
  partSummary,
  waitsText,
} from "./flow";
import { useFlowConfig } from "./useFlowConfig";
import { useFlowSettings } from "./useFlowSettings";
import styles from "./SubtitleFlow.module.scss";

const groupNotes: Record<FlowGroup, string> = {
  obtain: msg("Ends at the first step that gets a subtitle."),
  process: msg("Takes that subtitle and runs every step that is on, in order."),
};

interface Props {
  selected: PartId | null;
  warnings: FlowWarning[];
  onSelect: (part: PartId) => void;
}

const StepControls: FunctionComponent<{ step: FlowStep }> = ({ step }) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const { order, setEnabled } = useFlowSettings();
  const group = groupOf(step);
  const steps = config.order[group];
  const index = steps.indexOf(step);
  const name = t(partNames[step]);

  const move = (delta: -1 | 1) => {
    const next = [...steps];
    next.splice(index, 1);
    next.splice(index + delta, 0, step);
    order[group].update(next);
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
          aria-label={t("Move {{name}} up", { name })}
          disabled={index === 0}
          onClick={() => move(-1)}
        >
          {t("Move up")}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="default"
          className={styles.move}
          aria-label={t("Move {{name}} down", { name })}
          disabled={index === steps.length - 1}
          onClick={() => move(1)}
        >
          {t("Move down")}
        </Button>
        <Switch
          className={styles.toggle}
          aria-label={t("Use {{name}}", { name })}
          label={config.enabled[step] ? t("On") : t("Off")}
          checked={config.enabled[step]}
          onChange={(e) => setEnabled(step, e.currentTarget.checked)}
        />
      </Group>
    </Group>
  );
};

interface CardProps extends Props {
  part: PartId;
  /** Position inside its group; the fixed parts have none. */
  number?: number;
}

const StepCard: FunctionComponent<CardProps> = ({
  part,
  number,
  selected,
  warnings,
  onSelect,
}) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const marks = warnings.filter((warning) => warning.parts.includes(part));

  return (
    <Card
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
          aria-label={t("Edit {{name}}", { name: t(partNames[part]) })}
          aria-current={part === selected ? "step" : undefined}
          onClick={() => onSelect(part)}
        >
          <Group gap="sm" wrap="nowrap">
            {number !== undefined && (
              <Badge circle size="lg" variant="light">
                {number}
              </Badge>
            )}
            <Stack gap={0}>
              <Text fw={500}>{t(partNames[part])}</Text>
              <Text size="sm" c="dimmed">
                {partSummary(config, part)}
              </Text>
            </Stack>
          </Group>
        </UnstyledButton>
        {/* The text is in the summary: the step only carries a mark for it. */}
        {marks.length > 0 && (
          <Group gap="xs">
            {marks.map((warning) => (
              <Text
                key={warning.message}
                span
                c="warning"
                role="img"
                aria-label={warning.message}
              >
                <FontAwesomeIcon icon={faTriangleExclamation} />
              </Text>
            ))}
          </Group>
        )}
        {part !== "wanted" && part !== "after" && part !== "when" && (
          <StepControls step={part} />
        )}
      </Stack>
    </Card>
  );
};

/** Everything the flow is made of, its two groups boxed and numbered. */
export const StepList: FunctionComponent<Props> = (props) => {
  const { t } = useTranslation();
  const config = useFlowConfig();

  return (
    <Stack gap="md">
      <StepCard {...props} part="wanted" />
      {groupIds.map((group) => (
        <Card
          key={group}
          component="section"
          aria-label={t(groupNames[group])}
          withBorder
          padding="xs"
          className={styles.group}
        >
          <Stack gap="xs">
            <Stack gap={0}>
              <Title order={3} size="h5">
                {t(groupNames[group])}
              </Title>
              <Text size="xs" c="dimmed">
                {t(groupNotes[group])}
              </Text>
            </Stack>
            {config.order[group].map((step, index) => (
              <StepCard {...props} key={step} part={step} number={index + 1} />
            ))}
          </Stack>
        </Card>
      ))}
      <StepCard {...props} part="after" />
      <StepCard {...props} part="when" />
    </Stack>
  );
};
