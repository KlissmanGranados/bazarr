import { FunctionComponent, useEffect, useRef } from "react";
import { Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { Message } from "@/pages/Settings/components";
import { PartEditor } from "./editors";
import {
  FlowWarning,
  groupNames,
  groupOf,
  PartId,
  partNames,
  partQuestions,
} from "./flow";
import styles from "./SubtitleFlow.module.scss";

interface Props {
  parts: PartId[];
  selected: PartId;
  warnings: FlowWarning[];
  onSelect: (part: PartId | null) => void;
}

/** The editor of one part, with the Back/Next walk of the guided setup. */
export const EditorPane: FunctionComponent<Props> = ({
  parts,
  selected,
  warnings,
  onSelect,
}) => {
  const heading = useRef<HTMLHeadingElement>(null);
  const index = parts.indexOf(selected);
  const previous = parts[index - 1];
  const next = parts[index + 1];
  const group =
    selected === "wanted" || selected === "after" || selected === "when"
      ? ""
      : ` (${groupNames[groupOf(selected)]})`;

  // Brings the new editor into view, which matters when it replaces the list.
  useEffect(() => {
    heading.current?.focus();
  }, [selected]);

  return (
    <Card withBorder padding="md" data-testid="flow-editor">
      <Stack gap="sm" className={styles.editor}>
        <Group justify="space-between" align="flex-start">
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              Step {index + 1} of {parts.length}: {partNames[selected]}
              {group}
            </Text>
            <Title
              order={3}
              ref={heading}
              tabIndex={-1}
              className={styles.heading}
            >
              {partQuestions[selected]}
            </Title>
          </Stack>
          <Button
            type="button"
            variant="default"
            onClick={() => onSelect(null)}
          >
            Back to flow
          </Button>
        </Group>
        {/* The summary is not on screen while an editor is open, so the
            warnings about this part are said here. */}
        {warnings
          .filter((warning) => warning.parts.includes(selected))
          .map((warning) => (
            <Message key={warning.message} type="warning">
              {warning.message}
            </Message>
          ))}
        <Stack gap="xs">
          <PartEditor key={selected} part={selected} />
        </Stack>
        <Group justify="space-between">
          {previous ? (
            <Button
              type="button"
              variant="default"
              onClick={() => onSelect(previous)}
            >
              Back
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" onClick={() => onSelect(next ?? null)}>
            {next ? `Next: ${partNames[next]}` : "Review flow"}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
};
