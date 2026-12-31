import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const hiExtensionOptions: SelectorOption<string>[] = [
  {
    label: msg(".hi (Hearing-Impaired)"),
    value: "hi",
  },
  {
    label: msg(".sdh (Subtitles for the Deaf or Hard-of-Hearing)"),
    value: "sdh",
  },
  {
    label: msg(".cc (Close Captioned)"),
    value: "cc",
  },
];

export const folderOptions: SelectorOption<string>[] = [
  {
    label: msg("AlongSide Media File"),
    value: "current",
  },
  {
    label: msg("Relative Path to Media File"),
    value: "relative",
  },
  {
    label: msg("Absolute Path"),
    value: "absolute",
  },
];

export const embeddedSubtitlesParserOption: SelectorOption<string>[] = [
  {
    label: msg(
      "ffprobe (faster than mediainfo. Part of Bazarr installation already)",
    ),
    value: "ffprobe",
  },
  {
    label: msg(
      "mediainfo (slower but may give better results. User must install the mediainfo executable first)",
    ),
    value: "mediainfo",
  },
];

export const adaptiveSearchingDelayOption: SelectorOption<string>[] = [
  {
    label: msg("1 week"),
    value: "1w",
  },
  {
    label: msg("2 weeks"),
    value: "2w",
  },
  {
    label: msg("3 weeks"),
    value: "3w",
  },
  {
    label: msg("4 weeks"),
    value: "4w",
  },
];

export const adaptiveSearchingDeltaOption: SelectorOption<string>[] = [
  {
    label: msg("3 days"),
    value: "3d",
  },
  {
    label: msg("1 week"),
    value: "1w",
  },
  {
    label: msg("2 weeks"),
    value: "2w",
  },
  {
    label: msg("3 weeks"),
    value: "3w",
  },
  {
    label: msg("4 weeks"),
    value: "4w",
  },
];
