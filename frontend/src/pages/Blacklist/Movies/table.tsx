import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Text } from "@mantine/core";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { useMovieDeleteBlacklist } from "@/apis/hooks";
import MutateAction from "@/components/async/MutateAction";
import Language from "@/components/bazarr/Language";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import PageTable from "@/components/tables/PageTable";
import TextPopover from "@/components/TextPopover";
import { providerName } from "@/pages/Settings/Providers/list";
import { localizeTime } from "@/utilities/backendText";

interface Props {
  blacklist: Blacklist.Movie[];
}

const Table: FunctionComponent<Props> = ({ blacklist }) => {
  const { t } = useTranslation();
  const remove = useMovieDeleteBlacklist();

  const columns = useMemo<ColumnDef<Blacklist.Movie>[]>(
    () => [
      {
        header: t("Name"),
        accessorKey: "title",
        cell: ({
          row: {
            original: { radarrId, title },
          },
        }) => {
          const target = `/movies/${radarrId}`;
          return (
            <Anchor className="table-primary" component={Link} to={target}>
              {title}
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
            return <Language.Text value={language} long></Language.Text>;
          } else {
            return null;
          }
        },
      },
      {
        header: t("Provider"),
        accessorKey: "provider",
        cell: ({ row: { original } }) => providerName(original.provider),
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
                <Text>{localizeTime(timestamp)}</Text>
              </TextPopover>
            );
          } else {
            return null;
          }
        },
      },
      {
        id: "subsId",
        cell: ({
          row: {
            original: { subsId, provider },
          },
        }) => {
          return (
            <MutateAction
              label={t("Remove from Blacklist")}
              icon={faTrash}
              mutation={remove}
              args={() => ({
                all: false,
                form: {
                  provider: provider,
                  subsId,
                },
              })}
            ></MutateAction>
          );
        },
      },
    ],
    [remove, t],
  );
  return (
    <PageTable
      tableStyles={{ emptyText: t("No blacklisted movies subtitles") }}
      columns={columns}
      data={blacklist}
    ></PageTable>
  );
};

export default Table;
