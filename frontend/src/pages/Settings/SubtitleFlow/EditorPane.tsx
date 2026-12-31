import { FunctionComponent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const index = parts.indexOf(selected);
  const previous = parts[index - 1];
  const next = parts[index + 1];
  const position = {
    number: index + 1,
    total: parts.length,
    name: t(partNames[selected]),
  };
  const stepTitle =
    selected === "wanted" || selected === "after" || selected === "when"
      ? t("Step {{number}} of {{total}}: {{name}}", position)
      : t("Step {{number}} of {{total}}: {{name}} ({{group}})", {
          ...position,
          group: t(groupNames[groupOf(selected)]),
        });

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
              {stepTitle}
            </Text>
            <Title
              order={3}
              ref={heading}
              tabIndex={-1}
              className={styles.heading}
            >
              {t(partQuestions[selected])}
            </Title>
          </Stack>
          <Button
            type="button"
            variant="default"
            onClick={() => onSelect(null)}
          >
            {t("Back to flow")}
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
              {t("Back")}
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" onClick={() => onSelect(next ?? null)}>
            {next
              ? t("Next: {{name}}", { name: t(partNames[next]) })
              : t("Review flow")}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
};
