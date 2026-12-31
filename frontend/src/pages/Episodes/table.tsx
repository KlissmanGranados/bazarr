import React, { forwardRef, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Group, Text, Tooltip } from "@mantine/core";
import { faBookmark as farBookmark } from "@fortawesome/free-regular-svg-icons";
import {
  faBookmark,
  faHistory,
  faMusic,
  faSearch,
  faUser,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  useDownloadEpisodeSubtitles,
  useEpisodeAudioLanguage,
  useEpisodeSearch,
  useEpisodesProvider,
  useFlowStatus,
} from "@/apis/hooks";
import { Action, GroupTable } from "@/components";
import { FlowStatusCell } from "@/components/bazarr/FlowStatusCell";
import { FlowStatusContext } from "@/components/bazarr/flowStatusContext";
import { useOpenedBadge } from "@/components/bazarr/useOpenedBadge";
import { AudioLanguageModal } from "@/components/forms/AudioLanguageForm";
import { EpisodeHistoryModal } from "@/components/modals";
import { EpisodeSearchModal } from "@/components/modals/ManualSearchModal";
import {
  AppColumnDef as ColumnDef,
  AppTable as TableInstance,
} from "@/components/tables/features";
import TextPopover from "@/components/TextPopover";
import { useModals } from "@/modules/modals";
import { BuildKey } from "@/utilities";
import { AudioCell, Subtitle } from "./components";

interface Props {
  episodes: Item.Episode[] | null;
  seriesAudioOverride?: string | null;
  disabled?: boolean;
  onAllRowsExpandedChanged: (isAllRowsExpanded: boolean) => void;
}

