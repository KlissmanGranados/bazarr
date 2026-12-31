import { FunctionComponent, JSX, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Anchor, Text } from "@mantine/core";
import { faWindowClose } from "@fortawesome/free-solid-svg-icons";
import { useSystemAnnouncementsAddDismiss } from "@/apis/hooks";
import { MutateAction } from "@/components/async";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";
import { localizeTime } from "@/utilities/backendText";

interface Props {
  announcements: System.Announcements[];
}

const Table: FunctionComponent<Props> = ({ announcements }) => {
  const { t } = useTranslation();
  const addDismiss = useSystemAnnouncementsAddDismiss();

  const columns: ColumnDef<System.Announcements>[] = useMemo<
    ColumnDef<System.Announcements>[]
  >(
    () => [
      {
        header: t("Since"),
        accessorKey: "timestamp",
        cell: ({
          row: {
            original: { timestamp },
          },
        }) => {
          return (
            <Text className="table-primary">{localizeTime(timestamp)}</Text>
          );
        },
      },
      {
        header: t("Announcement"),
        accessorKey: "text",
        cell: ({
          row: {
            original: { text },
          },
        }) => {
          return <Text className="table-primary">{text}</Text>;
        },
      },
      {
        header: t("More Info"),
        accessorKey: "link",
        cell: ({
          row: {
            original: { link },
          },
        }) => {
          if (link) {
            return <Label link={link}>{t("Link")}</Label>;
          } else {
            return <Text>{t("n/a")}</Text>;
          }
        },
      },
      {
        header: t("Dismiss"),
        accessorKey: "hash",
        cell: ({
          row: {
            original: { dismissible, hash },
          },
        }) => {
          return (
            <MutateAction
              label={t("Dismiss announcement")}
              disabled={!dismissible}
              icon={faWindowClose}
              mutation={addDismiss}
              args={() => ({
                hash: hash,
              })}
            ></MutateAction>
          );
        },
      },
    ],
    [addDismiss, t],
  );

  return (
    <SimpleTable
      columns={columns}
      data={announcements}
      tableStyles={{
        emptyText: t("No announcements for now, come back later!"),
      }}
    ></SimpleTable>
  );
};

export default Table;

interface LabelProps {
  link: string;
  children: string;
}

const Label = (props: LabelProps): JSX.Element => {
  const { link, children } = props;
  return (
    <Anchor href={link} target="_blank" rel="noopener noreferrer">
      {children}
    </Anchor>
  );
};
