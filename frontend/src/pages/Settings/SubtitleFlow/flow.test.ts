import {
  afterText,
  buildLanguageSummary,
  effectiveOrder,
  FlowConfig,
  flowGroups,
  normalizeOrder,
  shapeOf,
  validateFlow,
} from "./flow";

const base: FlowConfig = {
  order: {
    obtain: ["existing", "search", "audio"],
    process: ["sync", "translate", "fixes"],
  },
  enabled: {
    existing: true,
    search: true,
    audio: true,
    sync: true,
    translate: true,
    fixes: true,
  },
  waitFor: {
    existing: [],
    search: [],
    audio: [],
    sync: [],
    translate: [],
    fixes: [],
  },
  fixes: ["common"],
  commandEnabled: false,
  syncThreshold: null,
  syncMovieThreshold: null,
  wantedLanguages: [{ code: "es", name: "Spanish" }],
  embeddedEnabled: true,
  languageEquals: [],
  providers: ["opensubtitlescom", "podnapisi"],
  minScore: 90,
  minScoreMovie: 70,
  pairs: ["en:es"],
  languageNames: { en: "English", es: "Spanish", fr: "French" },
  translatorChain: ["gemini", "google_translate"],
  translatorLabels: {
    gemini: "Gemini",
    google_translate: "Google Translate",
    lingarr: "Lingarr",
    openai_compatible: "OpenAI-compatible API",
  },
  translatorSettings: { gemini_keys: ["k"] },
  whisperEndpoint: "http://asr:9000",
  whisperEngine: "local",
  groqApiKey: "",
  groqModel: "whisper-large-v3-turbo",
  antigravityModel: "gemini-helium-medium",
  importEnabled: false,
};

const messages = (config: FlowConfig) =>
  validateFlow(config).map((w) => w.message);

const audioOff = { ...base.enabled, audio: false };

const spanish = base.wantedLanguages[0];

const shape = (
  group: "obtain" | "process",
  waitFor: Partial<FlowConfig["waitFor"]> = {},
) => shapeOf({ ...base, waitFor: { ...base.waitFor, ...waitFor } }, group);

describe("buildLanguageSummary", () => {
  it("lists the two rounds and every Process step", () => {
    expect(buildLanguageSummary(base, spanish)).toEqual({
      obtain: [
        "Look for Spanish on disk and in embedded subtitles.",
        "Search 2 providers online for Spanish (minimum score 90% for episodes, 70% for movies).",
        "Second round, only if the first finds no Spanish: the same again, accepting English to translate from.",
        "Generate from audio with Whisper at http://asr:9000.",
      ],
      process: [
        "Sync the timing of the source subtitle, before Translate (every download, and always subtitles generated from audio).",
        "Translate into Spanish from English with Gemini → Google Translate, only if Spanish is still missing. If it fails, the flow of this subtitle ends there.",
        "Apply 1 modification to the translated file.",
      ],
    });
  });

  it("mentions equivalences, auto sources and omits disabled steps", () => {
    const { obtain } = buildLanguageSummary(
      {
        ...base,
        embeddedEnabled: false,
        languageEquals: ["spl:spa"],
        providers: [],
        pairs: ["auto:es", "fr:es"],
        enabled: audioOff,
      },
      spanish,
    );

    expect(obtain).toEqual([
      "Look for Spanish on disk only, counting 1 language equivalence as the same language.",
      "Search online: skipped, no provider is enabled.",
      "Second round, only if the first finds no Spanish: the same again, accepting French or any language already on disk to translate from.",
    ]);
  });

  it("names Groq and the local fallback in the audio line", () => {
    const groq = { ...base, whisperEngine: "groq" as const };
    expect(buildLanguageSummary(groq, spanish).obtain[3]).toBe(
      "Generate from audio with Groq (whisper-large-v3-turbo), falling back to Whisper at http://asr:9000.",
    );
    expect(
      buildLanguageSummary({ ...groq, whisperEndpoint: "" }, spanish).obtain[3],
    ).toBe("Generate from audio with Groq (whisper-large-v3-turbo).");
  });

  it("names Antigravity and does not ask for an endpoint", () => {
    const antigravity = {
      ...base,
      whisperEngine: "antigravity" as const,
      whisperEndpoint: "",
    };
    expect(buildLanguageSummary(antigravity, spanish).obtain[3]).toBe(
      "Generate from audio with Antigravity (gemini-helium-medium).",
    );
    expect(messages(antigravity)).toEqual([]);
  });

  it("skips translation when no pair targets the language", () => {
    const summary = buildLanguageSummary(
      { ...base, pairs: ["en:fr"] },
      spanish,
    );

    expect(summary.obtain).toHaveLength(3);
    expect(summary.process[1]).toBe(
      "Translate: skipped, no pair targets Spanish.",
    );
  });

  it("skips fixes without a modification", () => {
    expect(
      buildLanguageSummary({ ...base, fixes: [] }, spanish).process[2],
    ).toBe("Fixes: skipped, no modification is selected.");
  });
});

