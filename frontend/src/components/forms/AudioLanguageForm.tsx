import { FunctionComponent } from "react";
import { Button, Divider, Group, Stack } from "@mantine/core";
import { useForm } from "@mantine/form";
import { showNotification } from "@mantine/notifications";
import { UseMutationResult } from "@tanstack/react-query";
import { useModals, withModal } from "@/modules/modals";
import { notification } from "@/modules/task";
import AudioLanguageField from "./AudioLanguageField";

interface Props {
  mutation: UseMutationResult<
    void,
    unknown,
    { episodeId: number; language: string },
    unknown
  >;
  episode: Item.Episode;
  onComplete?: () => void;
}

const AudioLanguageForm: FunctionComponent<Props> = ({
  mutation,
  episode,
  onComplete,
}) => {
  const { mutateAsync, isPending } = mutation;
  const modals = useModals();

  const form = useForm({
    initialValues: {
      language: episode.audioLanguageOverride ?? null,
    },
  });

  return (
    <form
      onSubmit={form.onSubmit(async ({ language }) => {
        try {
          await mutateAsync({
            episodeId: episode.sonarrEpisodeId,
            language: language ?? "",
          });
          showNotification(
            notification.info(
              "Audio Language Saved",
              "The audio language was updated successfully",
            ),
          );
          onComplete?.();
          modals.closeSelf();
        } catch {
          showNotification(
            notification.error(
              "Save Failed",
              "Could not update the audio language",
            ),
          );
        }
      })}
    >
      <Stack>
        <AudioLanguageField
          {...form.getInputProps("language")}
          sonarrAudio={episode.audioLanguage}
        ></AudioLanguageField>
        <Divider></Divider>
        <Group justify="right">
          <Button
            onClick={() => modals.closeSelf()}
            color="secondary"
            variant="subtle"
          >
            Cancel
          </Button>
          <Button disabled={isPending} type="submit">
            Save
          </Button>
        </Group>
      </Stack>
    </form>
  );
};

export const AudioLanguageModal = withModal(
  AudioLanguageForm,
  "episode-audio-language",
  {
    title: "Audio language",
    size: "md",
  },
);

export default AudioLanguageForm;
