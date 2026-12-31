import { createContext } from "react";

interface FlowStatuses {
  /** The status of a media item by its id, or of the only item of the table. */
  status: (id?: number) => FlowStatus.Item | undefined;
  now?: number;
}

/**
 * The flow status changes on every refresh. It reaches its cell through this
 * context, not through the columns of the table: rebuilding the columns
 * remounts every cell, which closes a menu that is open in another cell.
 */
export const FlowStatusContext = createContext<FlowStatuses>({
  status: () => undefined,
});
