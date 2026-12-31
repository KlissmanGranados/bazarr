import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const translatorOption: SelectorOption<string>[] = [
  {
    label: "Google Translate",
    value: "google_translate",
  },
  {
    label: "Gemini",
    value: "gemini",
  },
  {
    label: "Lingarr",
    value: "lingarr",
  },
  {
    label: msg("OpenAI-compatible API"),
    value: "openai_compatible",
  },
  {
    label: "LibreTranslate",
    value: "libretranslate",
  },
  {
    label: "Antigravity",
    value: "antigravity",
  },
];

export const antigravityModelOptions: SelectorOption<string>[] = [
  { label: "Gemini Helium (Low)", value: "gemini-helium-low" }, // i18n-ignore: model name
  { label: "Gemini Helium (Medium)", value: "gemini-helium-medium" }, // i18n-ignore: model name
  { label: "Gemini Helium (High)", value: "gemini-helium-high" }, // i18n-ignore: model name
  { label: "Gemini Helium (XHigh)", value: "gemini-helium-xhigh" }, // i18n-ignore: model name
];

/** The name of a value, or the value itself when it is not in the list. */
export const optionLabel = (options: SelectorOption<string>[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

export const antiCaptchaOption: SelectorOption<string>[] = [
  {
    // i18n-ignore: service name
    label: "Anti-Captcha",
    value: "anti-captcha",
  },
  {
    // i18n-ignore: service name
    label: "Death by Captcha",
    value: "death-by-captcha",
  },
  {
    // i18n-ignore: service name
    label: "CaptchaAI",
    value: "captchaai",
  },
];

export const normalizeTranslatorKey = (value?: string | null): string => {
  const trimmed = (value ?? "").trim().toLowerCase();
  if (!trimmed) {
    return "";
  }
  if (trimmed === "google") {
    return "google_translate";
  }
  if (
    trimmed === "openai" ||
    trimmed === "deepseek" ||
    trimmed === "opencode"
  ) {
    return "openai_compatible";
  }
  if (trimmed === "libre_translate") {
    return "libretranslate";
  }
  return trimmed;
};

export const postTranslationModeOptions: SelectorOption<string>[] = [
  {
    label: msg("Reuse Global Custom Post-Processing Command"),
    value: "global",
  },
  {
    label: msg("Use Custom Post-Translation Command"),
    value: "custom",
  },
];

/**
 * Translator order used for a translation: the primary translator (default
 * Google Translate) followed by the unique fallback translators.
 */
export const resolveTranslatorChain = (
  primary?: string | null,
  fallbacks?: readonly string[] | null,
): string[] => {
  const chain = [normalizeTranslatorKey(primary) || "google_translate"];
  (fallbacks ?? []).forEach((item) => {
    const normalized = normalizeTranslatorKey(item);
    if (normalized && !chain.includes(normalized)) {
      chain.push(normalized);
    }
  });
  return chain;
};
