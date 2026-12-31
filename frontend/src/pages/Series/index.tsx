import { FunctionComponent, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Container, Group, Progress, Tooltip } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { faBookmark as farBookmark } from "@fortawesome/free-regular-svg-icons";
import {
  faBookmark,
  faPlay,
  faStop,
  faWrench,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  seriesPaginationKey,
  seriesPaginationQuery,
  useSeries,
  useSeriesFlowStatus,
  useSeriesModification,
  useSeriesTags,
} from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { Action } from "@/components";
import { AudioList } from "@/components/bazarr";
import LanguageProfileName from "@/components/bazarr/LanguageProfile";
import SeriesFlowSummary from "@/components/bazarr/SeriesFlowSummary";
import { PosterCardSelection } from "@/components/cards";
import { ItemEditModal } from "@/components/forms/ItemEditForm";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import { msg } from "@/i18n";
import { useModals } from "@/modules/modals";
import ItemView from "@/pages/views/ItemView";
import { seriesViewModeKey } from "@/utilities/viewMode";
import SeriesPosterCard from "./PosterCard";

const seriesFilterConfig = {
  sortFields: [
    { value: "title", label: msg("Name") },
    { value: "episodeFileCount", label: msg("Episodes") },
    { value: "episodeMissingCount", label: msg("Missing") },
    { value: "profileId", label: msg("Profile") },
    { value: "createdAtTimestamp", label: msg("Added") },
  ],
  filters: {
    monitored: true,
    missing: true,
    profile: true,
    audio: true,
    tags: true,
    ended: true,
  },
};

// Adds the flow counts of the visible series, asked in one request.
const useSeriesFlowColumns = (
  series: Item.Series[],
  columns: ColumnDef<Item.Series>[],
) => {
  const ids = useMemo(
    () => series.map((item) => item.sonarrSeriesId),
    [series],
  );
  const { byId } = useSeriesFlowStatus(ids);
  const { t } = useTranslation();

  return useMemo<ColumnDef<Item.Series>[]>(
    () => [
      // Before the row actions, which stay last.
      ...columns.slice(0, -1),
      {
        header: t("Flow status"),
        id: "flowStatus",
        cell: ({ row: { original } }) => (
          <SeriesFlowSummary status={byId.get(original.sonarrSeriesId)} />
        ),
      },
      ...columns.slice(-1),
    ],
    [columns, byId, t],
  );
};

const SeriesView: FunctionComponent = () => {
  const { t, i18n } = useTranslation();
  const mutation = useSeriesModification();

  const modals = useModals();

  const columns = useMemo<ColumnDef<Item.Series>[]>(
    () => [
      {
        id: "status",
        cell: ({ row: { original } }) => (
          <Group gap="xs" wrap="nowrap">
            <Tooltip
              label={original.monitored ? t("Monitored") : t("Unmonitored")}
            >
              <FontAwesomeIcon
                icon={original.monitored ? faBookmark : farBookmark}
              ></FontAwesomeIcon>
            </Tooltip>

            <Tooltip label={original.ended ? t("Ended") : t("Continuing")}>
              <FontAwesomeIcon
                icon={original.ended ? faStop : faPlay}
              ></FontAwesomeIcon>
            </Tooltip>
          </Group>
        ),
      },
      {
        header: t("Name"),
        accessorKey: "title",
        cell: ({ row: { original } }) => {
          const target = `/series/${original.sonarrSeriesId}`;
          return (
            <Anchor className="table-primary" component={Link} to={target}>
              {original.title}
            </Anchor>
          );
        },
      },
      {
        header: t("Audio"),
        accessorKey: "audioLanguage",
        cell: ({
          row: {
            original: { audioLanguage },
          },
        }) => {
          return <AudioList audios={audioLanguage}></AudioList>;
        },
      },
      {
        header: t("Languages Profile"),
        accessorKey: "profileId",
        cell: ({ row: { original } }) => {
          return (
            <LanguageProfileName
              index={original.profileId}
              empty=""
            ></LanguageProfileName>
          );
        },
      },
      {
        header: t("Episodes"),
        accessorKey: "episodeFileCount",
        cell: (row) => {
          const { episodeFileCount, episodeMissingCount, profileId, title } =
            row.row.original;

          const label = `${episodeFileCount - episodeMissingCount}/${episodeFileCount}`;
          return (
            <Progress.Root key={title} size="xl">
              <Progress.Section
                value={
                  episodeFileCount === 0 || !profileId
                    ? 0
                    : (1.0 - episodeMissingCount / episodeFileCount) * 100.0
                }
                color={episodeMissingCount === 0 ? "brand" : "warning"}
              >
                <Progress.Label>{label}</Progress.Label>
              </Progress.Section>
              {episodeMissingCount === episodeFileCount && (
                <Progress.Label
                  styles={{
                    label: {
                      position: "absolute",
                      top: "3px",
                      left: "50%",
                      transform: "translateX(-50%)",
                    },
                  }}
                >
                  {label}
                </Progress.Label>
              )}
            </Progress.Root>
          );
        },
      },
      {
        header: t("Added"),
        accessorKey: "createdAtTimestamp",
        cell: ({ row: { original } }) => (
          <>
            {original.createdAtTimestamp
              ? new Date(original.createdAtTimestamp).toLocaleDateString(
                  i18n.language === "en" ? undefined : i18n.language,
                )
              : ""}
          </>
        ),
      },
      {
        id: "sonarrSeriesId",
        cell: ({ row: { original } }) => {
          return (
            <Action
              label={t("Edit Series")}
              tooltip={{ position: "left" }}
              onClick={() =>
                modals.openContextModal(
                  ItemEditModal,
                  {
                    mutation,
                    item: original,
                  },
                  {
                    title: original.title,
                  },
                )
              }
              icon={faWrench}
            ></Action>
          );
        },
      },
    ],
    [mutation, modals, t, i18n.language],
  );

  const renderPoster = useCallback(
    (item: Item.Series, selection?: PosterCardSelection) => (
      <SeriesPosterCard
        key={item.sonarrSeriesId}
        item={item}
        selection={selection}
        onEdit={() =>
          modals.openContextModal(
            ItemEditModal,
            {
              mutation,
              item,
            },
            {
              title: item.title,
            },
          )
        }
      ></SeriesPosterCard>
    ),
    [modals, mutation],
  );

  useDocumentTitle(`${t("Series")} - ${useInstanceName()}`);

  return (
    <Container px={0} fluid>
      <ItemView
        queryKey={seriesPaginationKey}
        queryFn={seriesPaginationQuery}
        columns={columns}
        usePageColumns={useSeriesFlowColumns}
        viewModeKey={seriesViewModeKey}
        renderPoster={renderPoster}
        filterConfig={seriesFilterConfig}
        useTags={useSeriesTags}
        statePrefix="series"
        useAllItems={useSeries}
        modifyMutation={mutation}
      ></ItemView>
    </Container>
  );
};

export default SeriesView;
