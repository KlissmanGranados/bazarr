import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Group } from "@mantine/core";
import {
  useEpisodeSubtitleModification,
  useEpisodeWantedPagination,
  useFlowStatus,
  useSeriesAction,
} from "@/apis/hooks";
import SearchLanguageBadge from "@/components/bazarr/SearchLanguageBadge";
import { useOpenedBadge } from "@/components/bazarr/useOpenedBadge";
import FlowStatusBadge from "@/components/FlowStatusBadge";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import WantedView from "@/pages/views/WantedView";
import { BuildKey } from "@/utilities";

const WantedSeriesView: FunctionComponent = () => {
  const { t } = useTranslation();
  const { download } = useEpisodeSubtitleModification();

  const query = useEpisodeWantedPagination();

  // One request for all the rows of the page.
  const ids = useMemo(
    () => query.data?.data.map((item) => item.sonarrEpisodeId) ?? [],
    [query.data],
  );
  const { byId: flowStatusById, dataUpdatedAt: flowStatusAt } = useFlowStatus(
    "episode",
    ids,
  );

  const badgeProps = useOpenedBadge();

  const columns = useMemo<ColumnDef<Wanted.Episode>[]>(
    () => [
      {
        header: t("Name"),
        accessorKey: "seriesTitle",
        cell: ({
          row: {
            original: { sonarrSeriesId, seriesTitle },
          },
        }) => {
          const target = `/series/${sonarrSeriesId}`;
          return (
            <Anchor className="table-primary" component={Link} to={target}>
              {seriesTitle}
            </Anchor>
          );
        },
      },
      {
        header: t("Episode"),
        accessorKey: "episodeNumber",
      },
      {
        header: t("Episode Title"),
        accessorKey: "episodeTitle",
      },
      {
        header: t("Missing"),
        accessorKey: "missingSubtitles",
        cell: ({
          row: {
            original: { sonarrSeriesId, sonarrEpisodeId, missingSubtitles },
          },
        }) => {
          const seriesId = sonarrSeriesId;
          const episodeId = sonarrEpisodeId;

          return (
            <Group gap="sm">
              {missingSubtitles.map((item, idx) => (
                <SearchLanguageBadge
                  key={BuildKey(idx, item.code2)}
                  language={item}
                  pending={download.isPending}
                  onClick={() =>
                    download.mutateAsync({
                      seriesId,
                      episodeId,
                      form: {
                        language: item.code2,
                        hi: item.hi,
                        forced: item.forced,
                      },
                    })
                  }
                />
              ))}
            </Group>
          );
        },
      },
      {
        header: t("Flow status"),
        id: "flowStatus",
        cell: ({ row: { original } }) => (
          <FlowStatusBadge
            status={flowStatusById.get(original.sonarrEpisodeId)}
            now={flowStatusAt || undefined}
            {...badgeProps(original.sonarrEpisodeId)}
          />
        ),
      },
    ],
    [badgeProps, download, flowStatusAt, flowStatusById, t],
  );

  const { mutateAsync } = useSeriesAction();
  return (
    <WantedView
      name="Series"
      columns={columns}
      query={query}
      searchAll={() => mutateAsync({ action: "search-wanted" })}
    ></WantedView>
  );
};

export default WantedSeriesView;
