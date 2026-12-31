import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const seriesTypeOptions: SelectorOption<string>[] = [
  { label: msg("Standard"), value: "standard" },
  { label: msg("Anime"), value: "anime" },
  { label: msg("Daily"), value: "daily" },
];
