import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const actionOptions: SelectorOption<History.ActionOptions>[] = [
  {
    label: msg("Automatically Downloaded"),
    value: 1,
  },
  {
    label: msg("Manually Downloaded"),
    value: 2,
  },
  {
    label: msg("Upgraded"),
    value: 3,
  },
];

export const timeFrameOptions: SelectorOption<History.TimeFrameOptions>[] = [
  {
    label: msg("Last Week"),
    value: "week",
  },
  {
    label: msg("Last Month"),
    value: "month",
  },
  {
    label: msg("Last Trimester"),
    value: "trimester",
  },
  {
    label: msg("Last Year"),
    value: "year",
  },
];
