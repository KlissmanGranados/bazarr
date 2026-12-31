import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Outlet } from "react-router";
import { msg } from "@/i18n";
import { SegmentedTab, SegmentedTabs } from "@/pages/Settings/components";

const tabs: readonly SegmentedTab[] = [
  { value: "general", label: msg("General") },
  { value: "ui", label: msg("UI") },
  { value: "scheduler", label: msg("Scheduler") },
  { value: "maintenance", label: msg("Maintenance") },
];

const SettingsApplicationView: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <>
      <SegmentedTabs
        basePath="/settings/application"
        tabs={tabs.map((tab) => ({ ...tab, label: t(tab.label) }))}
      >
        <Outlet />
      </SegmentedTabs>
    </>
  );
};

export default SettingsApplicationView;
