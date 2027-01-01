import React, { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Text, TextProps } from "@mantine/core";
import { faEllipsis, faSearch } from "@fortawesome/free-solid-svg-icons";
import { isString } from "lodash";
import { useMovieSubtitleModification } from "@/apis/hooks";
import { Action } from "@/components";
import { FlowStatusCell } from "@/components/bazarr/FlowStatusCell";
import { FlowStatusContext } from "@/components/bazarr/flowStatusContext";
import Language from "@/components/bazarr/Language";
import SubtitleOrigin from "@/components/bazarr/SubtitleOrigin";
import { useOpenedBadge } from "@/components/bazarr/useOpenedBadge";
import SubtitleToolsMenu from "@/components/SubtitleToolsMenu";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";
import { msg } from "@/i18n";
import { toPython } from "@/utilities";

const missingText = msg("Missing Subtitles");

interface Props {
  movie: Item.Movie | null;
  disabled?: boolean;
  flowStatus?: FlowStatus.Item;
  flowStatusAt?: number;
}

const isSubtitleTrack = (path: string | undefined | null) =>
  !isString(path) || path.length === 0;

const isSubtitleMissing = (path: string | undefined | null) =>
  path === missingText;

interface CodeCellProps {
  item: Subtitle;
  movie: Item.Movie | null;
  disabled?: boolean;
}

// Defined outside the table: a component created inside it would be a new one
// on every render, and its open menu would close when the flow status refreshes.
const CodeCell = React.memo(({ item, movie, disabled }: CodeCellProps) => {
  const { t } = useTranslation();
  const { download, remove } = useMovieSubtitleModification();
  const { code2, path, hi, forced, id, origin } = item;

  const { radarrId, title } = movie ?? {};

  const selections = useMemo(() => {
    const list: FormType.ModifySubtitle[] = [];

    if (radarrId !== undefined && !isSubtitleMissing(path)) {
      list.push({
        type: "movie",
        path: isSubtitleTrack(path) ? null : (path as string),
        id: radarrId,
        subtitlesId: id,
        language: code2,
        mediaTitle: title,
        forced: toPython(forced),
        hi: toPython(hi),
      });
    }

    return list;
  }, [code2, path, forced, hi, id, radarrId, title]);

  if (movie === null) {
    return null;
  }

  if (isSubtitleMissing(path)) {
    return (
      <Action
        label={t("Search Subtitle")}
        icon={faSearch}
        disabled={disabled}
        loading={download.isPending}
        onClick={async () => {
          await download.mutateAsync({
            radarrId: movie.radarrId,
            form: {
              language: code2,
              forced,
              hi,
            },
          });
        }}
      ></Action>
    );
  }

  return (
    <SubtitleToolsMenu
      selections={selections}
      canBlacklist={(origin?.kind ?? "downloaded") === "downloaded"}
      onAction={async (action, blacklist) => {
        if (action === "delete" && path) {
          await remove.mutateAsync({
            radarrId: movie.radarrId,
            form: {
              language: code2,
              forced,
              hi,
              path,
              blacklist,
            },
          });
        } else if (action === "search") {
          throw new Error("This shouldn't happen, please report the bug");
        }
      }}
    >
      <Action label={t("Subtitle Actions")} icon={faEllipsis}></Action>
    </SubtitleToolsMenu>
  );
});

const Table: FunctionComponent<Props> = ({
  movie,
  disabled,
  flowStatus,
  flowStatusAt,
}) => {
  const badgeProps = useOpenedBadge();
  const { t } = useTranslation();

  const columns = useMemo<ColumnDef<Subtitle>[]>(
    () => [
      {
        header: t("Subtitle Path"),
        accessorKey: "path",
        cell: ({
          row: {
            original: { path },
          },
        }) => {
          const props: TextProps = {
            className: "table-primary",
          };

          if (isSubtitleTrack(path)) {
            return (
              <Text className="table-primary">
                {t("Video File Subtitle Track")}
              </Text>
            );
          } else if (isSubtitleMissing(path)) {
            return (
              <Text {...props} c="dimmed">
                {t(missingText)}
              </Text>
            );
          } else {
            return <Text {...props}>{path}</Text>;
          }
        },
      },
      {
        header: t("Language"),
        accessorKey: "name",
        cell: ({ row }) => {
          if (row.original.path === missingText) {
            return (
              <Badge color="brand">
                <Language.Text value={row.original} long></Language.Text>
              </Badge>
            );
          } else {
            return (
              <Badge color="secondary">
                <Language.Text value={row.original} long></Language.Text>
              </Badge>
            );
          }
        },
      },
      {
        header: t("Origin"),
        id: "origin",
        cell: ({ row: { original } }) => (
          <SubtitleOrigin origin={original.origin}></SubtitleOrigin>
        ),
      },
      {
        header: t("Flow status"),
        id: "flowStatus",
        cell: ({ row }) => {
          // The status is the movie's: it goes with what is missing, or on the
          // first row once nothing is.
          const shown = movie?.missingSubtitles.length
            ? isSubtitleMissing(row.original.path)
            : row.index === 0;

          return shown ? <FlowStatusCell {...badgeProps(row.index)} /> : null;
        },
      },
      {
        id: "code2",
        cell: ({ row: { original } }) => {
          return <CodeCell item={original} movie={movie} disabled={disabled} />;
        },
      },
    ],
    [movie, disabled, badgeProps, t],
  );

  const data: Subtitle[] = useMemo(() => {
    const missing =
      movie?.missingSubtitles.map((item) => ({
        ...item,
        path: missingText,
      })) ?? [];

    return [...(movie?.subtitles ?? []), ...missing];
  }, [movie]);

  const status = useMemo(
    () => ({ status: () => flowStatus, now: flowStatusAt }),
    [flowStatus, flowStatusAt],
  );

  return (
    <FlowStatusContext.Provider value={status}>
      <SimpleTable
        columns={columns}
        data={data}
        tableStyles={{ emptyText: t("No subtitles found for this movie") }}
      ></SimpleTable>
    </FlowStatusContext.Provider>
  );
};

export default Table;
