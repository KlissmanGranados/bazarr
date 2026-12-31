import {
  afterText,
  audioIntro,
  buildLanguageSummary,
  effectiveOrder,
  FlowConfig,
  flowGroups,
  normalizeOrder,
  shapeOf,
  sourcePlaces,
  translateIntro,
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
  audioEngines: ["local"],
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

  it("names the engines that can run, in order", () => {
    const line = (config: Partial<FlowConfig>) =>
      buildLanguageSummary({ ...base, ...config }, spanish).obtain[3];
    const audioEngines = ["groq", "local", "antigravity"];

    expect(line({ audioEngines, groqApiKey: "k" })).toBe(
      "Generate from audio with Groq (whisper-large-v3-turbo) → Whisper at http://asr:9000 → Antigravity (gemini-helium-medium).",
    );
    expect(line({ audioEngines, whisperEndpoint: "" })).toBe(
      "Generate from audio with Antigravity (gemini-helium-medium).",
    );
    expect(line({ whisperEndpoint: "" })).toBe(
      "Generate from audio: skipped, no engine is ready.",
    );
  });

  it("translates any language already on disk when none is chosen", () => {
    const summary = buildLanguageSummary(
      { ...base, pairs: ["en:fr"] },
      spanish,
    );

    expect(summary.obtain[2]).toMatch(
      /accepting any language already on disk to translate from/,
    );
    expect(summary.process[1]).toMatch(
      /^Translate into Spanish from any language already on disk with/,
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

  it("warns about each audio engine missing its settings", () => {
    expect(
      messages({
        ...base,
        audioEngines: ["groq", "local", "antigravity"],
        whisperEndpoint: " ",
      }),
    ).toEqual([
      "Groq is in the list but has no API key, so it is skipped.",
      "Local Whisper is in the list but has no endpoint, so it is skipped.",
    ]);
  });

  it("warns when no audio engine is left", () => {
    expect(messages({ ...base, whisperEndpoint: "" })).toEqual([
      "Local Whisper is in the list but has no endpoint, so it is skipped.",
      "No audio engine is ready. Generating from audio will be skipped.",
    ]);
  });

  it("does not warn about audio engines when the step is off", () => {
    expect(
      messages({ ...base, enabled: audioOff, audioEngines: ["groq"] }),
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

  it.each([[["auto:es"]], [[]], [["en:fr"]]])(
    "warns that no other language is searched online with %j",
    (pairs) => {
      expect(messages({ ...base, pairs })).toEqual([
        "Online search will not look for other languages to translate from. Choose them in Translate to search them too.",
      ]);
    },
  );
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

describe("the line that explains a step", () => {
  it("leaves out the audio engines that cannot run", () => {
    expect(audioIntro({ ...base, audioEngines: ["groq", "local"] })).toBe(
      "When the steps before it find no subtitle, Local Whisper writes down what is said in the video.",
    );
    expect(audioIntro({ ...base, whisperEndpoint: "" })).toBe(
      "No audio engine is ready. Generating from audio will be skipped.",
    );
  });

  it.each([
    [true, true, "Looked for on disk, inside the video and online"],
    [
      true,
      false,
      "Looked for on disk and inside the video. Search online is off.",
    ],
    [false, true, "Looked for online. Existing subtitles is off."],
    [false, false, "Not used: Existing subtitles and Search online are off"],
  ])("says where a source is looked for (%s, %s)", (existing, search, text) => {
    const enabled = { ...base.enabled, existing, search };
    expect(sourcePlaces({ ...base, enabled }, "en")).toBe(text);
    expect(sourcePlaces({ ...base, enabled }, "auto")).toBe(
      existing
        ? "Only if you already have it: on disk or inside the video"
        : "Not used: Existing subtitles is off",
    );
  });

  it("names the first service, its backups and the languages", () => {
    expect(translateIntro(base)).toBe(
      "If Spanish is missing, it starts from a subtitle in English. Gemini translates it. If it fails, Google Translate takes over.",
    );
    expect(
      audioIntro({
        ...base,
        audioEngines: ["antigravity", "local", "groq"],
        groqApiKey: "k",
      }),
    ).toBe(
      "When the steps before it find no subtitle, Antigravity writes down what is said in the video. If it fails, these take over in order: Local Whisper and Groq.",
    );
    expect(audioIntro(base)).toBe(
      "When the steps before it find no subtitle, Local Whisper writes down what is said in the video.",
    );
  });
});
