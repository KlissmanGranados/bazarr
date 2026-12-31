import { FunctionComponent, useCallback, useMemo } from "react";
import { Trans, useTranslation } from "react-i18next";
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Group,
  Kbd,
  List,
  SimpleGrid,
  Skeleton,
  Stack,
  Stepper,
  Text,
  Title,
} from "@mantine/core";
import {
  faArrowRight,
  faArrowRightArrowLeft,
  faChevronDown,
  faInfoCircle,
  faPen,
  faPlus,
  faTrash,
  faWrench,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useLanguages } from "@/apis/hooks";
import { Action } from "@/components";
import { t } from "@/i18n";
import { useModals } from "@/modules/modals";
import { languageEqualsKey } from "@/pages/Settings/keys";
import { useLatestEnabledLanguages } from "@/pages/Settings/Languages/useLatestLanguages";
import { useFormActions } from "@/pages/Settings/utilities/FormValues";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import { LanguageMappingEditorModal } from "./EditorModal";
import {
  applyRuleSet,
  buildLanguageMappingView,
  flipRuleSet,
  getParsedLanguageMappings,
  LanguageMappingEntry,
  languageMappingPresets,
  LanguageMappingPurpose,
  LanguageMappingRule,
  languageMappingVariantLabel,
  normalizeLanguageMappingRule,
  RawRuleRef,
  removeRuleSet,
  validateLanguageMapping,
} from "./model";
import styles from "./index.module.scss";

const unresolvedReason = (
  entry: Extract<LanguageMappingEntry, { kind: "unresolved" }>,
) => {
  switch (entry.reason) {
    case "unknown-source":
      return t(
        "The source language is not available in the current language list.",
      );
    case "unknown-target":
      return t(
        "The target language is not available in the current language list.",
      );
    case "unknown-languages":
      return t("Neither language is available in the current language list.");
    default:
      return t("This value does not use the expected source:target format.");
  }
};

