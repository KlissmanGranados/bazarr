import {
  buildLanguageSummary,
  effectiveOrder,
  FlowConfig,
  normalizeOrder,
  validateFlow,
} from "./flow";

const base: FlowConfig = {
  order: ["existing", "search", "translate", "audio"],
  enabled: { existing: true, search: true, translate: true, audio: true },
  waitFor: { existing: [], search: [], translate: [], audio: [] },
  syncEnabled: true,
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

describe("buildLanguageSummary", () => {
  it("lists one sentence per enabled step", () => {
    const lines = buildLanguageSummary(base, base.wantedLanguages[0]);

    expect(lines).toEqual([
      "Look on disk and embedded subtitles.",
      "Search 2 providers (minimum score 90% for episodes, 70% for movies).",
      "Translate from English with Gemini → Google Translate.",
      "Generate from audio with Whisper at http://asr:9000.",
    ]);
  });

  it("mentions equivalences, auto sources and omits disabled steps", () => {
    const lines = buildLanguageSummary(
      {
        ...base,
        embeddedEnabled: false,
        languageEquals: ["spl:spa"],
        providers: [],
        pairs: ["auto:es", "fr:es"],
        enabled: audioOff,
      },
      base.wantedLanguages[0],
    );

    expect(lines[0]).toBe(
      "Look on disk only, counting 1 language equivalence as the same language.",
    );
    expect(lines[1]).toBe("Search online: skipped, no provider is enabled.");
    expect(lines[2]).toBe(
      "Translate from French, or from any language already on disk, with Gemini → Google Translate.",
    );
    expect(lines).toHaveLength(3);
  });

  it("names Groq and the local fallback in the audio line", () => {
    const groq = { ...base, whisperEngine: "groq" as const };
    const lang = base.wantedLanguages[0];
    expect(buildLanguageSummary(groq, lang)[3]).toBe(
      "Generate from audio with Groq (whisper-large-v3-turbo), falling back to Whisper at http://asr:9000.",
    );
    expect(
      buildLanguageSummary({ ...groq, whisperEndpoint: "" }, lang)[3],
    ).toBe("Generate from audio with Groq (whisper-large-v3-turbo).");
  });

  it("names Antigravity and does not ask for an endpoint", () => {
    const antigravity = {
      ...base,
      whisperEngine: "antigravity" as const,
      whisperEndpoint: "",
    };
    expect(buildLanguageSummary(antigravity, base.wantedLanguages[0])[3]).toBe(
      "Generate from audio with Antigravity (gemini-helium-medium).",
    );
    expect(messages(antigravity)).toEqual([]);
  });

  it("skips translation when no pair targets the language", () => {
    const lines = buildLanguageSummary(
      { ...base, pairs: ["en:fr"] },
      base.wantedLanguages[0],
    );

    expect(lines[2]).toBe("Translate: skipped, no pair targets Spanish.");
  });
});

describe("effectiveOrder", () => {
  it("drops unknown steps and appends the missing ones", () => {
    expect(normalizeOrder(["audio", "nope", "audio"])).toEqual([
      "audio",
      "existing",
      "search",
      "translate",
    ]);
  });

  it("runs a step after the enabled steps it waits for", () => {
    expect(
      effectiveOrder({
        ...base,
        waitFor: { ...base.waitFor, search: ["translate"] },
      }),
    ).toEqual(["existing", "translate", "search", "audio"]);
  });

  it("ignores what the first enabled step waits for", () => {
    expect(
      effectiveOrder({
        ...base,
        waitFor: { ...base.waitFor, existing: ["audio"] },
      }),
    ).toEqual(["existing", "search", "translate", "audio"]);
  });

  it("keeps the configured order for steps in a cycle", () => {
    expect(
      effectiveOrder({
        ...base,
        waitFor: {
          ...base.waitFor,
          search: ["translate"],
          translate: ["search"],
        },
      }),
    ).toEqual(["existing", "audio", "search", "translate"]);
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
    ).toEqual([]);
  });

  it("names every step of a longer circle", () => {
    expect(
      messages({
        ...base,
        waitFor: {
          ...base.waitFor,
          search: ["translate"],
          translate: ["audio"],
          audio: ["search"],
        },
      }),
    ).toEqual([
      "Search online, Translate and Generate from audio wait for each other in a circle. Saving will be refused.",
    ]);
  });

  it("warns when every source is auto", () => {
    const warnings = messages({ ...base, pairs: ["auto:es"] });

    expect(warnings).toContain(
      "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
    );
  });
});
