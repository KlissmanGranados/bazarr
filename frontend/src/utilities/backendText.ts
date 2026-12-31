import i18next from "i18next";
import { msg, t } from "@/i18n";

// Fixed English texts the backend sends, worded in the interface language.
// Anything unknown is returned as it came.

const units = "second|minute|hour|day|week|month|year";

// The words of the backend's "pretty" dates that hold no number.
const namedTimes: Record<string, [number, Intl.RelativeTimeFormatUnit]> = {
  now: [0, "second"],
  today: [0, "day"],
  "a minute ago": [-1, "minute"],
  "in a minute": [1, "minute"],
  "an hour ago": [-1, "hour"],
  "in an hour": [1, "hour"],
  yesterday: [-1, "day"],
  tomorrow: [1, "day"],
  "day before": [-2, "day"],
  "day after": [2, "day"],
  "last week": [-1, "week"],
  "next week": [1, "week"],
  "last month": [-1, "month"],
  "next month": [1, "month"],
  "last year": [-1, "year"],
  "next year": [1, "year"],
};

const parseTime = (text: string) => {
  const past = new RegExp(`^(\\d+) (${units})s? ago$`).exec(text);
  const future = new RegExp(`^in (\\d+) (${units})s?$`).exec(text);
  const match = past ?? future;

  return match
    ? ([
        past ? -Number(match[1]) : Number(match[1]),
        match[2] as Intl.RelativeTimeFormatUnit,
      ] as const)
    : namedTimes[text];
};

/** A relative time such as "yesterday" or "in 5 hours". */
export const localizeTime = (text: string) => {
  const language = i18next.language;
  if (text === "Never") {
    return t("Never");
  }

  const parsed = language === "en" ? undefined : parseTime(text);

  return parsed
    ? new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(
        ...parsed,
      )
    : text;
};

const weekDays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const localizeDuration = (text: string, language: string) => {
  const parts = text.split(", ").map((part) => {
    const match = new RegExp(`^(\\d+) (${units})s?$`).exec(part);
    return match
      ? new Intl.NumberFormat(language, {
          style: "unit",
          unit: match[2],
          unitDisplay: "long",
        }).format(Number(match[1]))
      : null;
  });

  return parts.includes(null) ? null : parts.join(", ");
};

/** How often a task runs, such as "every 6 hours" or "every day at 4:00". */
export const localizeInterval = (text: string) => {
  const language = i18next.language;
  if (language === "en") {
    return text;
  }
  if (text === "None") {
    return t("None");
  }

  const cron = /^every (\w+)(?: at (\d+:\d+))?$/.exec(text);
  if (cron) {
    const [, day, time] = cron;
    const index = weekDays.indexOf(day);
    if (day === "day") {
      return time ? t("every day at {{time}}", { time }) : t("every day");
    }
    if (index >= 0) {
      // 2023-01-01 was a Sunday.
      const name = new Intl.DateTimeFormat(language, {
        weekday: "long",
        timeZone: "UTC",
      }).format(Date.UTC(2023, 0, 1 + index));
      return time
        ? t("every {{day}} at {{time}}", { day: name, time })
        : t("every {{day}}", { day: name });
    }
  }

  const duration = text.startsWith("every ")
    ? localizeDuration(text.slice("every ".length), language)
    : null;

  return duration ? t("every {{duration}}", { duration }) : text;
};

const taskNames: string[] = [
  msg("Backup Database and Configuration File"),
  msg("Cache Maintenance"),
  msg("Check Health"),
  msg("Index All Existing Episodes Subtitles"),
  msg("Index All Existing Movies Subtitles"),
  msg("Search for Missing Movies Subtitles"),
  msg("Search for Missing Series Subtitles"),
  msg("Sync with Radarr"),
  msg("Sync with Sonarr"),
  msg("Update Announcements File"),
  msg("Update Release Info"),
  msg("Upgrade Previously Downloaded Subtitles"),
];

/** The name of a scheduled task. */
export const localizeTaskName = (name: string) =>
  taskNames.includes(name) ? t(name) : name;
