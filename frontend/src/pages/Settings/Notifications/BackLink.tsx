import { FunctionComponent } from "react";
import { Link } from "react-router";
import { Button } from "@mantine/core";
import styles from "./Notifications.module.scss";

/** The way back from the connection screen of a media server. */
const BackLink: FunctionComponent = () => (
  <Button
    component={Link}
    to="/settings/notifications"
    variant="subtle"
    mt="md"
    className={styles.button}
  >
    Back to notifications
  </Button>
);

export default BackLink;