const Table = forwardRef<TableInstance<Item.Episode> | null, Props>(
  (
    { episodes, seriesAudioOverride, disabled, onAllRowsExpandedChanged },
    ref,
  ) => {
    const tableRef =
      ref as React.MutableRefObject<TableInstance<Item.Episode> | null>;

    const { mutateAsync } = useDownloadEpisodeSubtitles();
    const audioMutation = useEpisodeAudioLanguage();
    const { mutateAsync: searchEpisode, isPending: isSearching } =
      useEpisodeSearch();
    const badgeProps = useOpenedBadge();
    const episodeIds = useMemo(
      () => episodes?.map((episode) => episode.sonarrEpisodeId) ?? [],
      [episodes],
    );
    const { byId: flowStatusById, dataUpdatedAt: flowStatusAt } = useFlowStatus(
      "episode",
      episodeIds,
    );

    const modals = useModals();
    const { t } = useTranslation();

    const download = useCallback(
      (item: Item.Episode, result: SearchResultType) => {
        const {
          language,
          hearingImpaired: hi,
          forced,
          provider,
          subtitle,
          originalFormat,
        } = result;
        const { sonarrSeriesId: seriesId, sonarrEpisodeId: episodeId } = item;

        return mutateAsync({
          seriesId,
          episodeId,
          form: {
            language,
            hi,
            forced,
            provider,
            subtitle,
            originalFormat,
          },
        });
      },
      [mutateAsync],
    );

    const SubtitlesCell = React.memo(
      ({ episode }: { episode: Item.Episode }) => {
        const seriesId = episode.sonarrSeriesId;

        const elements = useMemo(() => {
          const episodeId = episode.sonarrEpisodeId;

          const missing = episode.missingSubtitles.map((val, idx) => (
            <Subtitle
              missing
              key={BuildKey(idx, val.code2, "missing")}
              seriesId={seriesId}
              episodeId={episodeId}
              mediaTitle={episode.title}
              subtitle={val}
            ></Subtitle>
          ));

          const subtitles = episode.subtitles.map((val, idx) => (
            <Subtitle
              key={BuildKey(idx, val.code2, "valid")}
              seriesId={seriesId}
              episodeId={episodeId}
              mediaTitle={episode.title}
              subtitle={val}
            ></Subtitle>
          ));

          return [...missing, ...subtitles];
        }, [episode, seriesId]);

        return <Group gap="xs">{elements}</Group>;
      },
    );

    const columns = useMemo<ColumnDef<Item.Episode>[]>(
      () => [
        {
          id: "monitored",
          cell: ({
            row: {
              original: { monitored },
            },
          }) => {
            return (
              <Tooltip
                label={
                  monitored
                    ? t("Monitored in Sonarr")
                    : t("Unmonitored in Sonarr")
                }
              >
                <FontAwesomeIcon icon={monitored ? faBookmark : farBookmark} />
              </Tooltip>
            );
          },
        },
        {
          header: "",
          accessorKey: "season",
          cell: ({
            row: {
              original: { season },
            },
          }) => {
            return <Text span>{t("Season {{season}}", { season })}</Text>;
          },
        },
        {
          header: t("Episode"),
          accessorKey: "episode",
        },
        {
          header: t("Title"),
          accessorKey: "title",
          cell: ({
            row: {
              original: { sceneName, title },
            },
          }) => {
            return (
              <TextPopover text={sceneName}>
                <Text className="table-primary">{title}</Text>
              </TextPopover>
            );
          },
        },
        {
          header: t("Audio"),
          accessorKey: "audioLanguage",
          cell: ({
            row: {
              original: { audioLanguage, audioLanguageOverride },
            },
          }) => (
            <AudioCell
              audios={audioLanguage}
              episodeOverride={audioLanguageOverride}
              seriesOverride={seriesAudioOverride}
            ></AudioCell>
          ),
        },
        {
          header: t("Subtitles"),
          accessorKey: "missingSubtitles",
          cell: ({ row: { original } }) => {
            return <SubtitlesCell episode={original} />;
          },
        },
        {
          header: t("Flow status"),
          id: "flowStatus",
          cell: ({ row: { original } }) => (
            <FlowStatusCell
              id={original.sonarrEpisodeId}
              {...badgeProps(original.sonarrEpisodeId)}
            />
          ),
        },
        {
          header: t("Actions"),
          cell: ({ row }) => {
            return (
              <Group gap="xs" wrap="nowrap">
                {row.original.missingSubtitles.length > 0 && (
                  <Action
                    label={t("Search")}
                    disabled={disabled || isSearching}
                    icon={faSearch}
                    onClick={() => searchEpisode(row.original.sonarrEpisodeId)}
                  ></Action>
                )}
                <Action
                  label={t("Manual Search")}
                  disabled={disabled}
                  icon={faUser}
                  onClick={() => {
                    modals.openContextModal(EpisodeSearchModal, {
                      item: row.original,
                      download,
                      query: useEpisodesProvider,
                    });
                  }}
                ></Action>
                <Action
                  label={t("Audio Language")}
                  disabled={disabled}
                  onClick={() => {
                    modals.openContextModal(
                      AudioLanguageModal,
                      {
                        mutation: audioMutation,
                        episode: row.original,
                      },
                      {
                        title: t("Audio Language - {{title}}", {
                          title: row.original.title,
                        }),
                      },
                    );
                  }}
                  icon={faMusic}
                ></Action>
                <Action
                  label={t("History")}
                  disabled={disabled}
                  onClick={() => {
                    modals.openContextModal(
                      EpisodeHistoryModal,
                      {
                        episode: row.original,
                      },
                      {
                        title: t("History - {{title}}", {
                          title: row.original.title,
                        }),
                      },
                    );
                  }}
                  icon={faHistory}
                ></Action>
              </Group>
            );
          },
        },
      ],
      [
        audioMutation,
        badgeProps,
        isSearching,
        searchEpisode,
        seriesAudioOverride,
        disabled,
        download,
        modals,
        SubtitlesCell,
        t,
      ],
    );

    const maxSeason = useMemo(
      () =>
        episodes?.reduce<number>(
          (prev, curr) => Math.max(prev, curr.season),
          0,
        ) ?? 0,
      [episodes],
    );

    useEffect(() => {
      tableRef?.current?.setExpanded(() => ({ [`season:${maxSeason}`]: true }));
    }, [tableRef, maxSeason]);

    // Through a context, so a status refresh does not rebuild the columns.
    const statuses = useMemo(
      () => ({
        status: (id?: number) =>
          id === undefined ? undefined : flowStatusById.get(id),
        now: flowStatusAt || undefined,
      }),
      [flowStatusById, flowStatusAt],
    );

    return (
      <FlowStatusContext.Provider value={statuses}>
        <GroupTable
          columns={columns}
          data={episodes ?? []}
          instanceRef={tableRef}
          onAllRowsExpandedChanged={onAllRowsExpandedChanged}
          initialState={{
            sorting: [
              { id: "season", desc: true },
              { id: "episode", desc: true },
            ],
            grouping: ["season"],
          }}
          tableStyles={{ emptyText: t("No Episode Found For This Series") }}
        ></GroupTable>
      </FlowStatusContext.Provider>
    );
  },
);

export default Table;
