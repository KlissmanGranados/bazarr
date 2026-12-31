import { FunctionComponent, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Button, Card, Group, Stack, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { faLayerGroup, faPlus } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { summarizeProfile } from "@/utilities/languageProfileSummary";
import { createLanguageNameResolver } from "@/utilities/languages";
import styles from "./ProfilesList.module.scss";

export interface ProfilesListProps {
  profiles: readonly Language.Profile[];
  languages: readonly Language.Info[];
  canCreate: boolean;
  isSaveRequired: boolean;
  onCreate: () => void;
  onEdit: (profile: Language.Profile) => void;
  onRemove: (index: number) => void;
}

const ProfilesList: FunctionComponent<ProfilesListProps> = ({
  canCreate,
  isSaveRequired,
  languages,
  onCreate,
  onEdit,
  onRemove,
  profiles,
}) => {
  const { t } = useTranslation();
  const resolveLanguageName = useMemo(
    () => createLanguageNameResolver(languages),
    [languages],
  );

  // Not memoized: the summary texts follow the interface language.
  const summaries = profiles.map((profile) =>
    summarizeProfile(profile, resolveLanguageName),
  );

  const requestDelete = useCallback(
    (profile: Language.Profile, index: number) => {
      modals.openConfirmModal({
        title: t("Delete profile?"),
        children: (
          <Text size="sm">
            {profile.name
              ? t(
                  "Delete “{{name}}”? It is removed only when you click Save.",
                  { name: profile.name },
                )
              : t(
                  "Delete “this profile”? It is removed only when you click Save.",
                )}
          </Text>
        ),
        labels: { confirm: t("Delete"), cancel: t("Cancel") },
        confirmProps: { color: "red" },
        onConfirm: () => onRemove(index),
      });
    },
    [onRemove, t],
  );

  if (profiles.length === 0) {
    return (
      <Card withBorder padding="lg" className={styles.emptyState}>
        <Stack align="center" gap="xs">
          <FontAwesomeIcon icon={faLayerGroup} size="2x" />
          <Text fw={600}>{t("No language profiles yet")}</Text>
          <Text size="sm" c="dimmed" ta="center">
            {t(
              "Create a profile to describe the subtitles you want for your media.",
            )}
          </Text>
          <Button
            id="profile-create-action"
            disabled={!canCreate}
            onClick={onCreate}
            leftSection={<FontAwesomeIcon icon={faPlus} />}
          >
            {t("Create profile")}
          </Button>
        </Stack>
      </Card>
    );
  }

  return (
    <Stack gap="md">
      {isSaveRequired && (
        <Alert variant="light" role="status">
          {t("You have unsaved profile changes. Click Save to apply them.")}
        </Alert>
      )}

      <Group justify="space-between" align="center" wrap="wrap">
        <Text size="sm" c="dimmed">
          {t("{{count}} profiles configured", { count: profiles.length })}
        </Text>
        <Button
          id="profile-create-action"
          disabled={!canCreate}
          onClick={onCreate}
          leftSection={<FontAwesomeIcon icon={faPlus} />}
        >
          {t("Create profile")}
        </Button>
      </Group>

      <Stack gap="sm">
        {profiles.map((profile, index) => {
          const summary = summaries[index];

          return (
            <Card
              key={profile.profileId}
              withBorder
              padding="md"
              className={styles.entry}
            >
              <Stack gap="xs">
                <Group
                  justify="space-between"
                  align="flex-start"
                  wrap="wrap"
                  gap="xs"
                >
                  <Group gap="xs" align="center" wrap="wrap">
                    <Text fw={600}>
                      {profile.name || t("Untitled profile")}
                    </Text>
                    {profile.profileType === "enhanced" && (
                      <Badge size="xs" variant="light" color="brand">
                        {t("Enhanced")}
                      </Badge>
                    )}
                    {profile.tag && (
                      <Badge size="xs" variant="light" color="secondary">
                        {profile.tag}
                      </Badge>
                    )}
                    <Badge size="xs" variant="default">
                      {t("{{count}} requirements", {
                        count: summary.requirements.length,
                      })}
                    </Badge>
                  </Group>
                  <Group gap="xs">
                    <Button
                      id={`profile-edit-${profile.profileId}`}
                      size="xs"
                      variant="default"
                      onClick={() => onEdit(profile)}
                    >
                      {t("Edit")}
                    </Button>
                    <Button
                      size="xs"
                      variant="subtle"
                      color="danger"
                      onClick={() => requestDelete(profile, index)}
                    >
                      {t("Delete")}
                    </Button>
                  </Group>
                </Group>

                <Stack gap={4}>
                  {summary.requirements.map((requirement, requirementIndex) => (
                    <Text key={requirementIndex} size="sm">
                      {requirement.text}
                    </Text>
                  ))}
                  <Text size="sm" c="dimmed">
                    {summary.completion}
                  </Text>
                </Stack>

                {summary.restrictions.length > 0 && (
                  <div className={styles.restrictions}>
                    {summary.restrictions.map((restriction) => (
                      <Badge
                        key={restriction}
                        size="xs"
                        variant="light"
                        color="secondary"
                      >
                        {restriction}
                      </Badge>
                    ))}
                  </div>
                )}
              </Stack>
            </Card>
          );
        })}
      </Stack>
    </Stack>
  );
};

export default ProfilesList;
