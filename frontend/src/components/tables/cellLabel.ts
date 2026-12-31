import { AppCell as Cell, RowData } from "@/components/tables/features";

// The label a cell shows when its row is drawn as a card on phones. Only plain
// text headers qualify: action and selection columns stay unlabelled.
export const cellLabel = <T extends RowData>(cell: Cell<T, unknown>) => {
  const { header } = cell.column.columnDef;

  return typeof header === "string" && header !== "" ? header : undefined;
};
