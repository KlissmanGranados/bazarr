import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Accordion,
  Badge,
  Group,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import ChipInput from "@/components/inputs/ChipInput";

export interface AdvancedSettingsProps {
  tag: string | undefined;
  mustContain: string[];
  mustNotContain: string[];
  originalFormat: boolean;
  tagError?: string;
  onTagChange: (tag: string | undefined) => void;
  onMustContainChange: (values: string[]) => void;
  onMustNotContainChange: (values: string[]) => void;
  onOriginalFormatChange: (value: boolean) => void;
}

const normalizeTag = (value: string): string =>
  value.toLowerCase().trim().replace(/\s+/g, "_");

const AdvancedSettings: FunctionComponent<AdvancedSettingsProps> = ({
  mustContain,
  mustNotContain,
  onMustContainChange,
  onMustNotContainChange,
  onOriginalFormatChange,
  onTagChange,
  originalFormat,
  tag,
  tagError,
}) => {
  const { t } = useTranslation();
  const activeParts = useMemo(() => {
    const parts: string[] = [];

    if (tag) {
      parts.push(t("tag"));
    }

    if (mustContain.length > 0) {
      parts.push(t("must contain"));
    }

    if (mustNotContain.length > 0) {
      parts.push(t("must not contain"));
    }

    if (originalFormat) {
      parts.push(t("original format"));
    }

    return parts;
  }, [mustContain, mustNotContain, originalFormat, tag, t]);

  const activeSummary = activeParts.join(", ");

  return (
    <Accordion variant="separated" chevronPosition="right">
      <Accordion.Item value="advanced">
        <Accordion.Control>
          <Stack gap={2}>
            <Group gap="xs" wrap="nowrap">
              <Text fw={600}>{t("Advanced settings")}</Text>
              <Badge size="xs" variant="light" color="secondary">
                {t("{{total}} configured", { total: activeParts.length })}
              </Badge>
            </Group>
            {activeSummary.length > 0 && (
              <Text size="xs" c="dimmed">
                {activeSummary}
              </Text>
            )}
          </Stack>
        </Accordion.Control>
        <Accordion.Panel>
          <Stack gap="sm">
            <TextInput
              id="profile-tag"
              label={t("Tag")}
              placeholder={t("Optional tag")}
              value={tag ?? ""}
              error={tagError}
              onChange={(event) =>
                onTagChange(event.currentTarget.value || undefined)
              }
              onBlur={(event) =>
                onTagChange(
                  normalizeTag(event.currentTarget.value) || undefined,
                )
              }
            ></TextInput>
            <Text size="sm" c="dimmed">
              {t(
                "Used to assign this profile automatically from Sonarr/Radarr tags.",
              )}
            </Text>
            <ChipInput
              label={t("Must contain")}
              value={mustContain}
              onChange={onMustContainChange}
            ></ChipInput>
            <Text size="sm" c="dimmed">
              {t(
                "Subtitles release info must include one of those words or they will be excluded from search results (regex supported).",
              )}
            </Text>
            <ChipInput
              label={t("Must not contain")}
              value={mustNotContain}
              onChange={onMustNotContainChange}
            ></ChipInput>
            <Text size="sm" c="dimmed">
              {t(
                "Subtitles release info including one of those words (case insensitive) will be excluded from search results (regex supported).",
              )}
            </Text>
            <Switch
              label={t("Use original format")}
              checked={originalFormat}
              onChange={(event) =>
                onOriginalFormatChange(event.currentTarget.checked)
              }
            ></Switch>
            <Text size="sm" c="dimmed">
              {t("Download subtitle file without format conversion.")}
            </Text>
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
};

export default AdvancedSettings;
