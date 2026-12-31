import { FunctionComponent } from "react";
import { Outlet } from "react-router";
import { msg, useTranslatedOptions } from "@/i18n";
import { SegmentedTab, SegmentedTabs } from "@/pages/Settings/components";

const tabs: readonly SegmentedTab[] = [
  { value: "general", label: msg("Selection") },
  { value: "profiles", label: msg("Profiles") },
];

const SettingsLanguagesLayout: FunctionComponent = () => {
  const translatedTabs = useTranslatedOptions(tabs);

  return (
    <>
      <SegmentedTabs basePath="/settings/languages" tabs={translatedTabs}>
        <Outlet />
      </SegmentedTabs>
    </>
  );
};

export default SettingsLanguagesLayout;
