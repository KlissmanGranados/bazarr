import {
  buildClassicSummary,
  buildLanguageSummary,
  FlowConfig,
  validateFlow,
} from "./flow";

const base: FlowConfig = {
  pipelineEnabled: true,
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
  whisperEnabled: true,
  whisperEndpoint: "http://asr:9000",
  whisperEngine: "local",
  groqApiKey: "",
  groqModel: "whisper-large-v3-turbo",
  antigravityModel: "gemini-helium-medium",
  translateFallbackEnabled: false,
  translateFallbackSource: "en",
};

describe("buildLanguageSummary", () => {
  it("lists the five steps for a wanted language", () => {
    const lines = buildLanguageSummary(base, base.wantedLanguages[0]);

    expect(lines).toEqual([
      "Look on disk and embedded subtitles.",
      "Search 2 providers (minimum score 90% for episodes, 70% for movies).",
      "Translate from English with Gemini → Google Translate.",
      "Generate from audio with Whisper at http://asr:9000.",
      "Save as .es (downloaded), .Translated.es (translated) or .Whisper.<audio language> (generated).",
    ]);
  });

  it("mentions equivalences, auto sources and disabled steps", () => {
    const lines = buildLanguageSummary(
      {
        ...base,
        embeddedEnabled: false,
        languageEquals: ["spl:spa"],
        providers: [],
        pairs: ["auto:es", "fr:es"],
        whisperEnabled: false,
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
    expect(lines[3]).toBe("Generate from audio: skipped, it is turned off.");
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
    expect(validateFlow(antigravity)).toEqual([]);
  });

  it("skips translation when no pair targets the language", () => {
    const lines = buildLanguageSummary(
      { ...base, pairs: ["en:fr"] },
      base.wantedLanguages[0],
    );

    expect(lines[2]).toBe("Translate: skipped, no pair targets Spanish.");
  });
});

describe("buildClassicSummary", () => {
  it("describes the classic behavior", () => {
    const lines = buildClassicSummary({
      ...base,
      pipelineEnabled: false,
      translateFallbackEnabled: true,
    });

    expect(lines).toEqual([
      "Bazarr searches 2 enabled providers for each missing language (minimum score 90% for episodes, 70% for movies).",
      "If the language is unavailable, it downloads a subtitle in English and translates it with Gemini → Google Translate.",
      "Bazarr generates a subtitle from audio when nothing else is found.",
    ]);
  });
});

describe("validateFlow", () => {
  it("returns nothing for a healthy configuration", () => {
    expect(validateFlow(base)).toEqual([]);
  });

  it("warns when Whisper is on without an endpoint", () => {
    const warnings = validateFlow({ ...base, whisperEndpoint: " " });

    expect(warnings).toContain(
      "Local Whisper is selected but has no endpoint. Generating from audio will be skipped.",
    );
  });

  it("warns when Groq is selected without an API key", () => {
    const warnings = validateFlow({
      ...base,
      whisperEngine: "groq",
      groqApiKey: " ",
    });

    expect(warnings).toContain("Groq is selected but has no API key.");
  });

  it("does not warn about the endpoint when Groq has a key", () => {
    const warnings = validateFlow({
      ...base,
      whisperEngine: "groq",
      groqApiKey: "gsk_x",
      whisperEndpoint: "",
    });

    expect(warnings).toEqual([]);
  });

  it("does not warn about Groq when Whisper is off", () => {
    expect(
      validateFlow({ ...base, whisperEnabled: false, whisperEngine: "groq" }),
    ).toEqual([]);
  });

  it("warns about translators missing required settings", () => {
    const warnings = validateFlow({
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
    const warnings = validateFlow({ ...base, pairs: ["en:fr"] });

    expect(warnings).toContain(
      "The subtitle flow is on but no pair translates into Spanish. Add one (for example English → Spanish).",
    );
  });

  it("does not require pairs when the subtitle flow is off", () => {
    expect(
      validateFlow({ ...base, pipelineEnabled: false, pairs: [] }),
    ).toEqual([]);
  });

  it("warns when every source is auto", () => {
    const warnings = validateFlow({ ...base, pairs: ["auto:es"] });

    expect(warnings).toContain(
      "Online search will not look for other languages. Add pairs (pt → es…) to search more languages before generating from audio.",
    );
  });
});
