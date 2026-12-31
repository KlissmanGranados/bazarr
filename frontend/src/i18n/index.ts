/**
 * Interface languages.
 *
 * The key of a text is its English source, so English needs no catalog (only
 * its plural forms) and a text without a translation is shown in English.
 */
import { useMemo } from "react";
import { initReactI18next, useTranslation } from "react-i18next";
import i18next from "i18next";
import en from "./locales/en";

export const uiLanguageKey = "settings-general-ui_language";

/** Languages with a catalog, named in their own language. */
export const uiLanguages = { en: "English", es: "Español" } as const;

export type UILanguage = keyof typeof uiLanguages;

/** Catalogs are loaded on demand, so each browser only gets the one it uses. */
const catalogs: Partial<
  Record<UILanguage, () => Promise<{ default: Record<string, string> }>>
> = {
  es: () => import("./locales/es"),
};

const storageKey = "bazarr-ui-language";

const isUILanguage = (value: string): value is UILanguage =>
  Object.hasOwn(uiLanguages, value);

/** The language to show for a stored setting; "auto" follows the browser. */
export const resolveLanguage = (setting?: string | null): UILanguage => {
  if (setting && isUILanguage(setting)) {
    return setting;
  }

  for (const tag of navigator.languages ?? [navigator.language]) {
    const code = tag.toLowerCase().split("-")[0];
    if (isUILanguage(code)) {
      return code;
    }
  }

  return "en";
};

void i18next.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: en } },
  initAsync: false,
  // Keys are sentences: dots and colons are part of the text.
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

const applyDocumentLanguage = (language: string) => {
  document.documentElement.lang = language;
};

applyDocumentLanguage(i18next.language);
i18next.on("languageChanged", applyDocumentLanguage);

const latest: { language: UILanguage } = { language: "en" };

export const changeLanguage = async (language: UILanguage) => {
  latest.language = language;

  const load = catalogs[language];
  if (load && !i18next.hasResourceBundle(language, "translation")) {
    const catalog = await load();
    i18next.addResourceBundle(language, "translation", catalog.default);
  }

  // A later request wins over one whose catalog arrived late.
  if (latest.language === language && i18next.language !== language) {
    await i18next.changeLanguage(language);
  }
};

/** Remember the setting, so the next visit (and the login page) starts in it. */
export const rememberLanguage = (setting: string) => {
  try {
    localStorage.setItem(storageKey, setting);
  } catch {
    // Only the first paint of the next visit depends on it.
  }
};

const rememberedLanguage = () => {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    // Storage can be blocked: follow the browser.
    return null;
  }
};

export const startLanguage = async () => {
  try {
    await changeLanguage(resolveLanguage(rememberedLanguage()));
  } catch {
    // The interface still works in English when a catalog cannot be loaded.
  }
};

/**
 * Translate outside React. Call it inside functions only: at module level it
 * would keep the language the page started with.
 */
export const t = i18next.t.bind(i18next);

/**
 * Mark a text of a module-level constant for translation. It returns the text
 * as is; whoever renders it calls `t()` on it.
 */
export const msg = <T extends string>(text: T): T => text;

/** Options of a select with their labels (and group names) translated. */
export const useTranslatedOptions = <
  T extends { label: string } | { group: string; items: { label: string }[] },
>(
  options: readonly T[],
): T[] => {
  const { t } = useTranslation();

  return useMemo(
    () =>
      options.map((option) =>
        "items" in option
          ? {
              ...option,
              group: t(option.group),
              items: option.items.map((item) => ({
                ...item,
                label: t(item.label),
              })),
            }
          : { ...option, label: t(option.label) },
      ),
    [options, t],
  );
};

export default i18next;
