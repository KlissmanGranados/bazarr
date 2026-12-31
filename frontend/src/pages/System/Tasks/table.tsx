import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mantine/core";
import { faPlay } from "@fortawesome/free-solid-svg-icons";
import { useRunTask } from "@/apis/hooks";
import MutateAction from "@/components/async/MutateAction";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";
import {
  localizeInterval,
  localizeTaskName,
  localizeTime,
} from "@/utilities/backendText";

interface Props {
  tasks: System.Task[];
}

const Table: FunctionComponent<Props> = ({ tasks }) => {
  const { t } = useTranslation();
  const runTask = useRunTask();

  const columns: ColumnDef<System.Task>[] = useMemo<ColumnDef<System.Task>[]>(
    () => [
      {
        header: t("Name"),
        accessorKey: "name",
        cell: ({
          row: {
            original: { name },
          },
        }) => {
          return (
            <Text className="table-primary">{localizeTaskName(name)}</Text>
          );
        },
      },
      {
        header: t("Interval"),
        accessorKey: "interval",
        cell: ({
          row: {
            original: { interval },
          },
        }) => {
          return (
            <Text className="table-no-wrap">{localizeInterval(interval)}</Text>
          );
        },
      },
      {
        header: t("Next Execution"),
        accessorKey: "next_run_in",
        cell: ({
          row: {
            original: { next_run_in: nextRunIn },
          },
        }) => localizeTime(nextRunIn),
      },
      {
        header: t("Run"),
        accessorKey: "job_running",
        cell: ({
          row: {
            original: { job_id: jobId, job_running: jobRunning },
          },
        }) => {
          return (
            <MutateAction
              label={t("Run Job")}
              icon={faPlay}
              iconProps={{ spin: jobRunning }}
              mutation={runTask}
              args={() => jobId}
            ></MutateAction>
          );
        },
      },
    ],
    [runTask, t],
  );

  return (
    <SimpleTable
      initialState={{ sorting: [{ id: "name", desc: false }] }}
      columns={columns}
      data={tasks}
      enableSorting
    ></SimpleTable>
  );
};

export default Table;
