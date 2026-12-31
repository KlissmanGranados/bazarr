import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mantine/core";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";

interface Props {
  health: System.Health[];
}

const Table: FunctionComponent<Props> = ({ health }) => {
  const { t } = useTranslation();
  const columns = useMemo<ColumnDef<System.Health>[]>(
    () => [
      {
        header: t("Object"),
        accessorKey: "object",
        cell: ({
          row: {
            original: { object },
          },
        }) => {
          return <Text className="table-no-wrap">{object}</Text>;
        },
      },
      {
        header: t("Issue"),
        accessorKey: "issue",
        cell: ({
          row: {
            original: { issue },
          },
        }) => {
          return <Text className="table-primary">{issue}</Text>;
        },
      },
    ],
    [t],
  );

  return (
    <SimpleTable
      columns={columns}
      data={health}
      tableStyles={{ emptyText: t("No issues with your configuration") }}
    ></SimpleTable>
  );
};

export default Table;
