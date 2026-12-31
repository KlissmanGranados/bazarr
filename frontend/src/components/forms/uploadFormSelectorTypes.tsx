import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const subtitlesTypeOptions: SelectorOption<string>[] = [
  {
    label: msg("Normal"),
    value: "normal",
  },
  {
    label: msg("Hearing-Impaired"),
    value: "hi",
  },
  {
    label: msg("Forced"),
    value: "forced",
  },
];
