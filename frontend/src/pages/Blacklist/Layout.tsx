import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { useEnabledStatus } from "@/apis/hooks/site";
import { SegmentedTabs } from "@/pages/Settings/components";

const BlacklistLayout: FunctionComponent = () => {
  const { t } = useTranslation();
  const { sonarr, radarr } = useEnabledStatus();

  const tabs = [
    ...(sonarr ? [{ value: "series", label: t("Episodes") }] : []),
    ...(radarr ? [{ value: "movies", label: t("Movies") }] : []),
  ];

  // Without the settings there is no tab to select yet.
  if (tabs.length === 0) {
    return null;
  }

  return (
    <SegmentedTabs basePath="/activity/blacklist" tabs={tabs}>
      <Outlet />
    </SegmentedTabs>
  );
};

export default BlacklistLayout;
