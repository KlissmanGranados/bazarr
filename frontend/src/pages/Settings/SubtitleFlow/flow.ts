/**
 * Pure helpers behind the Subtitle flow screen: step order, step summaries, the
 * plain-language overview and its warnings. They work on a snapshot of the
 * staged settings so they can be tested without React.
 */

export const flowSteps = ["existing", "search", "translate", "audio"] as const;

export type FlowStep = (typeof flowSteps)[number];
/** A step, or the timing sync of the subtitle the step would consume. */
export type Dependency = FlowStep | "sync";
/** Everything listed on the screen: the flow steps plus the fixed parts. */
export type PartId = "wanted" | FlowStep | "after" | "when";

export const partNames: Record<PartId | "sync", string> = {
  wanted: "Wanted languages",
  existing: "Existing subtitles",
  search: "Search online",
  translate: "Translate",
  audio: "Generate from audio",
  after: "After saving",
  when: "When it runs",
  sync: "Timing sync",
};

/** The question each part's editor answers. */
export const partQuestions: Record<PartId, string> = {
  wanted: "Which subtitles do you want?",
  existing: "Do the subtitles you already have count?",
  search: "Where to search, and how close must a match be?",
  translate:
    "If your language is not available, what can it be translated from?",
  audio: "When nothing else works, should it be generated from audio?",
  after: "What happens to a subtitle once it is saved?",
  when: "When should the flow run?",
};

export interface WantedLanguage {
  /** ISO 639-1 code as stored in language profiles. */
  code: string;
  name: string;
}

export interface FlowConfig {
  /** Configured order, already normalized. */
  order: FlowStep[];
  enabled: Record<FlowStep, boolean>;
  /** Stored dependencies, including those of the first step. */
  waitFor: Record<FlowStep, Dependency[]>;
  syncEnabled: boolean;
  importEnabled: boolean;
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
  whisperEndpoint: string;
  whisperEngine: "local" | "groq" | "antigravity";
  antigravityModel: string;
  groqApiKey: string;
  groqModel: string;
}

/** What decides the order in which the steps run. */
export type FlowShape = Pick<FlowConfig, "order" | "enabled" | "waitFor">;

export interface FlowWarning {
  /** Parts of the list the warning is about. */
  parts: PartId[];
  message: string;
}

const AUTO = "auto";

const isStep = (value: string): value is FlowStep =>
  (flowSteps as readonly string[]).includes(value);

/** Known steps without duplicates, the missing ones appended. */
export const normalizeOrder = (order: readonly string[]): FlowStep[] => {
  const known = Array.from(new Set(order.filter(isStep)));
  return [...known, ...flowSteps.filter((step) => !known.includes(step))];
};

/** Keeps only known dependencies, in one canonical order. */
export const normalizeDependencies = (
  values: readonly string[],
): Dependency[] =>
  [...flowSteps, "sync" as const].filter((id) => values.includes(id));

export const firstStep = (config: FlowShape): FlowStep | undefined =>
  config.order.find((step) => config.enabled[step]);

/** What a step really waits for: nothing when it runs first. */
export const dependenciesOf = (
  config: FlowShape,
  step: FlowStep,
): Dependency[] =>
  step === firstStep(config)
    ? []
    : config.waitFor[step].filter((id) => id !== step);

const enabledDependencies = (config: FlowShape, step: FlowStep): FlowStep[] =>
  dependenciesOf(config, step).filter(
    (id): id is FlowStep => id !== "sync" && config.enabled[id],
  );

/** Same ordering rule as the backend: `subtitles/tools/flow_config.py`. */
const sortSteps = (config: FlowShape) => {
  const place = (
    ordered: FlowStep[],
    pending: FlowStep[],
  ): { ordered: FlowStep[]; blocked: FlowStep[] } => {
    const ready = pending.find(
      (step) =>
        !enabledDependencies(config, step).some((id) => pending.includes(id)),
    );
    return ready === undefined
      ? { ordered, blocked: pending }
      : place(
          [...ordered, ready],
          pending.filter((step) => step !== ready),
        );
  };

  return place(
    [],
    config.order.filter((step) => config.enabled[step]),
  );
};

/** Enabled steps in the order they really run. */
export const effectiveOrder = (config: FlowShape): FlowStep[] => {
  const { ordered, blocked } = sortSteps(config);
  return [...ordered, ...blocked];
};

/** Steps that wait for each other in a circle, in the configured order. */
const circleOf = (config: FlowConfig): FlowStep[] => {
  const { blocked } = sortSteps(config);
  if (blocked.length === 0) {
    return [];
  }

  const follow = (path: FlowStep[]): FlowStep[] => {
    const next = enabledDependencies(config, path[path.length - 1]).find((id) =>
      blocked.includes(id),
    ) as FlowStep;
    const seen = path.indexOf(next);
    return seen >= 0 ? path.slice(seen) : follow([...path, next]);
  };

  const circle = follow([blocked[0]]);
  return config.order.filter((step) => circle.includes(step));
};

