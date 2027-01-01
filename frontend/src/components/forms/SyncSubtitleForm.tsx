import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Checkbox,
  Divider,
  LoadingOverlay,
  Stack,
  Text,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { showNotification } from "@mantine/notifications";
import { faInfoCircle } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { uniqBy } from "lodash";
import {
  useRefTracksByEpisodeId,
  useRefTracksByMovieId,
  useSubtitleAction,
  useSystemSettings,
} from "@/apis/hooks";
import {
  GroupedSelector,
  GroupedSelectorOptions,
  Selector,
} from "@/components/inputs";
import { msg, useTranslatedOptions } from "@/i18n";
import { useModals, withModal } from "@/modules/modals";
import { notification } from "@/modules/task";
import {
  qualityMaxFramerateDeviationOptions,
  qualityMaxOffsetSecondsOptions,
  qualityMinScoreOptions,
  syncMaxOffsetSecondsOptions,
} from "@/pages/Settings/SubtitleProcessing/options";
import { fromPython, toPython } from "@/utilities";

const useReferencedSubtitles = (
  mediaType: "episode" | "movie",
  id: number,
  subtitlesPath: string,
) => {
  const { t } = useTranslation();
  // We cannot call hooks conditionally, we rely on useQuery "enabled" option to do only the required API call
  const episodeData = useRefTracksByEpisodeId(
    subtitlesPath,
    id,
    mediaType === "episode",
  );
  const movieData = useRefTracksByMovieId(
    subtitlesPath,
    id,
    mediaType === "movie",
  );

  const mediaData = mediaType === "episode" ? episodeData : movieData;

  const subtitles: GroupedSelectorOptions<string>[] = [];

  if (!mediaData.data) {
    return [];
  } else {
    if (mediaData.data.audioTracks.length > 0) {
      const embeddedAudioGroup: GroupedSelectorOptions<string> = {
        group: t("Embedded audio tracks"),
        items: [],
      };

      subtitles.push(embeddedAudioGroup);

      mediaData.data.audioTracks.forEach((item) => {
        embeddedAudioGroup.items.push({
          value: item.stream,
          label: `${item.name || item.language} (${item.stream})`,
        });
      });
    }

    if (mediaData.data.embeddedSubtitlesTracks.length > 0) {
      const embeddedSubtitlesTrackGroup: GroupedSelectorOptions<string> = {
        group: t("Embedded subtitles tracks"),
        items: [],
      };

      subtitles.push(embeddedSubtitlesTrackGroup);

      mediaData.data.embeddedSubtitlesTracks.forEach((item) => {
        embeddedSubtitlesTrackGroup.items.push({
          value: item.stream,
          label: `${item.name || item.language} (${item.stream})`,
        });
      });
    }

    if (mediaData.data.externalSubtitlesTracks.length > 0) {
      const externalSubtitlesFilesGroup: GroupedSelectorOptions<string> = {
        group: t("External Subtitles files"),
        items: [],
      };

      subtitles.push(externalSubtitlesFilesGroup);

      // The index can hold one file twice (same path, different language or HI
      // flag), and Select throws when two options share a value.
      uniqBy(mediaData.data.externalSubtitlesTracks, "path").forEach((item) => {
        if (item) {
          externalSubtitlesFilesGroup.items.push({
            value: item.path,
            label: item.name,
          });
        }
      });
    }

    return subtitles;
  }
};

interface Props {
  selections: FormType.ModifySubtitle[];
  onSubmit?: VoidFunction;
}

interface FormValues {
  reference?: string;
  maxOffsetSeconds?: string;
  noFixFramerate: boolean;
  gss: boolean;
  hi?: boolean;
  forced?: boolean;
  qualityMinScore?: string;
  qualityMaxOffsetSeconds?: string;
  qualityMaxFramerateDev?: string;
  readVideoAgain: boolean;
}

