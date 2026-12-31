import { FunctionComponent, useMemo } from "react";
import { Link } from "react-router";
import { Anchor, Badge, Group } from "@mantine/core";
import { faSearch } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  useEpisodeSubtitleModification,
  useEpisodeWantedPagination,
  useFlowStatus,
  useSeriesAction,
} from "@/apis/hooks";
import Language from "@/components/bazarr/Language";
import FlowStatusBadge from "@/components/FlowStatusBadge";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import WantedView from "@/pages/views/WantedView";
import { BuildKey } from "@/utilities";

const WantedSeriesView: FunctionComponent = () => {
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

  const columns = useMemo<ColumnDef<Wanted.Episode>[]>(
    () => [
      {
        header: "Name",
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
        header: "Episode",
        accessorKey: "episodeNumber",
      },
      {
        header: "Episode Title",
        accessorKey: "episodeTitle",
      },
      {
        header: "Missing",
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
                <Badge
                  color={download.isPending ? "secondary" : undefined}
                  leftSection={<FontAwesomeIcon icon={faSearch} />}
                  key={BuildKey(idx, item.code2)}
                  style={{ cursor: "pointer" }}
                  onClick={async () => {
                    await download.mutateAsync({
                      seriesId,
                      episodeId,
                      form: {
                        language: item.code2,
                        hi: item.hi,
                        forced: item.forced,
                      },
                    });
                  }}
                >
                  <Language.Text value={item}></Language.Text>
                </Badge>
              ))}
            </Group>
          );
        },
      },
      {
        header: "Flow status",
        id: "flowStatus",
        cell: ({ row: { original } }) => (
          <FlowStatusBadge
            status={flowStatusById.get(original.sonarrEpisodeId)}
            now={flowStatusAt || undefined}
          />
        ),
      },
    ],
    [download, flowStatusAt, flowStatusById],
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
