/**
 * Pure helpers behind the Subtitle flow screen: step order, step summaries, the
 * plain-language overview and its warnings. They work on a snapshot of the
 * staged settings so they can be tested without React.
 *
 * Names and questions are English keys (translate them where rendered); the
 * sentences built here are returned already translated.
 */
import { msg, t } from "@/i18n";

export const flowGroups = {
  obtain: ["existing", "search", "audio"],
  process: ["sync", "translate", "fixes"],
} as const;

export type FlowGroup = keyof typeof flowGroups;
export type FlowStep = (typeof flowGroups)[FlowGroup][number];

export const groupIds: FlowGroup[] = ["obtain", "process"];
export const groupNames: Record<FlowGroup, string> = {
  obtain: msg("Obtain"),
  process: msg("Process"),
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
  wanted: msg("Wanted languages"),
  existing: msg("Existing subtitles"),
  search: msg("Search online"),
  audio: msg("Generate from audio"),
  sync: msg("Timing sync"),
  translate: msg("Translate"),
  fixes: msg("Fixes"),
  after: msg("After saving"),
  when: msg("When it runs"),
};

/** The question each part's editor answers. */
export const partQuestions: Record<PartId, string> = {
  wanted: msg("Which subtitles do you want?"),
  existing: msg("Do the subtitles you already have count?"),
  search: msg("Where to search, and how close must a match be?"),
  audio: msg("When nothing else works, should it be generated from audio?"),
  sync: msg("Should the timing be adjusted to the audio?"),
  translate: msg(
    "If your language is not available, what can it be translated from?",
  ),
  fixes: msg("What should be fixed in the subtitle?"),
  after: msg("What happens to a subtitle once it is saved?"),
  when: msg("When should the flow run?"),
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

const listText = (items: string[]) =>
  items.length < 2
    ? items.join("")
    : t("{{items}} and {{last}}", {
        items: items.slice(0, -1).join(", "),
        last: items[items.length - 1],
      });

const languageName = (config: FlowConfig, code: string) =>
  config.languageNames[code.toLowerCase()] ?? code;

/** Which downloads Timing sync adjusts, as the two score thresholds say. */
export const syncedText = (config: FlowConfig) => {
  const { syncThreshold: series, syncMovieThreshold: movies } = config;
  if (series === null) {
    return movies === null
      ? t("every download")
      : t(
          "every series download, and movie downloads scoring below {{movies}}%",
          { movies },
        );
  }
  return movies === null
    ? t(
        "downloads scoring below {{series}}% for series, and every movie download",
        { series },
      )
    : t(
        "downloads scoring below {{series}}% for series and {{movies}}% for movies",
        { series, movies },
      );
};

const chainText = (config: FlowConfig) =>
  config.translatorChain
    .map((key) => t(config.translatorLabels[key] ?? key))
    .join(" → ");

/** Pairs whose target is the given language. */
const pairsTargeting = (config: FlowConfig, code: string) =>
  config.pairs
    .map(splitPair)
    .filter(([source, target]) => source && target === code.toLowerCase());

/**
 * Which languages a translation can start from: the named ones, any language
 * already on disk, or both.
 */
const sourcesOf = (config: FlowConfig, sources: string[]) => ({
  names: sources
    .filter((source) => source !== AUTO)
    .map((source) => languageName(config, source))
    .join(", "),
  any: sources.includes(AUTO),
});

const audioEngine = (config: FlowConfig) => {
  if (config.whisperEngine === "groq") {
    return `Groq (${config.groqModel.trim() || "whisper-large-v3-turbo"})`;
  }
  if (config.whisperEngine === "antigravity") {
    return `Antigravity (${config.antigravityModel.trim() || "gemini-helium-medium"})`;
  }
  return config.whisperEndpoint.trim()
    ? t("Whisper at {{endpoint}}", {
        endpoint: config.whisperEndpoint.trim(),
      })
    : null;
};

const audioSentence = (config: FlowConfig, language?: WantedLanguage) => {
  const engine = audioEngine(config);
  if (engine === null) {
    return t("Generate from audio: skipped, Whisper has no endpoint.");
  }
  const endpoint = config.whisperEndpoint.trim();
  const fallback = config.whisperEngine !== "local" && Boolean(endpoint);
  const values = { engine, endpoint, name: language?.name };
  if (fallback) {
    return language
      ? t(
          "Generate from audio with {{engine}}, falling back to Whisper at {{endpoint}}, kept only if the audio is in {{name}}.",
          values,
        )
      : t(
          "Generate from audio with {{engine}}, falling back to Whisper at {{endpoint}}.",
          values,
        );
  }
  return language
    ? t(
        "Generate from audio with {{engine}}, kept only if the audio is in {{name}}.",
        values,
      )
    : t("Generate from audio with {{engine}}.", values);
};

/** Sources a second round accepts: none when Translate cannot run. */
const sourcesFor = (config: FlowConfig, language: WantedLanguage) =>
  config.enabled.translate
    ? pairsTargeting(config, language.code).map(([source]) => source)
    : [];

const acceptedText = (config: FlowConfig, sources: string[]) => {
  const { names, any } = sourcesOf(config, sources);
  if (!any) {
    return names;
  }
  return names
    ? t("{{names}} or any language already on disk", { names })
    : t("any language already on disk");
};

const existingSentence = (config: FlowConfig, language: WantedLanguage) => {
  const name = language.name;
  const count = config.languageEquals.length;
  if (config.embeddedEnabled) {
    return count > 0
      ? t(
          "Look for {{name}} on disk and in embedded subtitles, counting {{count}} language equivalences as the same language.",
          { name, count },
        )
      : t("Look for {{name}} on disk and in embedded subtitles.", { name });
  }
  return count > 0
    ? t(
        "Look for {{name}} on disk only, counting {{count}} language equivalences as the same language.",
        { name, count },
      )
    : t("Look for {{name}} on disk only.", { name });
};

const obtainSentence = (
  config: FlowConfig,
  language: WantedLanguage,
  step: FlowStep,
) => {
  if (step === "existing") {
    return existingSentence(config, language);
  }

  if (step === "search") {
    return config.providers.length > 0
      ? t(
          "Search {{count}} providers online for {{name}} (minimum score {{episodes}}% for episodes, {{movies}}% for movies).",
          {
            count: config.providers.length,
            name: language.name,
            episodes: config.minScore,
            movies: config.minScoreMovie,
          },
        )
      : t("Search online: skipped, no provider is enabled.");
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

const syncSentence = (
  config: FlowConfig,
  stage: "before" | "after" | "alone",
) => {
  const synced = syncedText(config);
  switch (stage) {
    case "before":
      return t(
        "Sync the timing of the source subtitle, before Translate ({{synced}}, and always subtitles generated from audio).",
        { synced },
      );
    case "after":
      return t(
        "Sync the timing of the translated file, after Translate ({{synced}}, and always subtitles generated from audio).",
        { synced },
      );
    case "alone":
      return t(
        "Sync the timing of the obtained subtitle ({{synced}}, and always subtitles generated from audio).",
        { synced },
      );
  }
};

const translateSentence = (
  config: FlowConfig,
  language: WantedLanguage,
  sources: string[],
) => {
  const name = language.name;
  if (sources.length === 0) {
    return t("Translate: skipped, no pair targets {{name}}.", { name });
  }
  const { names, any } = sourcesOf(config, sources);
  const values = { name, sources: names, chain: chainText(config) };
  if (!any) {
    return t(
      "Translate into {{name}} from {{sources}} with {{chain}}, only if {{name}} is still missing. If it fails, the flow of this subtitle ends there.",
      values,
    );
  }
  return names
    ? t(
        "Translate into {{name}} from {{sources}}, or from any language already on disk, with {{chain}}, only if {{name}} is still missing. If it fails, the flow of this subtitle ends there.",
        values,
      )
    : t(
        "Translate into {{name}} from any language already on disk with {{chain}}, only if {{name}} is still missing. If it fails, the flow of this subtitle ends there.",
        values,
      );
};

const fixesSentence = (
  config: FlowConfig,
  stage: "before" | "after" | "alone",
) => {
  const count = config.fixes.length;
  if (count === 0) {
    return t("Fixes: skipped, no modification is selected.");
  }
  switch (stage) {
    case "before":
      return t("Apply {{count}} modifications to the source subtitle.", {
        count,
      });
    case "after":
      return t("Apply {{count}} modifications to the translated file.", {
        count,
      });
    case "alone":
      return t("Apply {{count}} modifications to the obtained subtitle.", {
        count,
      });
  }
};

const processSentence = (
  config: FlowConfig,
  language: WantedLanguage,
  step: FlowStep,
) => {
  const sources = sourcesFor(config, language);
  const stage = stageOf(config, step, sources.length > 0);

  if (step === "sync") {
    return syncSentence(config, stage);
  }

  if (step === "translate") {
    return translateSentence(config, language, sources);
  }

  return fixesSentence(config, stage);
};

const dependencySentence = (config: FlowConfig, step: FlowStep) =>
  enabledDependencies(shapeOf(config, groupOf(step)), step)
    .map(
      (id) =>
        ` ${t("Waits for {{name}} to finish.", { name: t(partNames[id]) })}`,
    )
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
          t(
            "Second round, only if the first finds no {{name}}: the same again, accepting {{accepted}} to translate from.",
            {
              name: language.name,
              accepted: acceptedText(config, sources),
            },
          ),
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
    config.enabled.search && t("Movie.{{code}}.srt (downloaded)", { code }),
    config.enabled.translate &&
      t("Movie.Translated.{{code}}.srt (translated)", { code }),
    config.enabled.audio &&
      t("Movie.Whisper.en.srt (generated, named after the audio language)"),
  ].filter((name): name is string => Boolean(name));

  if (names.length === 0) {
    return t("No step produces a new file.");
  }

  const last = names[names.length - 1];
  const list =
    names.length > 1
      ? t("{{items}} or {{last}}", {
          items: names.slice(0, -1).join(", "),
          last,
        })
      : last;

  return t("Save as {{list}}.", { list });
};

export const whenText = (config: FlowConfig) =>
  config.importEnabled
    ? t("Runs on import, on schedule and on demand.")
    : t("On import is off. Runs on schedule and on demand.");

/** The short line on a step saying what it waits for. */
export const waitsText = (config: FlowConfig, step: FlowStep) => {
  if (!config.enabled[step]) {
    return t("Does not run");
  }
  const group = groupOf(step);
  const shape = shapeOf(config, group);
  if (step === firstStep(shape)) {
    return group === "obtain" ? t("Runs first") : t("Starts after Obtain");
  }
  const names = dependenciesOf(shape, step).map((id) => t(partNames[id]));
  return names.length > 0
    ? t("Waits for {{names}}", { names: listText(names) })
    : t("Follows the order");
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
    return t("No translation pairs");
  }
  const { names, any } = sourcesOf(config, sources);
  const values = { sources: names, chain: chainText(config) };
  if (!any) {
    return t("From {{sources}} with {{chain}}", values);
  }
  return names
    ? t(
        "From {{sources}}, or from any language already on disk with {{chain}}",
        values,
      )
    : t("From any language already on disk with {{chain}}", values);
};

