/**
 * Pure helpers behind the Subtitle flow summary panel and its warnings. They
 * work on a snapshot of the staged settings so they can be tested without React.
 */

export interface WantedLanguage {
  /** ISO 639-1 code as stored in language profiles. */
  code: string;
  name: string;
}

export interface FlowConfig {
  pipelineEnabled: boolean;
  wantedLanguages: WantedLanguage[];
  embeddedEnabled: boolean;
  languageEquals: string[];
  providers: string[];
  minScore: number;
  minScoreMovie: number;
  /** "source:target" pairs, the source being a code or "auto". */
  pairs: string[];
  languageNames: Record<string, string>;
  /** Primary translator first, then the fallback translators. */
  translatorChain: string[];
  translatorLabels: Record<string, string>;
  /** Values of the `translator` settings, keyed without the section prefix. */
  translatorSettings: Record<string, unknown>;
  whisperEnabled: boolean;
  whisperEndpoint: string;
  whisperEngine: "local" | "groq" | "antigravity";
  antigravityModel: string;
  groqApiKey: string;
  groqModel: string;
  translateFallbackEnabled: boolean;
  translateFallbackSource: string;
}

const AUTO = "auto";

const splitPair = (pair: string): [string, string] => {
  const [source = "", target = ""] = pair.split(":");
  return [source.trim().toLowerCase(), target.trim().toLowerCase()];
};

const plural = (count: number, singular: string, pluralForm = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralForm}`;

const languageName = (config: FlowConfig, code: string) =>
  config.languageNames[code.toLowerCase()] ?? code;

const chainText = (config: FlowConfig) =>
  config.translatorChain
    .map((key) => config.translatorLabels[key] ?? key)
    .join(" → ");

const scoresText = (config: FlowConfig) =>
  `minimum score ${config.minScore}% for episodes, ${config.minScoreMovie}% for movies`;

/** Pairs whose target is the given language. */
const pairsTargeting = (config: FlowConfig, code: string) =>
  config.pairs
    .map(splitPair)
    .filter(([source, target]) => source && target === code.toLowerCase());

const audioLine = (config: FlowConfig): string => {
  if (!config.whisperEnabled) {
    return "Generate from audio: skipped, it is turned off.";
  }
  const endpoint = config.whisperEndpoint.trim();
  if (config.whisperEngine !== "local") {
    const engine =
      config.whisperEngine === "groq"
        ? `Groq (${config.groqModel.trim() || "whisper-large-v3-turbo"})`
        : `Antigravity (${config.antigravityModel.trim() || "gemini-helium-medium"})`;
    return endpoint
      ? `Generate from audio with ${engine}, falling back to Whisper at ${endpoint}.`
      : `Generate from audio with ${engine}.`;
  }
  return endpoint
    ? `Generate from audio with Whisper at ${endpoint}.`
    : "Generate from audio: skipped, Whisper has no endpoint.";
};

/** What Bazarr does, step by step, for one missing language. */
export const buildLanguageSummary = (
  config: FlowConfig,
  language: WantedLanguage,
): string[] => {
  const lines: string[] = [];

  const equals = config.languageEquals.length;
  const where = config.embeddedEnabled
    ? "disk and embedded subtitles"
    : "disk only";
  lines.push(
    `Look on ${where}${
      equals > 0
        ? `, counting ${plural(equals, "language equivalence")} as the same language`
        : ""
    }.`,
  );

  lines.push(
    config.providers.length > 0
      ? `Search ${plural(config.providers.length, "provider")} (${scoresText(config)}).`
      : "Search online: skipped, no provider is enabled.",
  );

  const sources = pairsTargeting(config, language.code);
  if (sources.length === 0) {
    lines.push(`Translate: skipped, no pair targets ${language.name}.`);
  } else {
    const explicit = sources
      .map(([source]) => source)
      .filter((source) => source !== AUTO)
      .map((source) => languageName(config, source));
    const hasAuto = sources.some(([source]) => source === AUTO);
    const explicitText = `from ${explicit.join(", ")}`;
    const from = !hasAuto
      ? explicitText
      : explicit.length
        ? `${explicitText}, or from any language already on disk,`
        : "from any language already on disk";
    lines.push(`Translate ${from} with ${chainText(config)}.`);
  }

  lines.push(audioLine(config));

  lines.push(
    `Save as .${language.code} (downloaded), .Translated.${language.code} (translated) or .Whisper.<audio language> (generated).`,
  );

  return lines;
};

/** Summary shown when the subtitle flow switch is off. */
export const buildClassicSummary = (config: FlowConfig): string[] => {
  const lines = [
    `Bazarr searches ${plural(config.providers.length, "enabled provider")} for each missing language (${scoresText(config)}).`,
  ];
  if (config.translateFallbackEnabled) {
    lines.push(
      `If the language is unavailable, it downloads a subtitle in ${languageName(
        config,
        config.translateFallbackSource || "en",
      )} and translates it with ${chainText(config)}.`,
    );
  }
  if (config.whisperEnabled) {
    lines.push(
      "Bazarr generates a subtitle from audio when nothing else is found.",
    );
  }
  return lines;
};

const isBlank = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "") ||
  (Array.isArray(value) && value.filter(Boolean).length === 0);

const translatorRequirements: Record<
  string,
  { keys: string[]; label: string }[]
> = {
  gemini: [{ keys: ["gemini_keys"], label: "an API key" }],
  lingarr: [{ keys: ["lingarr_url"], label: "an endpoint" }],
  openai_compatible: [
    { keys: ["openai_base_url"], label: "a base URL" },
    { keys: ["openai_model"], label: "a model" },
  ],
  libretranslate: [{ keys: ["libretranslate_url"], label: "a URL" }],
};

/** Warnings to show before saving. */
export const validateFlow = (config: FlowConfig): string[] => {
  const warnings: string[] = [];

  if (
    config.whisperEnabled &&
    config.whisperEngine === "groq" &&
    !config.groqApiKey.trim()
  ) {
    warnings.push("Groq is selected but has no API key.");
  }
  if (
    config.whisperEnabled &&
    config.whisperEngine === "local" &&
    !config.whisperEndpoint.trim()
  ) {
    warnings.push(
      "Local Whisper is selected but has no endpoint. Generating from audio will be skipped.",
    );
  }

  const translationInUse =
    config.pipelineEnabled ||
    config.pairs.length > 0 ||
    config.translateFallbackEnabled;
  if (translationInUse) {
    config.translatorChain.forEach((key) => {
      const missing = (translatorRequirements[key] ?? [])
        .filter((req) =>
          req.keys.every((k) => isBlank(config.translatorSettings[k])),
        )
        .map((req) => req.label.replace(/^an? /, ""));
      if (missing.length > 0) {
        warnings.push(
          `${config.translatorLabels[key] ?? key} is in the translator chain but has no ${missing.join(" and ")}.`,
        );
      }
    });
  }

  if (config.pipelineEnabled) {
    config.wantedLanguages.forEach((language) => {
      if (pairsTargeting(config, language.code).length === 0) {
        const example = language.code === "en" ? "Spanish" : "English";
        warnings.push(
          `The subtitle flow is on but no pair translates into ${language.name}. Add one (for example ${example} → ${language.name}).`,
        );
      }
    });

    if (
      config.pairs.length > 0 &&
      config.pairs.every((pair) => splitPair(pair)[0] === AUTO)
    ) {
      warnings.push(
        "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
      );
    }
  }

  return warnings;
};
