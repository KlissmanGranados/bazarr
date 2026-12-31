/**
 * Pure helpers behind the Subtitle flow screen: step order, step summaries, the
 * plain-language overview and its warnings. They work on a snapshot of the
 * staged settings so they can be tested without React.
 */

export const flowGroups = {
  obtain: ["existing", "search", "audio"],
  process: ["sync", "translate", "fixes"],
} as const;

export type FlowGroup = keyof typeof flowGroups;
export type FlowStep = (typeof flowGroups)[FlowGroup][number];

export const groupIds: FlowGroup[] = ["obtain", "process"];
export const groupNames: Record<FlowGroup, string> = {
  obtain: "Obtain",
  process: "Process",
};

export const flowSteps: FlowStep[] = groupIds.flatMap((group): FlowStep[] => [
  ...flowGroups[group],
]);

export const groupOf = (step: FlowStep): FlowGroup =>
  groupIds.find((group) =>
    (flowGroups[group] as readonly FlowStep[]).includes(step),
  ) as FlowGroup;

/** Everything listed on the screen: the flow steps plus the fixed parts. */
export type PartId = "wanted" | FlowStep | "after" | "when";

export const partNames: Record<PartId, string> = {
  wanted: "Wanted languages",
  existing: "Existing subtitles",
  search: "Search online",
  audio: "Generate from audio",
  sync: "Timing sync",
  translate: "Translate",
  fixes: "Fixes",
  after: "After saving",
  when: "When it runs",
};

/** The question each part's editor answers. */
export const partQuestions: Record<PartId, string> = {
  wanted: "Which subtitles do you want?",
  existing: "Do the subtitles you already have count?",
  search: "Where to search, and how close must a match be?",
  audio: "When nothing else works, should it be generated from audio?",
  sync: "Should the timing be adjusted to the audio?",
  translate:
    "If your language is not available, what can it be translated from?",
  fixes: "What should be fixed in the subtitle?",
  after: "What happens to a subtitle once it is saved?",
  when: "When should the flow run?",
};

export interface WantedLanguage {
  /** ISO 639-1 code as stored in language profiles. */
  code: string;
  name: string;
}

