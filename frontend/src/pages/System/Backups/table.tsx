import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Anchor, Text } from "@mantine/core";
import { faHistory, faTrash } from "@fortawesome/free-solid-svg-icons";
import { useDeleteBackups, useRestoreBackups } from "@/apis/hooks";
import { Action } from "@/components";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import PageTable from "@/components/tables/PageTable";
import { useModals } from "@/modules/modals";
import { Environment } from "@/utilities";

interface Props {
  backups: System.Backups[];
}

const Table: FunctionComponent<Props> = ({ backups }) => {
  const { t } = useTranslation();
  const modals = useModals();

  const restore = useRestoreBackups();

  const remove = useDeleteBackups();

  const columns = useMemo<ColumnDef<System.Backups>[]>(
    () => [
      {
        header: t("Name"),
        accessorKey: "filename",
        cell: ({
          row: {
            original: { filename },
          },
        }) => {
          return (
            <Anchor
              href={`${Environment.baseUrl}/system/backup/download/${filename}`}
            >
              {filename}
            </Anchor>
          );
        },
      },
      {
        header: t("Size"),
        accessorKey: "size",
        cell: ({
          row: {
            original: { size },
          },
        }) => {
          return <Text className="table-no-wrap">{size}</Text>;
        },
      },
      {
        header: t("Time"),
        accessorKey: "date",
        cell: ({
          row: {
            original: { date },
          },
        }) => {
          return <Text className="table-no-wrap">{date}</Text>;
        },
      },
      {
        id: "restore",
        header: t("Restore"),
        accessorKey: "filename",
        cell: ({
          row: {
            original: { filename },
          },
        }) => {
          return (
            <Action
              label={t("Restore")}
              onClick={() =>
                modals.openConfirmModal({
                  title: t("Restore Backup"),
                  children: (
                    <Text size="sm">
                      {t(
                        "Are you sure you want to restore the backup ({{filename}})? Bazarr will automatically restart and reload the UI during the restore process.",
                        { filename },
                      )}
                    </Text>
                  ),
                  labels: { confirm: t("Restore"), cancel: t("Cancel") },
                  confirmProps: { color: "danger" },
                  onConfirm: () => restore.mutate(filename),
                })
              }
              icon={faHistory}
            ></Action>
          );
        },
      },
      {
        id: "delete",
        header: t("Delete"),
        accessorKey: "filename",
        cell: ({
          row: {
            original: { filename },
          },
        }) => {
          return (
            <Action
              label={t("Delete")}
              c="danger"
              onClick={() =>
                modals.openConfirmModal({
                  title: t("Delete Backup"),
                  children: (
                    <Text size="sm">
                      {t(
                        "Are you sure you want to delete the backup ({{filename}})?",
                        { filename },
                      )}
                    </Text>
                  ),
                  labels: { confirm: t("Delete"), cancel: t("Cancel") },
                  confirmProps: { color: "danger" },
                  onConfirm: () => remove.mutate(filename),
                })
              }
              icon={faTrash}
            ></Action>
          );
        },
      },
    ],
    [modals, remove, restore, t],
  );

  return <PageTable columns={columns} data={backups}></PageTable>;
};

export default Table;
