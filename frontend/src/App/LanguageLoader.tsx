import { useEffect } from "react";
import { useSystemSettings } from "@/apis/hooks";
import { changeLanguage, rememberLanguage, resolveLanguage } from "@/i18n";
import { LOG } from "@/utilities/console";

/** Applies the language saved in the settings to the interface. */
const LanguageLoader = () => {
  const settings = useSystemSettings();
  const setting = settings.data?.general.ui_language;

  useEffect(() => {
    if (!setting) {
      return;
    }

    rememberLanguage(setting);
    changeLanguage(resolveLanguage(setting)).catch((error: unknown) => {
      LOG("error", "Unable to load the interface language", error);
    });
  }, [setting]);

  return null;
};

export default LanguageLoader;
