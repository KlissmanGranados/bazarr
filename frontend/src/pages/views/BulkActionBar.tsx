import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Box, Button, Group, Text, useCombobox } from "@mantine/core";
import { faCheck } from "@fortawesome/free-solid-svg-icons";
import { UseMutationResult } from "@tanstack/react-query";
import { chunk } from "lodash";
import { useIsAnyMutationRunning, useLanguageProfiles } from "@/apis/hooks";
import { GroupedSelector, GroupedSelectorOptions, Toolbox } from "@/components";
import { useSelectorOptions } from "@/utilities";
import { BulkSelection } from "@/utilities/bulkSelection";

// Module-scoped so useSelectorOptions stays referentially stable across
// renders (this component re-renders on every selection change).
const profileName = (v: Language.Profile) => v.name;

interface ControlsProps {
  selection: BulkSelection;
  totalCount: number;
  loadedIds: number[];
  // "this page" (table) or "loaded" (poster, infinite scroll)
  loadedLabel: string;
  onSelectAllMatching: () => void;
  isSelectingAllMatching: boolean;
}

export const BulkActionBarControls = (props: ControlsProps) => {
  const {
    selection,
    totalCount,
    loadedIds,
    loadedLabel,
    onSelectAllMatching,
    isSelectingAllMatching,
  } = props;
  const { t } = useTranslation();

  const { selectedIds, dirties } = selection;

  const { data: profiles } = useLanguageProfiles();
  const profileOptions = useSelectorOptions(profiles ?? [], profileName);

  const profileOptionsWithAction = useMemo<GroupedSelectorOptions<string>[]>(
    () => [
      {
        group: t("Actions"),
        items: [{ label: t("Clear"), value: "", profileId: null }],
      },
      {
        group: t("Profiles"),
        items: profileOptions.options.map((a) => ({
          value: a.value.profileId.toString(),
          label: a.label,
          profileId: a.value.profileId,
        })),
      },
    ],
    [profileOptions.options, t],
  );

  const combobox = useCombobox();

  return (
    <Group gap="sm" wrap="wrap" align="center" data-onboarding="media-bulk">
      {dirties.size > 0 && <span data-onboarding="profile-staged" hidden />}
      {selectedIds.size > 0 && <span data-onboarding="media-selected" hidden />}
      <Text size="sm">
        {t("{{count}} selected", { count: selectedIds.size })}
        {dirties.size > 0 &&
          ` · ${t("{{count}} pending", { count: dirties.size })}`}
      </Text>
      {loadedIds.length > 0 && (
        <Button
          variant="outline"
          color="gray"
          size="xs"
          onClick={() => selection.setMany(loadedIds, true)}
        >
          {loadedLabel === "loaded"
            ? t("Select all {{count}} loaded", { count: loadedIds.length })
            : t("Select all {{count}} on this page", {
                count: loadedIds.length,
              })}
        </Button>
      )}
      {selectedIds.size < totalCount &&
        (isSelectingAllMatching ? (
          <Text size="sm" c="dimmed">
            {t("Selecting all matching filters…")}
          </Text>
        ) : (
          <Button
            variant="outline"
            color="gray"
            size="xs"
            onClick={onSelectAllMatching}
          >
            {t("Select all {{count}} matching filters", { count: totalCount })}
          </Button>
        ))}

      <Box data-onboarding="media-profile">
        <GroupedSelector
          onClick={() => combobox.openDropdown()}
          onDropdownClose={() => combobox.resetSelectedOption()}
          placeholder={t("Change Profile")}
          withCheckIcon={false}
          options={profileOptionsWithAction}
          disabled={selectedIds.size === 0}
          comboboxProps={{
            store: combobox,
            onOptionSubmit: (value) => {
              selection.stage(value ? +value : null);
            },
          }}
        ></GroupedSelector>
      </Box>
    </Group>
  );
};

interface SaveButtonProps {
  selection: BulkSelection;
  mutation: UseMutationResult<void, unknown, FormType.ModifyItem>;
}

export const BulkActionBarSaveButton = (props: SaveButtonProps) => {
  const { selection, mutation } = props;
  const { t } = useTranslation();
  const { dirties } = selection;

  const hasTask = useIsAnyMutationRunning();
  const { mutateAsync } = mutation;

  // Chunked to avoid oversized payloads for large selections; sequential to
  // avoid unthrottled server load.
  const save = useCallback(async () => {
    const chunkSize = 1000;

    for (const batch of chunk(Array.from(dirties.entries()), chunkSize)) {
      await mutateAsync({
        id: batch.map(([id]) => id),
        profileId: batch.map(([, profileId]) => profileId),
      });
    }
  }, [dirties, mutateAsync]);

  return (
    <Toolbox.MutateButton
      icon={faCheck}
      data-onboarding="media-save"
      disabled={dirties.size === 0 || hasTask}
      promise={save}
      onSuccess={selection.deactivate}
    >
      {t("Save ({{total}})", { total: dirties.size })}
    </Toolbox.MutateButton>
  );
};
