import { SelectorOption } from "@/components";
import { msg, uiLanguages } from "@/i18n";

export const pageSizeOptions: SelectorOption<number>[] = [
  {
    label: "25",
    value: 25,
  },
  {
    label: "50",
    value: 50,
  },
  {
    label: "100",
    value: 100,
  },
  {
    label: "250",
    value: 250,
  },
  {
    label: "500",
    value: 500,
  },
  {
    label: "1000",
    value: 1000,
  },
];

// A language is named in itself, so it can be found from any other one.
export const uiLanguageOptions: SelectorOption<string>[] = [
  { label: msg("Same as the browser"), value: "auto" },
  ...Object.entries(uiLanguages).map(([value, label]) => ({ label, value })),
];

export const colorSchemeOptions: SelectorOption<string>[] = [
  {
    label: msg("Auto"),
    value: "auto",
  },
  {
    label: msg("Light"),
    value: "light",
  },
  {
    label: msg("Dark"),
    value: "dark",
  },
];

export const showLiveBadgeOption: SelectorOption<string>[] = [
  {
    label: msg("Show Live Badge When SignalR is Connected"),
    value: "true",
  },
  {
    label: msg("Don't Show Live Badge When SignalR is Connected"),
    value: "false",
  },
];
