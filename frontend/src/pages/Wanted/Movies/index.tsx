import { FunctionComponent, useMemo } from "react";
import { Link } from "react-router";
import { Anchor, Badge, Group } from "@mantine/core";
import { faSearch } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  useFlowStatus,
  useMovieAction,
  useMovieSubtitleModification,
  useMovieWantedPagination,
} from "@/apis/hooks";
import Language from "@/components/bazarr/Language";
import FlowStatusBadge from "@/components/FlowStatusBadge";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import WantedView from "@/pages/views/WantedView";
import { BuildKey } from "@/utilities";

const WantedMoviesView: FunctionComponent = () => {
  const { download } = useMovieSubtitleModification();

  const query = useMovieWantedPagination();

  // One request for all the rows of the page.
  const ids = useMemo(
    () => query.data?.data.map((item) => item.radarrId) ?? [],
    [query.data],
  );
  const { byId: flowStatusById, dataUpdatedAt: flowStatusAt } = useFlowStatus(
    "movie",
    ids,
  );

  const columns = useMemo<ColumnDef<Wanted.Movie>[]>(
    () => [
      {
        header: "Name",
        accessorKey: "title",
        cell: ({
          row: {
            original: { title, radarrId },
          },
        }) => {
          const target = `/movies/${radarrId}`;
          return (
            <Anchor component={Link} to={target}>
              {title}
            </Anchor>
          );
        },
      },
      {
        header: "Missing",
        accessorKey: "missingSubtitles",
        cell: ({
          row: {
            original: { radarrId, missingSubtitles },
          },
        }) => {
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
                      radarrId,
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
            status={flowStatusById.get(original.radarrId)}
            now={flowStatusAt || undefined}
          />
        ),
      },
    ],
    [download, flowStatusAt, flowStatusById],
  );

  const { mutateAsync } = useMovieAction();

  return (
    <WantedView
      name="Movies"
      columns={columns}
      query={query}
      searchAll={() => mutateAsync({ action: "search-wanted" })}
    ></WantedView>
  );
};

export default WantedMoviesView;
