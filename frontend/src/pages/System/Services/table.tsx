import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@mantine/core";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";
import { msg } from "@/i18n";
import { providerName } from "@/pages/Settings/Providers/list";
import { localizeTime } from "@/utilities/backendText";

const STATUSES: Record<
  System.Service["status"],
  { label: string; color: string }
> = {
  ok: { label: msg("Available"), color: "green" },
  throttled: { label: msg("Throttled"), color: "yellow" },
  unavailable: { label: msg("Unavailable"), color: "red" },
};

interface Props {
  services: System.Service[];
  emptyText?: string;
}

const Table: FunctionComponent<Props> = ({ services, emptyText }) => {
  const { t, i18n } = useTranslation();
  const columns = useMemo<ColumnDef<System.Service>[]>(
    () => [
      {
        header: t("Name"),
        accessorFn: (service) =>
          service.kind === "provider"
            ? providerName(service.label)
            : service.label,
      },
      {
        header: t("Status"),
        accessorKey: "status",
        cell: ({ row: { original } }) => {
          const { label, color } = STATUSES[original.status];
          return <Badge color={color}>{t(label)}</Badge>;
        },
      },
      {
        header: t("Reason"),
        accessorFn: (service) => service.reason ?? "-",
      },
      {
        header: t("Since"),
        accessorFn: (service) =>
          service.since
            ? new Date(service.since).toLocaleString(
                i18n.language === "en" ? undefined : i18n.language,
              )
            : "-",
      },
      {
        header: t("Next retry"),
        accessorFn: (service) => localizeTime(service.retry ?? "-"),
      },
    ],
    [t, i18n.language],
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
