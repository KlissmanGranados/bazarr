import { FunctionComponent } from "react";
import { Link } from "react-router";
import { Text } from "@mantine/core";
import { Message } from "./Message";

interface MovedProps {
  /** What moved, shown before the link, e.g. "Minimum scores". */
  what?: string;
  /** Step of the Subtitle flow page the setting lives in. */
  step?: string;
}

/** Notice shown where a setting used to live before the Subtitle flow page. */
export const MovedToSubtitleFlow: FunctionComponent<MovedProps> = ({
  what,
  step,
}) => (
  <Message>
    {what ? `${what}: ` : ""}Moved to Subtitle flow
    {step ? ` → ${step}` : ""}.{" "}
    <Text
      component={Link}
      to="/settings/subtitle-flow"
      fw={500}
      c="info"
      td="none"
      span
      inherit
    >
      Open Subtitle flow
    </Text>
  </Message>
);
