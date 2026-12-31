import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  faAlignJustify,
  faClock,
  faCode,
  faDeaf,
  faExchangeAlt,
  faEye,
  faFaceGrinStars,
  faFilm,
  faImage,
  faLanguage,
  faMagic,
  faPaintBrush,
  faPlay,
  faTextHeight,
  IconDefinition,
} from "@fortawesome/free-solid-svg-icons";
import { ColorToolModal } from "@/components/forms/ColorToolForm";
import { FrameRateModal } from "@/components/forms/FrameRateForm";
import { SubtitlePreviewModal } from "@/components/forms/SubtitlePreview";
import { SyncSubtitleModal } from "@/components/forms/SyncSubtitleForm";
import { TimeOffsetModal } from "@/components/forms/TimeOffsetForm";
import { TranslationModal } from "@/components/forms/TranslationForm";
import { TwoPointFitModal } from "@/components/forms/TwoPointFit";
import { ModalComponent } from "@/modules/modals/WithModal";

export interface ToolOptions {
  key: string;
  icon: IconDefinition;
  name: string;
  modal?: ModalComponent<{
    selections: FormType.ModifySubtitle[];
  }>;
}

export const useTools = () => {
  const { t } = useTranslation();

  return useMemo<ToolOptions[]>(
    () => [
      {
        key: "preview",
        icon: faEye,
        name: t("Preview..."),
        modal: SubtitlePreviewModal,
      },
      {
        key: "sync",
        icon: faPlay,
        name: t("Sync..."),
        modal: SyncSubtitleModal,
      },
      {
        key: "remove_HI",
        icon: faDeaf,
        name: t("Remove HI Tags"),
      },
      {
        key: "remove_tags",
        icon: faCode,
        name: t("Remove Style Tags"),
      },
      {
        key: "emoji",
        icon: faFaceGrinStars,
        name: t("Remove Emoji"),
      },
      {
        key: "OCR_fixes",
        icon: faImage,
        name: t("OCR Fixes"),
      },
      {
        key: "common",
        icon: faMagic,
        name: t("Common Fixes"),
      },
      {
        key: "fix_uppercase",
        icon: faTextHeight,
        name: t("Fix Uppercase"),
      },
      {
        key: "reverse_rtl",
        icon: faExchangeAlt,
        name: t("Reverse RTL"),
      },
      {
        key: "add_color",
        icon: faPaintBrush,
        name: t("Add Color..."),
        modal: ColorToolModal,
      },
      {
        key: "change_frame_rate",
        icon: faFilm,
        name: t("Change Frame Rate..."),
        modal: FrameRateModal,
      },
      {
        key: "adjust_time",
        icon: faClock,
        name: t("Adjust Times..."),
        modal: TimeOffsetModal,
      },
      {
        key: "two_point_fit",
        icon: faAlignJustify,
        name: t("Two-Point Fit..."),
        modal: TwoPointFitModal,
      },
      {
        key: "translation",
        icon: faLanguage,
        name: t("Translate..."),
        modal: TranslationModal,
      },
    ],
    [t],
  );
};
