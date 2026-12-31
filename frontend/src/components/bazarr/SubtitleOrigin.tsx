import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Text, Tooltip } from "@mantine/core";
import { msg, t } from "@/i18n";
import { providerName } from "@/pages/Settings/Providers/list";

const LABELS: Record<Subtitle.OriginKind, string> = {
  downloaded: msg("Downloaded"),
  translated: msg("Translated"),
  generated: msg("Generated from audio"),
  extracted: msg("Extracted"),
  uploaded: msg("Uploaded"),
  embedded: msg("In the video file"),
  unknown: msg("Unknown origin"),
};

const TRANSLATORS: Record<string, string> = {
  /* eslint-disable camelcase */
  google_translate: "Google Translate",
  openai_compatible: "OpenAI Compatible",
  /* eslint-enable camelcase */
  gemini: "Gemini",
  lingarr: "Lingarr",
  libretranslate: "LibreTranslate",
  antigravity: "Antigravity",
};

const ENGINES: Record<string, string> = {
  whisperai: "Whisper",
};

const describe = ({
  provider,
  score,
  translator,
  sourceLanguage,
  engine,
}: Subtitle.Origin) => {
  const parts = [
    provider && providerName(provider),
    score === null ? null : t("{{score}}% match", { score }),
    translator && (TRANSLATORS[translator] ?? translator),
    sourceLanguage && t("from {{language}}", { language: sourceLanguage }),
    engine && (ENGINES[engine] ?? engine),
  ];

  return parts.filter(Boolean).join(", ");
};

interface Props {
  origin: Subtitle.Origin | null | undefined;
}

// Where a subtitle came from, in words, with the details in a tooltip.
const SubtitleOrigin: FunctionComponent<Props> = ({ origin }) => {
  const { t } = useTranslation();

  if (!origin) {
    return null;
  }

  const detail = describe(origin);

  return (
    <Tooltip
      label={detail}
      disabled={!detail}
      events={{ hover: true, focus: true, touch: true }}
    >
      <Text span inherit tt="none">
        {t(LABELS[origin.kind] ?? LABELS.unknown)}
      </Text>
    </Tooltip>
  );
};

export default SubtitleOrigin;
