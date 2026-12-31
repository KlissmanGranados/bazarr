import { FunctionComponent, useContext } from "react";
import FlowStatusBadge from "@/components/FlowStatusBadge";
import { FlowStatusContext } from "./flowStatusContext";

interface Props {
  id?: number;
  opened: boolean;
  onOpenedChange: (opened: boolean) => void;
}

/** The flow status badge of a table row, read from the context of its table. */
export const FlowStatusCell: FunctionComponent<Props> = ({ id, ...props }) => {
  const { status, now } = useContext(FlowStatusContext);

  return <FlowStatusBadge status={status(id)} now={now} {...props} />;
};
