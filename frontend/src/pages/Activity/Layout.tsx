import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation, useNavigate } from "react-router";
import { Tabs } from "@mantine/core";
import { useEnabledStatus } from "@/apis/hooks/site";
import styles from "./Layout.module.scss";

const ActivityLayout: FunctionComponent = () => {
  const { t } = useTranslation();
  const { sonarr, radarr } = useEnabledStatus();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const part = pathname.split("/")[2] ?? "queue";

  return (
    <Tabs
      value={part}
      onChange={(value) => value && navigate(`/activity/${value}`)}
    >
      <Tabs.List grow>
        <Tabs.Tab value="queue" className={styles.tab}>
          {t("Queue")}
        </Tabs.Tab>
        {(sonarr || radarr) && (
          <>
            <Tabs.Tab value="history" className={styles.tab}>
              {t("History")}
            </Tabs.Tab>
            <Tabs.Tab value="blacklist" className={styles.tab}>
              {t("Blacklist")}
            </Tabs.Tab>
          </>
        )}
      </Tabs.List>
      <Tabs.Panel value={part} pt="xs">
        <Outlet />
      </Tabs.Panel>
    </Tabs>
  );
};

export default ActivityLayout;
