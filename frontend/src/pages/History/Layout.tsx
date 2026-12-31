import { FunctionComponent } from "react";
import { Outlet } from "react-router";
import { useEnabledStatus } from "@/apis/hooks/site";
import { SegmentedTabs } from "@/pages/Settings/components";

const HistoryLayout: FunctionComponent = () => {
  const { sonarr, radarr } = useEnabledStatus();

  const tabs = [
    ...(sonarr ? [{ value: "series", label: "Episodes" }] : []),
    ...(radarr ? [{ value: "movies", label: "Movies" }] : []),
    { value: "stats", label: "Statistics" },
  ];

  return (
    <SegmentedTabs basePath="/activity/history" tabs={tabs}>
      <Outlet />
    </SegmentedTabs>
  );
};

export default HistoryLayout;
