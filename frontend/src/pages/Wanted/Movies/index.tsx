import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Group } from "@mantine/core";
import {
  useFlowStatus,
  useMovieAction,
  useMovieSubtitleModification,
  useMovieWantedPagination,
} from "@/apis/hooks";
import SearchLanguageBadge from "@/components/bazarr/SearchLanguageBadge";
import { useOpenedBadge } from "@/components/bazarr/useOpenedBadge";
import FlowStatusBadge from "@/components/FlowStatusBadge";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import WantedView from "@/pages/views/WantedView";
import { BuildKey } from "@/utilities";

const WantedMoviesView: FunctionComponent = () => {
  const { t } = useTranslation();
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

  const badgeProps = useOpenedBadge();

  const columns = useMemo<ColumnDef<Wanted.Movie>[]>(
    () => [
      {
        header: t("Name"),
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
        header: t("Missing"),
        accessorKey: "missingSubtitles",
        cell: ({
          row: {
            original: { radarrId, missingSubtitles },
          },
        }) => {
          return (
            <Group gap="sm">
              {missingSubtitles.map((item, idx) => (
                <SearchLanguageBadge
                  key={BuildKey(idx, item.code2)}
                  language={item}
                  pending={download.isPending}
                  onClick={() =>
                    download.mutateAsync({
                      radarrId,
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
            status={flowStatusById.get(original.radarrId)}
            now={flowStatusAt || undefined}
            {...badgeProps(original.radarrId)}
          />
        ),
      },
    ],
    [badgeProps, download, flowStatusAt, flowStatusById, t],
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