const SyncSubtitleForm: FunctionComponent<Props> = ({
  selections,
  onSubmit,
}) => {
  if (selections.length === 0) {
    throw new Error("You need to select at least 1 media to sync");
  }

  const { mutateAsync, isPending } = useSubtitleAction();
  const modals = useModals();
  const { t } = useTranslation();
  const maxOffsetOptions = useTranslatedOptions(syncMaxOffsetSecondsOptions);
  const framerateOptions = useTranslatedOptions(
    qualityMaxFramerateDeviationOptions,
  );
  const minScoreOptions = useTranslatedOptions(qualityMinScoreOptions);
  const qualityOffsetOptions = useTranslatedOptions(
    qualityMaxOffsetSecondsOptions,
  );
  const settings = useSystemSettings();
  const isLapse = settings.data?.subsync.engine === "lapse";

  const subtitle = selections[0];

  const mediaType = subtitle.type;
  const id = subtitle.id;
  const subtitlesPath = subtitle.path;

  const subtitles = useReferencedSubtitles(mediaType, id, subtitlesPath!);

  const form = useForm<FormValues>({
    initialValues: {
      noFixFramerate: false,
      gss: false,
      readVideoAgain: false,
      hi: fromPython(subtitle.hi),
      forced: fromPython(subtitle.forced),
    },
  });

  return (
    <form
      onSubmit={form.onSubmit(async (parameters) => {
        try {
          await Promise.all(
            selections.map((s) => {
              const form: FormType.ModifySubtitle = {
                ...s,
                reference: parameters.reference,
                maxOffsetSeconds: parameters.maxOffsetSeconds,
                noFixFramerate: toPython(parameters.noFixFramerate),
                gss: toPython(parameters.gss),
                qualityMinScore: parameters.qualityMinScore,
                qualityMaxOffsetSeconds: parameters.qualityMaxOffsetSeconds,
                qualityMaxFramerateDev: parameters.qualityMaxFramerateDev,
                readVideoAgain: toPython(parameters.readVideoAgain),
              };
              return mutateAsync({ action: "sync", form });
            }),
          );
          showNotification(
            notification.info(
              t("Subtitles synced"),
              t("{{total}} subtitle(s) synced successfully", {
                total: selections.length,
              }),
            ),
          );
          onSubmit?.();
          modals.closeSelf();
        } catch {
          showNotification(
            notification.error(
              t("Sync failed"),
              t("An error occurred while syncing subtitles"),
            ),
          );
        }
      })}
    >
      <Stack pos="relative">
        <LoadingOverlay visible={isPending} />
        <Alert
          title={t("Subtitles")}
          color="secondary"
          icon={<FontAwesomeIcon icon={faInfoCircle}></FontAwesomeIcon>}
        >
          <Text size="sm">
            {t("{{total}} subtitles selected", { total: selections.length })}
          </Text>
        </Alert>
        <GroupedSelector
          clearable
          disabled={subtitles.length === 0 || selections.length !== 1}
          label={t("Reference")}
          placeholder={t("Default: choose automatically within video file")}
          options={subtitles}
          {...form.getInputProps("reference")}
        ></GroupedSelector>
        {!isLapse && (
          <>
            <Selector
              clearable
              label={t("Max Offset Seconds")}
              options={maxOffsetOptions}
              placeholder={t("Use default from settings")}
              {...form.getInputProps("maxOffsetSeconds")}
            ></Selector>
            <Checkbox
              label={t("No Fix Framerate")}
              {...form.getInputProps("noFixFramerate")}
            ></Checkbox>
            {!form.values.noFixFramerate && (
              <>
                <Checkbox
                  label={t("Golden-Section Search")}
                  {...form.getInputProps("gss")}
                ></Checkbox>
                <Selector
                  clearable
                  label={t("Max Framerate Deviation")}
                  options={framerateOptions}
                  placeholder={t("Use default from settings")}
                  {...form.getInputProps("qualityMaxFramerateDev")}
                ></Selector>
              </>
            )}
            <Checkbox
              label={t("Read the video again")}
              description={t(
                "Bazarr remembers when somebody speaks in each video, so it reads it only once. Use this if the result looks wrong; it can take several minutes.",
              )}
              {...form.getInputProps("readVideoAgain")}
            ></Checkbox>
            <Divider></Divider>
            <Text size="sm" fw={500}>
              {t("Quality Checks")}
            </Text>
            <Text size="xs" c="dimmed">
              {t(
                "Alignments failing these checks are rejected and the original subtitles are left untouched. Leave empty to use defaults from settings.",
              )}
            </Text>
            <Selector
              clearable
              label={t("Minimum Quality Score")}
              options={minScoreOptions}
              placeholder={t("Use default from settings")}
              {...form.getInputProps("qualityMinScore")}
            ></Selector>
            <Selector
              clearable
              label={t("Quality Max Offset Seconds")}
              options={qualityOffsetOptions}
              placeholder={t("Use default from settings")}
              {...form.getInputProps("qualityMaxOffsetSeconds")}
            ></Selector>
          </>
        )}
        <Divider></Divider>
        <Button type="submit" loading={isPending}>
          {t("Sync")}
        </Button>
      </Stack>
    </form>
  );
};

export const SyncSubtitleModal = withModal(SyncSubtitleForm, "sync-subtitle", {
  title: msg("Sync Subtitle Options"),
  size: "lg",
});

export default SyncSubtitleForm;
