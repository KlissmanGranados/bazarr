import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { useEnabledStatus } from "@/apis/hooks/site";
import { SegmentedTabs } from "@/pages/Settings/components";

const HistoryLayout: FunctionComponent = () => {
  const { t } = useTranslation();
  const { sonarr, radarr } = useEnabledStatus();

  const tabs = [
    ...(sonarr ? [{ value: "series", label: t("Episodes") }] : []),
    ...(radarr ? [{ value: "movies", label: t("Movies") }] : []),
    { value: "stats", label: t("Statistics") },
  ];

  return (
    <SegmentedTabs basePath="/activity/history" tabs={tabs}>
      <Outlet />
    </SegmentedTabs>
  );
};

export default HistoryLayout;
