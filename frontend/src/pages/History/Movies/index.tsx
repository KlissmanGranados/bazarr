import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Badge, Text } from "@mantine/core";
import {
  faFileExcel,
  faInfoCircle,
  faRecycle,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useMovieAddBlacklist, useMovieHistoryPagination } from "@/apis/hooks";
import { MutateAction } from "@/components/async";
import { HistoryIcon } from "@/components/bazarr";
import Language from "@/components/bazarr/Language";
import StateIcon from "@/components/StateIcon";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import TextPopover from "@/components/TextPopover";
import HistoryView from "@/pages/views/HistoryView";
import { localizeTime } from "@/utilities/backendText";

const MoviesHistoryView: FunctionComponent = () => {
  const { t } = useTranslation();
  const addToBlacklist = useMovieAddBlacklist();

  const columns = useMemo<ColumnDef<History.Movie>[]>(
    () => [
      {
        id: "action",
        cell: ({ row }) => (
          <HistoryIcon action={row.original.action}></HistoryIcon>
        ),
      },
      {
        header: t("Name"),
        accessorKey: "title",
        cell: ({ row }) => {
          const target = `/movies/${row.original.radarrId}`;
          return (
            <Anchor className="table-primary" component={Link} to={target}>
              {row.original.title}
            </Anchor>
          );
        },
      },
      {
        header: t("Language"),
        accessorKey: "language",
        cell: ({
          row: {
            original: { language },
          },
        }) => {
          if (language) {
            return (
              <Badge>
                <Language.Text value={language} long></Language.Text>
              </Badge>
            );
          } else {
            return null;
          }
        },
      },
      {
        header: t("Score"),
        accessorKey: "score",
      },
      {
        header: t("Match"),
        accessorKey: "matches",
        cell: (row) => {
          const { matches, dontMatches: dont } = row.row.original;
          if (matches.length || dont.length) {
            return (
              <StateIcon
                matches={matches}
                dont={dont}
                isHistory={true}
              ></StateIcon>
            );
          } else {
            return null;
          }
        },
      },
      {
        header: t("Date"),
        accessorKey: "timestamp",
        cell: ({
          row: {
            original: { timestamp, parsedTimestamp },
          },
        }) => {
          if (timestamp) {
            return (
              <TextPopover text={parsedTimestamp}>
                <Text className="table-no-wrap">{localizeTime(timestamp)}</Text>
              </TextPopover>
            );
          } else {
            return null;
          }
        },
      },
      {
        header: t("Info"),
        accessorKey: "description",
        cell: ({
          row: {
            original: { description },
          },
        }) => {
          return (
            <TextPopover text={description}>
              <FontAwesomeIcon size="sm" icon={faInfoCircle}></FontAwesomeIcon>
            </TextPopover>
          );
        },
      },
      {
        header: t("Upgradable"),
        accessorKey: "upgradable",
        cell: ({
          row: {
            original: { upgradable },
          },
        }) => {
          if (upgradable) {
            return (
              <TextPopover
                text={t("This Subtitle File Is Eligible For An Upgrade.")}
              >
                <FontAwesomeIcon size="sm" icon={faRecycle}></FontAwesomeIcon>
              </TextPopover>
            );
          } else {
            return null;
          }
        },
      },
      {
        header: t("Blacklist"),
        accessorKey: "blacklisted",
        cell: ({ row }) => {
          const {
            blacklisted,
            radarrId,
            provider,
            subsId,
            language,
            subtitlesPath,
          } = row.original;

          if (subsId && provider && language) {
            return (
              <MutateAction
                label={t("Add to Blacklist")}
                disabled={blacklisted}
                icon={faFileExcel}
                mutation={addToBlacklist}
                args={() => ({
                  id: radarrId,
                  form: {
                    provider,
                    subsId,
                    subtitlesPath,
                    language: language.code2,
                  },
                })}
              ></MutateAction>
            );
          } else {
            return null;
          }
        },
      },
    ],
    [addToBlacklist, t],
  );

  const query = useMovieHistoryPagination();

  return (
    <HistoryView name="Movies" query={query} columns={columns}></HistoryView>
  );
};

export default MoviesHistoryView;
