import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Text } from "@mantine/core";
import { faTrash } from "@fortawesome/free-solid-svg-icons";
import { useEpisodeDeleteBlacklist } from "@/apis/hooks";
import MutateAction from "@/components/async/MutateAction";
import Language from "@/components/bazarr/Language";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import PageTable from "@/components/tables/PageTable";
import TextPopover from "@/components/TextPopover";
import { providerName } from "@/pages/Settings/Providers/list";
import { localizeTime } from "@/utilities/backendText";

interface Props {
  blacklist: Blacklist.Episode[];
}

const Table: FunctionComponent<Props> = ({ blacklist }) => {
  const { t } = useTranslation();
  const removeFromBlacklist = useEpisodeDeleteBlacklist();

  const columns = useMemo<ColumnDef<Blacklist.Episode>[]>(
    () => [
      {
        header: t("Series"),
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
        id: "episodeTitle",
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
              mutation={removeFromBlacklist}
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
    [removeFromBlacklist, t],
  );
  return (
    <PageTable
      tableStyles={{ emptyText: t("No blacklisted series subtitles") }}
      columns={columns}
      data={blacklist}
    ></PageTable>
  );
};

export default Table;
