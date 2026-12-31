import { FunctionComponent } from "react";
import { Text, Tooltip } from "@mantine/core";
import { providerName } from "@/pages/Settings/Providers/list";

const LABELS: Record<Subtitle.OriginKind, string> = {
  downloaded: "Downloaded",
  translated: "Translated",
  generated: "Generated from audio",
  extracted: "Extracted",
  uploaded: "Uploaded",
  embedded: "In the video file",
  unknown: "Unknown origin",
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
    score === null ? null : `${score}% match`,
    translator && (TRANSLATORS[translator] ?? translator),
    sourceLanguage && `from ${sourceLanguage}`,
    engine && (ENGINES[engine] ?? engine),
  ];

  return parts.filter(Boolean).join(", ");
};

interface Props {
  origin: Subtitle.Origin | null | undefined;
}

// Where a subtitle came from, in words, with the details in a tooltip.
const SubtitleOrigin: FunctionComponent<Props> = ({ origin }) => {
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
        {LABELS[origin.kind] ?? LABELS.unknown}
      </Text>
    </Tooltip>
  );
};

export default SubtitleOrigin;