const syncSummary = (config: FlowConfig) => {
  const translating = config.wantedLanguages.some(
    (language) => sourcesFor(config, language).length > 0,
  );
  return t(
    {
      before: msg("Adjusts the source subtitle, before Translate"),
      after: msg("Adjusts the translated file, after Translate"),
      alone: msg("Adjusts the obtained subtitle"),
    }[stageOf(config, "sync", translating)],
  );
};

/** One line saying what is configured for a part of the list. */
export const partSummary = (config: FlowConfig, part: PartId): string => {
  if (isStep(part) && !config.enabled[part]) {
    return t("Off");
  }

  switch (part) {
    case "wanted":
      return (
        config.wantedLanguages.map((language) => language.name).join(", ") ||
        t("No wanted language yet")
      );
    case "existing":
      return config.embeddedEnabled
        ? t("On disk and embedded subtitles")
        : t("On disk only");
    case "search":
      return config.providers.length > 0
        ? t(
            "{{count}} providers, minimum score {{episodes}}% episodes, {{movies}}% movies",
            {
              count: config.providers.length,
              episodes: config.minScore,
              movies: config.minScoreMovie,
            },
          )
        : t("No provider enabled");
    case "audio":
      return audioEngine(config) ?? t("No endpoint");
    case "sync":
      return syncSummary(config);
    case "translate":
      return translateSummary(config);
    case "fixes":
      return config.fixes.length > 0
        ? t("{{count}} modifications", { count: config.fixes.length })
        : t("No modification selected");
    case "after":
      return config.commandEnabled
        ? t("File names, custom command on")
        : t("File names, custom command off");
    case "when":
      return config.importEnabled
        ? t("On import, on schedule and on demand")
        : t("On schedule and on demand");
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
  gemini: [{ keys: ["gemini_keys"], label: msg("API key") }],
  lingarr: [{ keys: ["lingarr_url"], label: msg("endpoint") }],
  openai_compatible: [
    { keys: ["openai_base_url"], label: msg("base URL") },
    { keys: ["openai_model"], label: msg("model") },
  ],
  libretranslate: [{ keys: ["libretranslate_url"], label: msg("URL") }],
};

const dependencyWarnings = (config: FlowShape): FlowWarning[] => {
  const circle = circleOf(config);
  const warnings: FlowWarning[] = [];

  if (circle.length > 0) {
    const names = listText(circle.map((step) => t(partNames[step])));
    warnings.push({
      parts: circle,
      message:
        circle.length > 2
          ? t(
              "{{names}} wait for each other in a circle. Saving will be refused.",
              { names },
            )
          : t("{{names}} wait for each other. Saving will be refused.", {
              names,
            }),
    });
  }

  config.order
    .filter((step) => config.enabled[step])
    .forEach((step) => {
      const name = t(partNames[step]);
      dependenciesOf(config, step).forEach((id) => {
        const add = (message: string) =>
          warnings.push({ parts: [step], message });

        const values = { name, other: t(partNames[id]) };

        if (!config.enabled[id]) {
          add(t("{{name}} waits for {{other}}, which is turned off.", values));
        } else if (
          config.order.indexOf(id) > config.order.indexOf(step) &&
          !(circle.includes(step) && circle.includes(id))
        ) {
          add(
            t(
              "{{name}} waits for {{other}}, which is placed after it, so {{name}} will run after it.",
              values,
            ),
          );
        }
      });
    });

  return warnings;
};

const translateOffWarning = (config: FlowConfig): FlowWarning =>
  config.enabled.audio
    ? {
        parts: ["translate", "audio"],
        message: t(
          "Translate is off: there is no second round, so only a subtitle in the wanted language is used. Generate from audio helps only when the audio is in that language.",
        ),
      }
    : {
        parts: ["translate"],
        message: t(
          "Translate is off: there is no second round, so only a subtitle in the wanted language is used.",
        ),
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
    warn("audio", t("Groq is selected but has no API key."));
  }
  if (
    config.enabled.audio &&
    config.whisperEngine === "local" &&
    !config.whisperEndpoint.trim()
  ) {
    warn(
      "audio",
      t(
        "Local Whisper is selected but has no endpoint. Generating from audio will be skipped.",
      ),
    );
  }

  // Manual translation uses the chain too, so pairs are enough to check it.
  if (config.enabled.translate || config.pairs.length > 0) {
    config.translatorChain.forEach((key) => {
      const missing = (translatorRequirements[key] ?? [])
        .filter((req) =>
          req.keys.every((k) => isBlank(config.translatorSettings[k])),
        )
        .map((req) => t(req.label));
      if (missing.length > 0) {
        warn(
          "translate",
          t(
            "{{translator}} is in the translator chain but has no {{missing}}.",
            {
              translator: t(config.translatorLabels[key] ?? key),
              missing: listText(missing),
            },
          ),
        );
      }
    });
  }

  if (config.enabled.translate) {
    config.wantedLanguages.forEach((language) => {
      if (pairsTargeting(config, language.code).length === 0) {
        const example = language.code === "en" ? t("Spanish") : t("English");
        warn(
          "translate",
          t(
            "Translate is on but no pair translates into {{name}}. Add one (for example {{example}} → {{name}}).",
            { name: language.name, example },
          ),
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
        t(
          "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
        ),
      );
    }
  }

  return warnings;
};
