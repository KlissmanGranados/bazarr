import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip } from "@mantine/core";
import { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
  faClock,
  faClosedCaptioning,
  faCloudUploadAlt,
  faDownload,
  faFileExport,
  faLanguage,
  faMicrophone,
  faRecycle,
  faTrash,
  faUser,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { msg } from "@/i18n";

enum HistoryAction {
  Delete = 0,
  Download,
  Manual,
  Upgrade,
  Upload,
  Sync,
  Translated,
  Extracted,
  Generated,
}

const HistoryIcon: FunctionComponent<{
  action: number;
  title?: string;
}> = ({ action, title }) => {
  const { t } = useTranslation();
  const actionMap: Record<number, { icon: IconDefinition; label: string }> = {
    [HistoryAction.Delete]: { icon: faTrash, label: msg("Delete") },
    [HistoryAction.Download]: { icon: faDownload, label: msg("Download") },
    [HistoryAction.Manual]: { icon: faUser, label: msg("Manual") },
    [HistoryAction.Sync]: { icon: faClock, label: msg("Sync") },
    [HistoryAction.Upgrade]: { icon: faRecycle, label: msg("Upgrade") },
    [HistoryAction.Upload]: { icon: faCloudUploadAlt, label: msg("Upload") },
    [HistoryAction.Translated]: { icon: faLanguage, label: msg("Translated") },
    [HistoryAction.Extracted]: { icon: faFileExport, label: msg("Extracted") },
    [HistoryAction.Generated]: {
      icon: faMicrophone,
      label: msg("Generated from audio"),
    },
  };
  const { icon = faClosedCaptioning, label = msg("Unknown") } =
    actionMap[action] ?? {};

  if (icon) {
    return (
      <Tooltip
        label={title ?? t(label)}
        openDelay={500}
        position="right"
        events={{ hover: true, focus: false, touch: true }}
      >
        <FontAwesomeIcon aria-label={t(label)} icon={icon}></FontAwesomeIcon>
      </Tooltip>
    );
  } else {
    return null;
  }
};

export default HistoryIcon;
