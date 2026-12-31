import { FunctionComponent, useMemo } from "react";
import { Badge } from "@mantine/core";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";
import { providerName } from "@/pages/Settings/Providers/list";

const STATUSES: Record<
  System.Service["status"],
  { label: string; color: string }
> = {
  ok: { label: "Available", color: "green" },
  throttled: { label: "Throttled", color: "yellow" },
  unavailable: { label: "Unavailable", color: "red" },
};

interface Props {
  services: System.Service[];
  emptyText?: string;
}

const Table: FunctionComponent<Props> = ({ services, emptyText }) => {
  const columns = useMemo<ColumnDef<System.Service>[]>(
    () => [
      {
        header: "Name",
        accessorFn: (service) =>
          service.kind === "provider"
            ? providerName(service.label)
            : service.label,
      },
      {
        header: "Status",
        accessorKey: "status",
        cell: ({ row: { original } }) => {
          const { label, color } = STATUSES[original.status];
          return <Badge color={color}>{label}</Badge>;
        },
      },
      {
        header: "Reason",
        accessorFn: (service) => service.reason ?? "-",
      },
      {
        header: "Since",
        accessorFn: (service) =>
          service.since ? new Date(service.since).toLocaleString() : "-",
      },
      {
        header: "Next retry",
        accessorFn: (service) => service.retry ?? "-",
      },
    ],
    [],
  );

  return (
    <SimpleTable
      columns={columns}
      data={services}
      tableStyles={{ emptyText }}
    ></SimpleTable>
  );
};

export default Table;
