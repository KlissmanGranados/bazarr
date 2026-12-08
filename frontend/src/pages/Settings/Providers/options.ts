import { SelectorOption } from "@/components";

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
];

export const antiCaptchaOption: SelectorOption<string>[] = [
  {
    label: "Anti-Captcha",
    value: "anti-captcha",
  },
  {
    label: "Death by Captcha",
    value: "death-by-captcha",
  },
  {
    label: "CaptchaAI",
    value: "captchaai",
  },
];

export const normalizeTranslatorKey = (value?: string | null): string => {
  const trimmed = (value ?? "").trim().toLowerCase();
  if (!trimmed) {
    return "";
  }
  return trimmed === "google" ? "google_translate" : trimmed;
};

export const postTranslationModeOptions: SelectorOption<string>[] = [
  {
    label: "Reuse Global Custom Post-Processing Command",
    value: "global",
  },
  {
    label: "Use Custom Post-Translation Command",
    value: "custom",
  },
];