export interface FlowConfig {
  /** Configured order of each group, already normalized. */
  order: Record<FlowGroup, FlowStep[]>;
  enabled: Record<FlowStep, boolean>;
  /** Stored dependencies, including those of the first step of a group. */
  waitFor: Record<FlowStep, FlowStep[]>;
  /** Selected subtitle modifications. */
  fixes: string[];
  commandEnabled: boolean;
  /** Score below which a download is synced; null when every one is. */
  syncThreshold: number | null;
  syncMovieThreshold: number | null;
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

/** What decides the order in which the steps of one list run. */
export interface FlowShape {
  order: FlowStep[];
  enabled: Partial<Record<FlowStep, boolean>>;
  waitFor: Partial<Record<FlowStep, FlowStep[]>>;
}

export const shapeOf = (config: FlowConfig, group: FlowGroup): FlowShape => ({
  order: config.order[group],
  enabled: config.enabled,
  waitFor: config.waitFor,
});

/** Every part in the order the screen and the guided setup walk them. */
export const partsOf = (config: FlowConfig): PartId[] => [
  "wanted",
  ...config.order.obtain,
  ...config.order.process,
  "after",
  "when",
];

export interface FlowWarning {
  /** Parts of the list the warning is about. */
  parts: PartId[];
  message: string;
}

const AUTO = "auto";

const isStep = (value: string): value is FlowStep =>
  (flowSteps as string[]).includes(value);

/** The given steps without duplicates, the missing ones appended. */
export const normalizeOrder = (
  order: readonly string[],
  steps: readonly FlowStep[],
): FlowStep[] => {
  const known = Array.from(
    new Set(order.filter(isStep).filter((step) => steps.includes(step))),
  );
  return [...known, ...steps.filter((step) => !known.includes(step))];
};

/** Keeps only the allowed dependencies, in one canonical order. */
export const normalizeDependencies = (
  values: readonly string[],
  steps: readonly FlowStep[] = flowSteps,
): FlowStep[] => steps.filter((id) => values.includes(id));

export const firstStep = (config: FlowShape): FlowStep | undefined =>
  config.order.find((step) => config.enabled[step]);

/** What a step really waits for: nothing when it runs first. */
export const dependenciesOf = (
  config: FlowShape,
  step: FlowStep,
): FlowStep[] =>
  step === firstStep(config)
    ? []
    : (config.waitFor[step] ?? []).filter(
        (id) => id !== step && config.order.includes(id),
      );

const enabledDependencies = (config: FlowShape, step: FlowStep): FlowStep[] =>
  dependenciesOf(config, step).filter((id) => config.enabled[id]);

/** Same ordering rule as the backend: `subtitles/tools/flow_config.py`. */
const sortSteps = (
  steps: FlowStep[],
  waitsFor: (step: FlowStep) => FlowStep[],
) => {
  const place = (
    ordered: FlowStep[],
    pending: FlowStep[],
  ): { ordered: FlowStep[]; blocked: FlowStep[] } => {
    const ready = pending.find(
      (step) => !waitsFor(step).some((id) => pending.includes(id)),
    );
    return ready === undefined
      ? { ordered, blocked: pending }
      : place(
          [...ordered, ready],
          pending.filter((step) => step !== ready),
        );
  };

  return place([], steps);
};

/** Enabled steps in the order they really run. */
export const effectiveOrder = (config: FlowShape): FlowStep[] => {
  const { ordered, blocked } = sortSteps(
    config.order.filter((step) => config.enabled[step]),
    (step) => enabledDependencies(config, step),
  );
  return [...ordered, ...blocked];
};

/**
 * Steps that wait for each other in a circle, in the configured order. A circle
 * is refused whether or not its steps are on.
 */
const circleOf = (config: FlowShape): FlowStep[] => {
  const { blocked } = sortSteps(config.order, (step) =>
    dependenciesOf(config, step),
  );
  if (blocked.length === 0) {
    return [];
  }

  const follow = (path: FlowStep[]): FlowStep[] => {
    const next = dependenciesOf(config, path[path.length - 1]).find((id) =>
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

/** Which downloads Timing sync adjusts, as the two score thresholds say. */
export const syncedText = (config: FlowConfig) => {
  const { syncThreshold: series, syncMovieThreshold: movies } = config;
  if (series === null) {
    return movies === null
      ? "every download"
      : `every series download, and movie downloads scoring below ${movies}%`;
  }
  return movies === null
    ? `downloads scoring below ${series}% for series, and every movie download`
    : `downloads scoring below ${series}% for series and ${movies}% for movies`;
};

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

const audioSentence = (config: FlowConfig, language?: WantedLanguage) => {
  const engine = audioEngine(config);
  if (engine === null) {
    return "Generate from audio: skipped, Whisper has no endpoint.";
  }
  const endpoint = config.whisperEndpoint.trim();
  const fallback =
    config.whisperEngine !== "local" && endpoint
      ? `, falling back to Whisper at ${endpoint}`
      : "";
  const only = language
    ? `, kept only if the audio is in ${language.name}`
    : "";
  return `Generate from audio with ${engine}${fallback}${only}.`;
};

/** Sources a second round accepts: none when Translate cannot run. */
const sourcesFor = (config: FlowConfig, language: WantedLanguage) =>
  config.enabled.translate
    ? pairsTargeting(config, language.code).map(([source]) => source)
    : [];

const acceptedText = (config: FlowConfig, sources: string[]) => {
  const names = sources
    .filter((source) => source !== AUTO)
    .map((source) => languageName(config, source))
    .join(", ");
  if (!sources.includes(AUTO)) {
    return names;
  }
  const any = "any language already on disk";
  return names ? `${names} or ${any}` : any;
};

const obtainSentence = (
  config: FlowConfig,
  language: WantedLanguage,
  step: FlowStep,
) => {
  if (step === "existing") {
    const equals = config.languageEquals.length;
    const where = config.embeddedEnabled
      ? "on disk and in embedded subtitles"
      : "on disk only";
    const same =
      equals > 0
        ? `, counting ${plural(equals, "language equivalence")} as the same language`
        : "";
    return `Look for ${language.name} ${where}${same}.`;
  }

  if (step === "search") {
    return config.providers.length > 0
      ? `Search ${plural(config.providers.length, "provider")} online for ${language.name} (minimum score ${config.minScore}% for episodes, ${config.minScoreMovie}% for movies).`
      : "Search online: skipped, no provider is enabled.";
  }

  const canTranslate = sourcesFor(config, language).length > 0;
  return audioSentence(config, canTranslate ? undefined : language);
};

/** Whether a step of Process acts before, after or without a translation. */
const stageOf = (
  config: FlowConfig,
  step: FlowStep,
  translating: boolean,
): "before" | "after" | "alone" => {
  const order = effectiveOrder(shapeOf(config, "process"));
  if (!translating) {
    return "alone";
  }
  return order.indexOf(step) > order.indexOf("translate") ? "after" : "before";
};

const processSentence = (
  config: FlowConfig,
  language: WantedLanguage,
  step: FlowStep,
) => {
  const sources = sourcesFor(config, language);
  const stage = stageOf(config, step, sources.length > 0);

  if (step === "sync") {
    const what = {
      before: "the source subtitle, before Translate",
      after: "the translated file, after Translate",
      alone: "the obtained subtitle",
    }[stage];
    return `Sync the timing of ${what} (${syncedText(config)}, and always subtitles generated from audio).`;
  }

  if (step === "translate") {
    return sources.length === 0
      ? `Translate: skipped, no pair targets ${language.name}.`
      : `Translate into ${language.name} ${sourcesText(config, sources)} with ${chainText(config)}, only if ${language.name} is still missing. If it fails, the flow of this subtitle ends there.`;
  }

  if (config.fixes.length === 0) {
    return "Fixes: skipped, no modification is selected.";
  }
  const target = {
    before: "source",
    after: "translated file",
    alone: "obtained",
  }[stage];
  const subject = stage === "after" ? target : `${target} subtitle`;
  return `Apply ${plural(config.fixes.length, "modification")} to the ${subject}.`;
};

const dependencySentence = (config: FlowConfig, step: FlowStep) =>
  enabledDependencies(shapeOf(config, groupOf(step)), step)
    .map((id) => ` Waits for ${partNames[id]} to finish.`)
    .join("");

/** What Bazarr does in each group, step by step, for one missing language. */
export const buildLanguageSummary = (
  config: FlowConfig,
  language: WantedLanguage,
): Record<FlowGroup, string[]> => {
  const running = (group: FlowGroup) =>
    effectiveOrder(shapeOf(config, group)).filter(
      (step) => config.enabled[step],
    );
  const sources = sourcesFor(config, language);

  const steps = running("obtain");
  const obtain = steps.flatMap((step, index) => {
    const line = `${obtainSentence(config, language, step)}${dependencySentence(config, step)}`;
    // Existing and search run twice: for the language, then for a source.
    const next = steps[index + 1];
    const endsRound =
      step !== "audio" && (next === undefined || next === "audio");
    return endsRound && sources.length > 0
      ? [
          line,
          `Second round, only if the first finds no ${language.name}: the same again, accepting ${acceptedText(config, sources)} to translate from.`,
        ]
      : [line];
  });

  return {
    obtain,
    process: running("process").map(
      (step) =>
        `${processSentence(config, language, step)}${dependencySentence(config, step)}`,
    ),
  };
};

/** What is saved, shown with the file names of an invented "Movie" video. */
export const afterText = (config: FlowConfig) => {
  const code = config.wantedLanguages[0]?.code ?? "es";
  const names = [
    config.enabled.search && `Movie.${code}.srt (downloaded)`,
    config.enabled.translate && `Movie.Translated.${code}.srt (translated)`,
    config.enabled.audio &&
      "Movie.Whisper.en.srt (generated, named after the audio language)",
  ].filter((name): name is string => Boolean(name));

  if (names.length === 0) {
    return "No step produces a new file.";
  }

  const last = names[names.length - 1];
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${last}` : last;

  return `Save as ${list}.`;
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
  const group = groupOf(step);
  const shape = shapeOf(config, group);
  if (step === firstStep(shape)) {
    return group === "obtain" ? "Runs first" : "Starts after Obtain";
  }
  const names = dependenciesOf(shape, step).map((id) => partNames[id]);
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

const syncSummary = (config: FlowConfig) => {
  const translating = config.wantedLanguages.some(
    (language) => sourcesFor(config, language).length > 0,
  );
  return {
    before: "Adjusts the source subtitle, before Translate",
    after: "Adjusts the translated file, after Translate",
    alone: "Adjusts the obtained subtitle",
  }[stageOf(config, "sync", translating)];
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
    case "audio":
      return audioEngine(config) ?? "No endpoint";
    case "sync":
      return syncSummary(config);
    case "translate":
      return translateSummary(config);
    case "fixes":
      return config.fixes.length > 0
        ? plural(config.fixes.length, "modification")
        : "No modification selected";
    case "after":
      return `File names, custom command ${config.commandEnabled ? "on" : "off"}`;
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

const dependencyWarnings = (config: FlowShape): FlowWarning[] => {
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

const translateOffWarning = (config: FlowConfig): FlowWarning => {
  const base =
    "Translate is off: there is no second round, so only a subtitle in the wanted language is used.";
  return config.enabled.audio
    ? {
        parts: ["translate", "audio"],
        message: `${base} Generate from audio helps only when the audio is in that language.`,
      }
    : { parts: ["translate"], message: base };
};

/** Warnings to show before saving. */
export const validateFlow = (config: FlowConfig): FlowWarning[] => {
  const warnings = groupIds.flatMap((group) =>
    dependencyWarnings(shapeOf(config, group)),
  );
  if (!config.enabled.translate) {
    warnings.push(translateOffWarning(config));
  }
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