describe("effectiveOrder", () => {
  it("drops unknown steps and appends the missing ones of a group", () => {
    expect(
      normalizeOrder(["audio", "nope", "sync", "audio"], flowGroups.obtain),
    ).toEqual(["audio", "existing", "search"]);
  });

  it("runs a step after the enabled steps it waits for", () => {
    expect(effectiveOrder(shape("obtain", { search: ["audio"] }))).toEqual([
      "existing",
      "audio",
      "search",
    ]);
  });

  it("ignores what the first enabled step waits for", () => {
    expect(effectiveOrder(shape("process", { sync: ["fixes"] }))).toEqual([
      "sync",
      "translate",
      "fixes",
    ]);
  });

  it("keeps the configured order for steps in a cycle", () => {
    expect(
      effectiveOrder(shape("obtain", { search: ["audio"], audio: ["search"] })),
    ).toEqual(["existing", "search", "audio"]);
  });
});

describe("validateFlow", () => {
  it("returns nothing for a healthy configuration", () => {
    expect(messages(base)).toEqual([]);
  });

  it("warns when Whisper is on without an endpoint", () => {
    const warnings = messages({ ...base, whisperEndpoint: " " });

    expect(warnings).toContain(
      "Local Whisper is selected but has no endpoint. Generating from audio will be skipped.",
    );
  });

  it("warns when Groq is selected without an API key", () => {
    const warnings = messages({
      ...base,
      whisperEngine: "groq",
      groqApiKey: " ",
    });

    expect(warnings).toContain("Groq is selected but has no API key.");
  });

  it("does not warn about the endpoint when Groq has a key", () => {
    const warnings = messages({
      ...base,
      whisperEngine: "groq",
      groqApiKey: "gsk_x",
      whisperEndpoint: "",
    });

    expect(warnings).toEqual([]);
  });

  it("does not warn about Groq when Whisper is off", () => {
    expect(
      messages({ ...base, enabled: audioOff, whisperEngine: "groq" }),
    ).toEqual([]);
  });

  it("warns about translators missing required settings", () => {
    const warnings = messages({
      ...base,
      translatorChain: ["lingarr", "openai_compatible", "gemini"],
      translatorSettings: {},
    });

    expect(warnings).toEqual(
      expect.arrayContaining([
        "Lingarr is in the translator chain but has no endpoint.",
        "OpenAI-compatible API is in the translator chain but has no base URL and model.",
        "Gemini is in the translator chain but has no API key.",
      ]),
    );
  });

  it("warns when a wanted language has no pair", () => {
    const warnings = messages({ ...base, pairs: ["en:fr"] });

    expect(warnings).toContain(
      "Translate is on but no pair translates into Spanish. Add one (for example English → Spanish).",
    );
  });

  it("does not require pairs when translating is off", () => {
    expect(
      messages({
        ...base,
        enabled: { ...base.enabled, translate: false },
        pairs: [],
      }),
    ).toEqual([
      "Translate is off: there is no second round, so only a subtitle in the wanted language is used. Generate from audio helps only when the audio is in that language.",
    ]);
  });

  it("names every step of a longer circle", () => {
    expect(
      messages({
        ...base,
        order: { ...base.order, process: ["sync", "translate", "fixes"] },
        enabled: { ...base.enabled, existing: true },
        waitFor: {
          ...base.waitFor,
          search: ["audio"],
          audio: ["search"],
        },
      }),
    ).toEqual([
      "Search online and Generate from audio wait for each other. Saving will be refused.",
    ]);
  });

  it("warns when every source is auto", () => {
    const warnings = messages({ ...base, pairs: ["auto:es"] });

    expect(warnings).toContain(
      "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
    );
  });
});

describe("what sync syncs", () => {
  it.each([
    [null, null, "every download"],
    [
      80,
      null,
      "downloads scoring below 80% for series, and every movie download",
    ],
    [null, 60, "every series download, and movie downloads scoring below 60%"],
    [80, 60, "downloads scoring below 80% for series and 60% for movies"],
  ])("follows the thresholds (%s, %s)", (series, movies, text) => {
    const config = {
      ...base,
      syncThreshold: series,
      syncMovieThreshold: movies,
    };

    expect(buildLanguageSummary(config, spanish).process[0]).toContain(
      `(${text}, and always subtitles generated from audio)`,
    );
  });
});

describe("cycles", () => {
  const cycle = (enabled: Partial<FlowConfig["enabled"]>) =>
    messages({
      ...base,
      enabled: { ...base.enabled, ...enabled },
      waitFor: { ...base.waitFor, search: ["audio"], audio: ["search"] },
    }).filter((message) => message.includes("wait for each other"));

  it.each([
    ["both steps on", {}],
    ["one step off", { audio: false }],
    ["both steps off", { search: false, audio: false }],
  ])("warns with %s", (_, enabled) => {
    expect(cycle(enabled)).toEqual([
      "Search online and Generate from audio wait for each other. Saving will be refused.",
    ]);
  });

  it("ignores what the first enabled step waits for", () => {
    expect(cycle({ existing: false })).toEqual([]);
  });
});

describe("file name examples", () => {
  it("names example files in the wanted language", () => {
    expect(afterText(base)).toBe(
      "Save as Movie.es.srt (downloaded), Movie.Translated.es.srt (translated) or Movie.Whisper.en.srt (generated, named after the audio language).",
    );
  });
});
