import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const seriesSyncOptions: SelectorOption<number>[] = [
  { label: msg("Manually"), value: 52560000 },
  { label: msg("15 Minutes"), value: 15 },
  { label: msg("1 Hour"), value: 60 },
  { label: msg("3 Hours"), value: 180 },
  { label: msg("6 Hours"), value: 360 },
  { label: msg("12 Hours"), value: 720 },
  { label: msg("24 Hours"), value: 1440 },
  { label: msg("Weekly"), value: 10080 },
];

export const moviesSyncOptions = seriesSyncOptions;

export const diskUpdateOptions: SelectorOption<string>[] = [
  { label: msg("Manually"), value: "Manually" },
  { label: msg("Daily"), value: "Daily" },
  { label: msg("Weekly"), value: "Weekly" },
];

export const backupOptions = diskUpdateOptions;

export const dayOptions: SelectorOption<number>[] = [
  { label: msg("Monday"), value: 0 },
  { label: msg("Tuesday"), value: 1 },
  { label: msg("Wednesday"), value: 2 },
  { label: msg("Thursday"), value: 3 },
  { label: msg("Friday"), value: 4 },
  { label: msg("Saturday"), value: 5 },
  { label: msg("Sunday"), value: 6 },
];

export const upgradeOptions: SelectorOption<number>[] = [
  { label: msg("Manually"), value: 876000 },
  { label: msg("6 Hours"), value: 6 },
  { label: msg("12 Hours"), value: 12 },
  { label: msg("24 Hours"), value: 24 },
  { label: msg("Weekly"), value: 168 },
];