const splitPair = (pair: string): [string, string] => {
  const [source = "", target = ""] = pair.split(":");
  return [source.trim().toLowerCase(), target.trim().toLowerCase()];
};

const plural = (count: number, singular: string, pluralForm = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralForm}`;

const listText = (items: string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

const languageName = (config: FlowConfig, code: string) =>
  config.languageNames[code.toLowerCase()] ?? code;

const chainText = (config: FlowConfig) =>
  config.translatorChain
    .map((key) => config.translatorLabels[key] ?? key)
    .join(" → ");

/** Pairs whose target is the given language. */
const pairsTargeting = (config: FlowConfig, code: string) =>
  config.pairs
    .map(splitPair)
    .filter(([source, target]) => source && target === code.toLowerCase());

/** "from English", "from any language already on disk", or both. */
const sourcesText = (config: FlowConfig, sources: string[]) => {
  const explicit = sources
    .filter((source) => source !== AUTO)
    .map((source) => languageName(config, source));
  const explicitText = `from ${explicit.join(", ")}`;
  if (!sources.includes(AUTO)) {
    return explicitText;
  }
  return explicit.length
    ? `${explicitText}, or from any language already on disk,`
    : "from any language already on disk";
};

const audioEngine = (config: FlowConfig) => {
  if (config.whisperEngine === "groq") {
    return `Groq (${config.groqModel.trim() || "whisper-large-v3-turbo"})`;
  }
  if (config.whisperEngine === "antigravity") {
    return `Antigravity (${config.antigravityModel.trim() || "gemini-helium-medium"})`;
  }
  return config.whisperEndpoint.trim()
    ? `Whisper at ${config.whisperEndpoint.trim()}`
    : null;
};

const audioSentence = (config: FlowConfig) => {
  const engine = audioEngine(config);
  if (engine === null) {
    return "Generate from audio: skipped, Whisper has no endpoint.";
  }
  const endpoint = config.whisperEndpoint.trim();
  const fallback =
    config.whisperEngine !== "local" && endpoint
      ? `, falling back to Whisper at ${endpoint}`
      : "";
  return `Generate from audio with ${engine}${fallback}.`;
};

const stepSentence = (
  config: FlowConfig,
  language: WantedLanguage,
  step: FlowStep,
) => {
  if (step === "existing") {
    const equals = config.languageEquals.length;
    const where = config.embeddedEnabled
      ? "disk and embedded subtitles"
      : "disk only";
    const same =
      equals > 0
        ? `, counting ${plural(equals, "language equivalence")} as the same language`
        : "";
    return `Look on ${where}${same}.`;
  }

  if (step === "search") {
    return config.providers.length > 0
      ? `Search ${plural(config.providers.length, "provider")} (minimum score ${config.minScore}% for episodes, ${config.minScoreMovie}% for movies).`
      : "Search online: skipped, no provider is enabled.";
  }

  if (step === "translate") {
    const sources = pairsTargeting(config, language.code).map(
      ([source]) => source,
    );
    return sources.length === 0
      ? `Translate: skipped, no pair targets ${language.name}.`
      : `Translate ${sourcesText(config, sources)} with ${chainText(config)}.`;
  }

  return audioSentence(config);
};

const dependencySentence = (config: FlowConfig, step: FlowStep) =>
  dependenciesOf(config, step)
    .filter((id) => id === "sync" || config.enabled[id])
    .map((id) =>
      id === "sync"
        ? " Waits for a running or pending Timing sync of that subtitle."
        : ` Waits for ${partNames[id]} to finish.`,
    )
    .join("");

/** What Bazarr does, step by step, for one missing language. */
export const buildLanguageSummary = (
  config: FlowConfig,
  language: WantedLanguage,
): string[] =>
  effectiveOrder(config).map(
    (step) =>
      `${stepSentence(config, language, step)}${dependencySentence(config, step)}`,
  );

export const afterText = (config: FlowConfig, language?: WantedLanguage) => {
  const code = language?.code ?? "<language>";
  const sync = config.syncEnabled
    ? "Timing sync is on."
    : "Timing sync is off.";
  const names = [
    config.enabled.search && `.${code} (downloaded)`,
    config.enabled.translate && `.Translated.${code} (translated)`,
    config.enabled.audio && ".Whisper.<audio language> (generated)",
  ].filter((name): name is string => Boolean(name));

  if (names.length === 0) {
    return sync;
  }

  const last = names[names.length - 1];
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${last}` : last;

  return `Save as ${list}. ${sync}`;
};

export const whenText = (config: FlowConfig) =>
  config.importEnabled
    ? "Runs on import, on schedule and on demand."
    : "On import is off. Runs on schedule and on demand.";

