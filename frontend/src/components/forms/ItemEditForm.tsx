import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button, Divider, Group, LoadingOverlay, Stack } from "@mantine/core";
import { useForm } from "@mantine/form";
import { showNotification } from "@mantine/notifications";
import { UseMutationResult } from "@tanstack/react-query";
import { useLanguageProfiles } from "@/apis/hooks";
import { MultiSelector, Selector } from "@/components/inputs";
import { msg } from "@/i18n";
import { useModals, withModal } from "@/modules/modals";
import { notification } from "@/modules/task";
import { GetItemId, useSelectorOptions } from "@/utilities";
import { isSeries } from "@/utilities/validate";
import AudioLanguageField from "./AudioLanguageField";

interface Props {
  mutation: UseMutationResult<void, unknown, FormType.ModifyItem, unknown>;
  item: Item.Base | null;
  onComplete?: () => void;
  onCancel?: () => void;
}

const ItemEditForm: FunctionComponent<Props> = ({
  mutation,
  item,
  onComplete,
  onCancel,
}) => {
  const { data, isFetching } = useLanguageProfiles();
  const { isPending, mutate } = mutation;
  const modals = useModals();
  const { t } = useTranslation();

  const profileOptions = useSelectorOptions(
    data ?? [],
    (v) => v.name ?? t("Unknown"),
    (v) => v.profileId.toString() ?? "-1",
  );

  const profile = useMemo(
    () => data?.find((v) => v.profileId === item?.profileId) ?? null,
    [data, item?.profileId],
  );

  const form = useForm({
    initialValues: {
      profile: profile ?? null,
      audioLanguage:
        (item as Item.Series | null)?.audioLanguageOverride ?? null,
    },
  });

  // Item code2 may be undefined or null if the audio language is Unknown
  const options = useSelectorOptions(
    item?.audioLanguage ?? [],
    (v) => v.name,
    (v) => v.code2 ?? "",
  );

  const showAudioOverride = item !== null && isSeries(item);

  const isOverlayVisible = isPending || isFetching || item === null;

  return (
    <form
      onSubmit={form.onSubmit(({ profile, audioLanguage }) => {
        if (item) {
          const itemId = GetItemId(item);
          if (itemId) {
            mutate(
              {
                id: [itemId],
                profileId: [profile?.profileId ?? null],
                ...(showAudioOverride && {
                  audioLanguageOverride: [audioLanguage ?? ""],
                }),
              },
              {
                onSuccess: () => {
                  showNotification(
                    notification.info(
                      t("Profile Saved"),
                      t("Languages profile updated successfully"),
                    ),
                  );
                  onComplete?.();
                  modals.closeSelf();
                },
                onError: () => {
                  showNotification(
                    notification.error(
                      t("Save Failed"),
                      t("Could not update languages profile"),
                    ),
                  );
                },
              },
            );
            return;
          }
        }

        form.setErrors({ profile: t("Invalid profile") });
      })}
    >
      <LoadingOverlay visible={isOverlayVisible}></LoadingOverlay>
      <Stack>
        <MultiSelector
          label={t("Audio Languages")}
          disabled
          {...options}
          value={item?.audioLanguage ?? []}
        ></MultiSelector>
        <Selector
          {...profileOptions}
          {...form.getInputProps("profile")}
          clearable
          label={t("Languages Profile")}
        ></Selector>
        {showAudioOverride && (
          <AudioLanguageField
            {...form.getInputProps("audioLanguage")}
            sonarrAudio={item?.audioLanguage ?? []}
          ></AudioLanguageField>
        )}
        <Divider></Divider>
        <Group justify="right">
          <Button
            disabled={isOverlayVisible}
            onClick={() => {
              onCancel?.();
              modals.closeSelf();
            }}
            color="secondary"
            variant="subtle"
          >
            {t("Cancel")}
          </Button>
          <Button disabled={isOverlayVisible} type="submit">
            {t("Save")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
};

export const ItemEditModal = withModal(ItemEditForm, "item-editor", {
  title: msg("Editor"),
  size: "md",
});

export default ItemEditForm;
