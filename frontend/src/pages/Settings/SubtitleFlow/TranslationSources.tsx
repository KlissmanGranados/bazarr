import { FunctionComponent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { faArrowUp, faPlus, faTrash } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useLanguages } from "@/apis/hooks";
import { ANY_LANGUAGE, moveItem, pairSources, splitPair } from "./flow";
import { useFlowConfig } from "./useFlowConfig";
import { useStaged } from "./useFlowSettings";
import styles from "./SubtitleFlow.module.scss";

const useLanguageOptions = () => {
  const { data } = useLanguages();
  return [...(data ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ code2, name }) => ({ value: code2.toLowerCase(), label: name }));
};

interface GoalProps {
  target: string;
  name: string;
  sources: string[];
  onChange: (sources: string[]) => void;
}

/** The languages one wanted language can be translated from, in order. */
const Goal: FunctionComponent<GoalProps> = ({
  target,
  name,
  sources,
  onChange,
}) => {
  const { t } = useTranslation();
  const languages = useLanguageOptions();
  const [candidate, setCandidate] = useState<string | null>(null);
  const options = [
    { value: ANY_LANGUAGE, label: t("Any other language") },
    ...languages,
  ];
  const labelOf = (code: string) =>
    options.find(({ value }) => value === code)?.label ?? code;

  return (
    <Card
      withBorder
      padding="sm"
      component="section"
      aria-label={t("To get {{name}}", { name })}
    >
      <Stack gap="xs">
        <Text fw={500}>{t("To get {{name}}", { name })}</Text>
        {sources.length === 0 && (
          <Text size="sm" c="dimmed">
            {t(
              "No language chosen. Any subtitle you already have is used, on disk or inside the video, but none is searched online to translate it.",
            )}
          </Text>
        )}
        {sources.map((source, index) => (
          <Group key={source} justify="space-between" wrap="nowrap" gap="sm">
            <Group gap="sm" wrap="nowrap">
              <Badge circle size="lg" variant="light" flex="none">
                {index + 1}
              </Badge>
              <Stack gap={0}>
                <Text size="sm">{labelOf(source)}</Text>
                <Text size="sm" c="dimmed">
                  {source === ANY_LANGUAGE
                    ? t(
                        "Only if you already have it: on disk or inside the video",
                      )
                    : t("Looked for on disk, inside the video and online")}
                </Text>
              </Stack>
            </Group>
            <Group gap="xs" wrap="nowrap">
              <ActionIcon
                variant="default"
                size="lg"
                className={styles.icon}
                aria-label={t("Move {{name}} up", { name: labelOf(source) })}
                disabled={index === 0}
                onClick={() => onChange(moveItem(sources, index, -1))}
              >
                <FontAwesomeIcon icon={faArrowUp} />
              </ActionIcon>
              <ActionIcon
                variant="default"
                size="lg"
                className={styles.icon}
                aria-label={t("Remove {{name}}", { name: labelOf(source) })}
                onClick={() =>
                  onChange(sources.filter((item) => item !== source))
                }
              >
                <FontAwesomeIcon icon={faTrash} />
              </ActionIcon>
            </Group>
          </Group>
        ))}
        <Group align="flex-end" gap="xs">
          <Select
            className={styles.grow}
            label={t("Language to translate {{name}} from", { name })}
            placeholder={t("Choose a language")}
            searchable
            data={options.filter(
              ({ value }) => value !== target && !sources.includes(value),
            )}
            value={candidate}
            onChange={setCandidate}
          />
          <Button
            type="button"
            variant="default"
            leftSection={<FontAwesomeIcon icon={faPlus} />}
            disabled={candidate === null}
            aria-label={t("Add language for {{name}}", { name })}
            onClick={() => {
              if (candidate !== null) {
                onChange([...sources, candidate]);
                setCandidate(null);
              }
            }}
          >
            {t("Add language")}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
};

/** The translation pairs, grouped by the language they produce. */
export const TranslationSources: FunctionComponent = () => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const languages = useLanguageOptions();
  const pairs = useStaged<string[]>(
    "settings-translator-auto_translate_pairs",
    [],
  );
  // Languages picked here that have no pair yet
  const [added, setAdded] = useState<string[]>([]);

  const targets = Array.from(
    new Set([
      ...config.wantedLanguages.map(({ code }) => code.toLowerCase()),
      ...config.pairs.map((pair) => splitPair(pair)[1]).filter(Boolean),
      ...added,
    ]),
  );

  const update = (target: string, sources: string[]) =>
    pairs.update([
      ...config.pairs.filter((pair) => splitPair(pair)[1] !== target),
      ...sources.map((source) => `${source}:${target}`),
    ]);

  return (
    <Stack gap="xs">
      {targets.map((target) => (
        <Goal
          key={target}
          target={target}
          name={config.languageNames[target] ?? target}
          sources={pairSources(config, target)}
          onChange={(sources) => {
            // Keeps the group on screen when its last language is removed
            setAdded((codes) => [...codes, target]);
            update(target, sources);
          }}
        />
      ))}
      <Select
        label={t("Translate into another language")}
        description={t(
          "For languages outside your default profiles, or to translate on demand.",
        )}
        placeholder={t("Choose a language")}
        searchable
        data={languages.filter(({ value }) => !targets.includes(value))}
        value={null}
        onChange={(code) => {
          if (code !== null) {
            setAdded((codes) => [...codes, code]);
          }
        }}
      />
    </Stack>
  );
};