/** The short line on a step saying what it waits for. */
export const waitsText = (config: FlowConfig, step: FlowStep) => {
  if (!config.enabled[step]) {
    return "Does not run";
  }
  if (step === firstStep(config)) {
    return "Runs first";
  }
  const names = dependenciesOf(config, step).map((id) => partNames[id]);
  return names.length > 0
    ? `Waits for ${listText(names)}`
    : "Follows the order";
};

const translateSummary = (config: FlowConfig) => {
  const sources = Array.from(
    new Set(
      config.wantedLanguages.flatMap((language) =>
        pairsTargeting(config, language.code).map(([source]) => source),
      ),
    ),
  );
  if (sources.length === 0) {
    return "No translation pairs";
  }
  const text = sourcesText(config, sources).replace(/,$/, "");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} with ${chainText(config)}`;
};

/** One line saying what is configured for a part of the list. */
export const partSummary = (config: FlowConfig, part: PartId): string => {
  if (isStep(part) && !config.enabled[part]) {
    return "Off";
  }

  switch (part) {
    case "wanted":
      return (
        config.wantedLanguages.map((language) => language.name).join(", ") ||
        "No wanted language yet"
      );
    case "existing":
      return config.embeddedEnabled
        ? "On disk and embedded subtitles"
        : "On disk only";
    case "search":
      return config.providers.length > 0
        ? `${plural(config.providers.length, "provider")}, minimum score ${config.minScore}% episodes, ${config.minScoreMovie}% movies`
        : "No provider enabled";
    case "translate":
      return translateSummary(config);
    case "audio":
      return audioEngine(config) ?? "No endpoint";
    case "after":
      return config.syncEnabled ? "Timing sync on" : "Timing sync off";
    case "when":
      return config.importEnabled
        ? "On import, on schedule and on demand"
        : "On schedule and on demand";
  }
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

const dependencyWarnings = (config: FlowConfig): FlowWarning[] => {
  const circle = circleOf(config);
  const warnings: FlowWarning[] = [];

  if (circle.length > 0) {
    const names = listText(circle.map((step) => partNames[step]));
    const together = circle.length > 2 ? " in a circle" : "";
    warnings.push({
      parts: circle,
      message: `${names} wait for each other${together}. Saving will be refused.`,
    });
  }

  config.order
    .filter((step) => config.enabled[step])
    .forEach((step) => {
      const name = partNames[step];
      dependenciesOf(config, step).forEach((id) => {
        const add = (message: string) =>
          warnings.push({ parts: [step], message });

        // A wait for sync only applies while a sync runs: nothing to warn about.
        if (id === "sync") {
          return;
        }

        if (!config.enabled[id]) {
          add(`${name} waits for ${partNames[id]}, which is turned off.`);
        } else if (
          config.order.indexOf(id) > config.order.indexOf(step) &&
          !(circle.includes(step) && circle.includes(id))
        ) {
          add(
            `${name} waits for ${partNames[id]}, which is placed after it, so ${name} will run after it.`,
          );
        }
      });
    });

  return warnings;
};

/** Warnings to show before saving. */
export const validateFlow = (config: FlowConfig): FlowWarning[] => {
  const warnings = dependencyWarnings(config);
  const warn = (part: PartId, message: string) =>
    warnings.push({ parts: [part], message });

  if (
    config.enabled.audio &&
    config.whisperEngine === "groq" &&
    !config.groqApiKey.trim()
  ) {
    warn("audio", "Groq is selected but has no API key.");
  }
  if (
    config.enabled.audio &&
    config.whisperEngine === "local" &&
    !config.whisperEndpoint.trim()
  ) {
    warn(
      "audio",
      "Local Whisper is selected but has no endpoint. Generating from audio will be skipped.",
    );
  }

  // Manual translation uses the chain too, so pairs are enough to check it.
  if (config.enabled.translate || config.pairs.length > 0) {
    config.translatorChain.forEach((key) => {
      const missing = (translatorRequirements[key] ?? [])
        .filter((req) =>
          req.keys.every((k) => isBlank(config.translatorSettings[k])),
        )
        .map((req) => req.label.replace(/^an? /, ""));
      if (missing.length > 0) {
        warn(
          "translate",
          `${config.translatorLabels[key] ?? key} is in the translator chain but has no ${missing.join(" and ")}.`,
        );
      }
    });
  }

  if (config.enabled.translate) {
    config.wantedLanguages.forEach((language) => {
      if (pairsTargeting(config, language.code).length === 0) {
        const example = language.code === "en" ? "Spanish" : "English";
        warn(
          "translate",
          `Translate is on but no pair translates into ${language.name}. Add one (for example ${example} → ${language.name}).`,
        );
      }
    });

    if (
      config.enabled.search &&
      config.pairs.length > 0 &&
      config.pairs.every((pair) => splitPair(pair)[0] === AUTO)
    ) {
      warn(
        "search",
        "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
      );
    }
  }

  return warnings;
};