const LanguageMappings: FunctionComponent = () => {
  const { t } = useTranslation();
  const { data: languages, error: languagesError, isLoading } = useLanguages();
  const enabledLanguages = useLatestEnabledLanguages();
  const configuredRules = useSettingValue<string[]>(languageEqualsKey, {
    defaultValue: [],
  });
  const rawRules = useMemo(() => configuredRules ?? [], [configuredRules]);
  const { setValue } = useFormActions();
  const modals = useModals();

  const knownLanguages = useMemo(() => languages ?? [], [languages]);
  const enabledCode2 = useMemo(
    () => new Set(enabledLanguages.map((language) => language.code2)),
    [enabledLanguages],
  );
  const targetLanguages = useMemo(
    () => knownLanguages.filter((language) => enabledCode2.has(language.code2)),
    [enabledCode2, knownLanguages],
  );
  const entries = useMemo(
    () => buildLanguageMappingView(rawRules, knownLanguages),
    [knownLanguages, rawRules],
  );

  const setRawRules = useCallback(
    (next: string[]) => setValue(next, languageEqualsKey),
    [setValue],
  );

  const openEditor = useCallback(
    (
      options: {
        refs?: RawRuleRef[];
        purpose?: LanguageMappingPurpose;
        initialRule?: LanguageMappingRule;
      } = {},
    ) => {
      const refs = options.refs ?? [];
      modals.openContextModal(
        LanguageMappingEditorModal,
        {
          languages: [...knownLanguages],
          targetLanguages: [...targetLanguages],
          rawRules: [...rawRules],
          editingRefs: refs,
          initialPurpose: options.purpose,
          initialRule: options.initialRule,
          onComplete: (encodedRules) => {
            const next = applyRuleSet(rawRules, refs, encodedRules);
            if (next) setRawRules(next);
          },
        },
        { title: t("Language mapping") },
      );
    },
    [knownLanguages, modals, rawRules, setRawRules, t, targetLanguages],
  );

  const remove = useCallback(
    (refs: RawRuleRef[], label: string) => {
      modals.openConfirmModal({
        title: t("Remove language mapping?"),
        children: (
          <Text size="sm">
            <Trans
              i18nKey="Remove <1>{{label}}</1>? The change will remain pending until you save the settings page."
              values={{ label }}
              components={{ 1: <strong /> }}
            />
          </Text>
        ),
        labels: { confirm: t("Remove"), cancel: t("Cancel") },
        confirmProps: { color: "danger" },
        onConfirm: () => {
          const next = removeRuleSet(rawRules, refs);
          if (next) setRawRules(next);
        },
      });
    },
    [modals, rawRules, setRawRules, t],
  );

  const flip = useCallback(
    (refs: RawRuleRef[]) => {
      const next = flipRuleSet(rawRules, refs);
      if (next) setRawRules(next);
    },
    [rawRules, setRawRules],
  );

  const availablePresets = useMemo(
    () =>
      languageMappingPresets.flatMap((preset) => {
        const source = knownLanguages.find(
          (language) => language.code3 === preset.source,
        );
        const target = knownLanguages.find(
          (language) => language.code3 === preset.target,
        );
        if (!source || !target) return [];
        const applied = entries.some(
          (entry) =>
            entry.kind === "language-alias" &&
            entry.sourceLanguage.code3 === preset.source &&
            entry.targetLanguage.code3 === preset.target,
        );
        const matchingVariants = new Set(
          getParsedLanguageMappings(rawRules)
            .map((rule) => normalizeLanguageMappingRule(rule, knownLanguages))
            .filter(
              (rule) =>
                rule.source.code === preset.source &&
                rule.target.code === preset.target &&
                rule.source.variant === rule.target.variant,
            )
            .map((rule) => rule.source.variant),
        );
        return [
          {
            ...preset,
            sourceLanguage: source,
            targetLanguage: target,
            enabled: enabledCode2.has(target.code2),
            applied,
            needsReview: !applied && matchingVariants.size > 0,
          },
        ];
      }),
    [enabledCode2, entries, knownLanguages, rawRules],
  );
  const canAdd = !isLoading && targetLanguages.length > 0;

  if (isLoading && languages === undefined) {
    return <Skeleton height={180} radius="sm" />;
  }

  if (languagesError && languages === undefined) {
    return (
      <Alert color="red" variant="light" title={t("Languages unavailable")}>
        {t(
          "Language mappings could not be loaded. Existing settings have not been changed.",
        )}
      </Alert>
    );
  }

  return (
    <Stack gap="md">
      {availablePresets.length > 0 ? (
        <Stack gap="xs">
          <div>
            <Text fw={600}>{t("Common language aliases")}</Text>
            <Text size="sm" c="dimmed">
              {t(
                "Start from a reviewed preset, then confirm its impact before adding it.",
              )}
            </Text>
          </div>
          <Group gap="xs">
            {availablePresets.map((preset) => (
              <Button
                key={`${preset.source}-${preset.target}`}
                variant="light"
                disabled={
                  !preset.enabled || preset.applied || preset.needsReview
                }
                onClick={() =>
                  openEditor({
                    purpose: "language-alias",
                    initialRule: {
                      source: {
                        code: preset.sourceLanguage.code3,
                        variant: "standard",
                      },
                      target: {
                        code: preset.targetLanguage.code3,
                        variant: "standard",
                      },
                    },
                  })
                }
              >
                {t(preset.label)}
                {preset.applied
                  ? ` · ${t("Applied")}`
                  : preset.needsReview
                    ? ` · ${t("Needs review")}`
                    : !preset.enabled
                      ? ` · ${t("Enable target first")}`
                      : ""}
              </Button>
            ))}
          </Group>
        </Stack>
      ) : null}

      {rawRules.length === 0 ? (
        <Card withBorder padding="lg">
          <Stack gap="md">
            <div>
              <Title order={5}>{t("Accept another language label")}</Title>
              <Text size="sm" c="dimmed" mt={4}>
                {t(
                  "Use a mapping when a provider or embedded track reports an acceptable subtitle differently from your language profile.",
                )}
              </Text>
            </div>

            <Text size="sm" c="dimmed">
              <Trans
                i18nKey="Provider offers <1>Spanish (Latino)</1> → Profile accepts as <2>Spanish</2>"
                components={{ 1: <Kbd />, 2: <Kbd /> }}
              />
            </Text>

            <Stepper active={-1} allowNextStepsSelect={false} size="sm">
              <Stepper.Step label={t("Choose the target language")} />
              <Stepper.Step label={t("Choose the provider language")} />
              <Stepper.Step label={t("Review and confirm")} />
            </Stepper>

            <Button
              leftSection={<FontAwesomeIcon icon={faPlus} />}
              disabled={!canAdd}
              onClick={() => openEditor()}
            >
              {canAdd
                ? t("Create Mapping")
                : t("Enable a subtitle language first")}
            </Button>
            {!canAdd && !isLoading ? (
              <Text size="xs" c="dimmed" ta="center">
                {t(
                  "Enable a target in Languages Filter above before creating a mapping.",
                )}
              </Text>
            ) : null}
          </Stack>
        </Card>
      ) : (
        <>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            {entries.map((entry) => {
              if (entry.kind === "language-alias") {
                const label = t("{{source}} to {{target}}", {
                  source: entry.sourceLanguage.name,
                  target: entry.targetLanguage.name,
                });
                const refs = entry.members.map(({ index, raw }) => ({
                  index,
                  raw,
                }));
                const standardRule = entry.members.find(
                  (member) => member.variant === "standard",
                )?.rule;
                const initialRule = standardRule
                  ? normalizeLanguageMappingRule(standardRule, knownLanguages)
                  : undefined;
                return (
                  <Card key={`alias-${entry.index}`} withBorder padding="md">
                    <Stack gap="sm">
                      <Group
                        justify="space-between"
                        align="flex-start"
                        wrap="wrap"
                      >
                        <Group gap="sm">
                          <Text fw={600}>{entry.sourceLanguage.name}</Text>
                          <FontAwesomeIcon icon={faArrowRight} aria-hidden />
                          <Text fw={600}>{entry.targetLanguage.name}</Text>
                        </Group>
                        <Group gap="xs">
                          <Action
                            label={t("Edit alias {{label}}", { label })}
                            icon={faPen}
                            c="secondary"
                            onClick={() =>
                              openEditor({
                                refs,
                                purpose: "language-alias",
                                initialRule,
                              })
                            }
                          />
                          <Action
                            label={t("Remove alias {{label}}", { label })}
                            icon={faTrash}
                            c="danger"
                            onClick={() => remove(refs, label)}
                          />
                        </Group>
                      </Group>
                      <Text size="xs" c="dimmed">
                        {t(
                          "Preserves Standard, HI, and Forced subtitle types.",
                        )}
                      </Text>
                      <Text size="sm">
                        <Trans
                          i18nKey="When <1>{{target}}</1> is requested, Bazarr can accept <2>{{source}}</2> while preserving the subtitle type."
                          values={{
                            target: entry.targetLanguage.name,
                            source: entry.sourceLanguage.name,
                          }}
                          components={{ 1: <strong />, 2: <strong /> }}
                        />
                      </Text>
                      <Button
                        fullWidth
                        leftSection={
                          <FontAwesomeIcon icon={faArrowRightArrowLeft} />
                        }
                        onClick={() => flip(refs)}
                      >
                        {t("Swap Direction")}
                      </Button>
                    </Stack>
                  </Card>
                );
              }

              if (entry.kind === "unresolved") {
                return (
                  <Card
                    key={`${entry.index}-${entry.raw}`}
                    withBorder
                    padding="md"
                  >
                    <Stack gap="sm">
                      <Group justify="space-between" align="flex-start">
                        <div>
                          <Badge color="warning" variant="light">
                            {t("Needs attention")}
                          </Badge>
                          <Text fw={600} mt="xs">
                            {t("Unresolved mapping")}
                          </Text>
                        </div>
                        <Group gap="xs">
                          <Action
                            label={t("Repair mapping {{label}}", {
                              label: entry.raw,
                            })}
                            icon={faWrench}
                            c="secondary"
                            onClick={() =>
                              openEditor({
                                refs: [{ index: entry.index, raw: entry.raw }],
                                purpose: "advanced-exact",
                              })
                            }
                          />
                          <Action
                            label={t("Remove mapping {{label}}", {
                              label: entry.raw,
                            })}
                            icon={faTrash}
                            c="danger"
                            onClick={() =>
                              remove(
                                [{ index: entry.index, raw: entry.raw }],
                                entry.raw,
                              )
                            }
                          />
                        </Group>
                      </Group>
                      <Code block>{entry.raw}</Code>
                      <Text size="sm" c="dimmed">
                        {unresolvedReason(entry)}{" "}
                        {t(
                          "It will be preserved unchanged until you repair or remove it.",
                        )}
                      </Text>
                    </Stack>
                  </Card>
                );
              }

              const normalizedRule: LanguageMappingRule = {
                source: {
                  ...entry.rule.source,
                  code: entry.sourceLanguage.code3,
                },
                target: {
                  ...entry.rule.target,
                  code: entry.targetLanguage.code3,
                },
              };
              const otherRules = getParsedLanguageMappings(
                rawRules.filter((_, index) => index !== entry.index),
              ).map((rule) =>
                normalizeLanguageMappingRule(rule, knownLanguages),
              );
              const legacyWarning = validateLanguageMapping(
                normalizedRule,
                otherRules,
              );
              const targetEnabled = enabledCode2.has(
                entry.targetLanguage.code2,
              );
              const label = t("{{source}} to {{target}}", {
                source: entry.sourceLanguage.name,
                target: entry.targetLanguage.name,
              });

              return (
                <Card
                  key={`${entry.index}-${entry.raw}`}
                  withBorder
                  padding="md"
                >
                  <Stack gap="sm">
                    <Group
                      justify="space-between"
                      align="flex-start"
                      wrap="wrap"
                    >
                      <Group gap="sm" wrap="wrap">
                        <Stack gap={2}>
                          <Text size="xs" c="dimmed">
                            {t("Provider or track")}
                          </Text>
                          <Text fw={600}>{entry.sourceLanguage.name}</Text>
                          <Text size="xs" c="dimmed">
                            {languageMappingVariantLabel(
                              entry.rule.source.variant,
                            )}
                          </Text>
                        </Stack>
                        <FontAwesomeIcon icon={faArrowRight} aria-hidden />
                        <Stack gap={2}>
                          <Text size="xs" c="dimmed">
                            {t("Canonical target")}
                          </Text>
                          <Text fw={600}>{entry.targetLanguage.name}</Text>
                          <Text size="xs" c="dimmed">
                            {languageMappingVariantLabel(
                              entry.rule.target.variant,
                            )}
                          </Text>
                        </Stack>
                      </Group>
                      <Group gap="xs" wrap="nowrap">
                        <Action
                          label={t("Edit mapping {{label}}", { label })}
                          icon={faPen}
                          c="secondary"
                          onClick={() =>
                            openEditor({
                              refs: [{ index: entry.index, raw: entry.raw }],
                              purpose:
                                normalizedRule.source.code ===
                                  normalizedRule.target.code &&
                                normalizedRule.target.variant === "standard" &&
                                normalizedRule.source.variant !== "standard"
                                  ? "subtitle-type-fallback"
                                  : "advanced-exact",
                              initialRule: normalizedRule,
                            })
                          }
                        />
                        <Action
                          label={t("Remove mapping {{label}}", { label })}
                          icon={faTrash}
                          c="danger"
                          onClick={() =>
                            remove(
                              [{ index: entry.index, raw: entry.raw }],
                              label,
                            )
                          }
                        />
                      </Group>
                    </Group>

                    <Text size="sm">
                      <Trans
                        i18nKey="When <1>{{target}}</1> is requested, Bazarr can accept <2>{{source}}</2> and treat it as the target."
                        values={{
                          target: entry.targetLanguage.name,
                          source: entry.sourceLanguage.name,
                        }}
                        components={{ 1: <strong />, 2: <strong /> }}
                      />
                    </Text>

                    {!targetEnabled || legacyWarning ? (
                      <Alert color="warning" variant="light">
                        {!targetEnabled
                          ? t(
                              "The canonical target is no longer enabled. Edit this mapping to choose an enabled target.",
                            )
                          : legacyWarning?.message}
                      </Alert>
                    ) : null}
                    <Button
                      fullWidth
                      leftSection={
                        <FontAwesomeIcon icon={faArrowRightArrowLeft} />
                      }
                      onClick={() =>
                        flip([{ index: entry.index, raw: entry.raw }])
                      }
                    >
                      {t("Swap Direction")}
                    </Button>
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>

          <Button
            fullWidth
            leftSection={<FontAwesomeIcon icon={faPlus} />}
            disabled={!canAdd}
            onClick={() => openEditor()}
          >
            {canAdd
              ? t("Add language mapping")
              : t("Enable a subtitle language first")}
          </Button>
        </>
      )}

      <Accordion
        variant="unstyled"
        chevronSize={16}
        chevron={<FontAwesomeIcon icon={faChevronDown} />}
      >
        <Accordion.Item value="mapping-help" className={styles.helpItem}>
          <Accordion.Control
            fw={600}
            icon={<FontAwesomeIcon icon={faInfoCircle} />}
            className={styles.helpControl}
          >
            {t("How language mappings work")}
          </Accordion.Control>
          <Accordion.Panel pl={0} className={styles.helpPanel}>
            <List size="sm" spacing="md">
              <List.Item>
                <Text fw={600}>{t("Are mappings bidirectional?")}</Text>
                <Text c="dimmed">
                  {t(
                    "No. Source → target does not also make the target behave as the source.",
                  )}
                </Text>
              </List.Item>
              <List.Item>
                <Text fw={600}>{t("Does this translate subtitles?")}</Text>
                <Text c="dimmed">
                  {t(
                    "No. It only changes how Bazarr searches for and classifies the language.",
                  )}
                </Text>
              </List.Item>
              <List.Item>
                <Text fw={600}>
                  {t("Does it affect subtitles I already have?")}
                </Text>
                <Text c="dimmed">
                  {t(
                    "Yes. Source subtitles may satisfy target profile requirements and cutoffs, including embedded tracks.",
                  )}
                </Text>
              </List.Item>
              <List.Item>
                <Text fw={600}>
                  {t("Can I limit a mapping to one provider?")}
                </Text>
                <Text c="dimmed">
                  {t(
                    "No. Mappings apply globally. Do not create one if both languages need to remain distinct.",
                  )}
                </Text>
              </List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Stack>
  );
};

export default LanguageMappings;
