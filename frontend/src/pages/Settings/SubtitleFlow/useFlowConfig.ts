import { useMemo } from "react";
import { useLanguages } from "@/apis/hooks";
import { useLatestProfiles } from "@/pages/Settings/Languages/useLatestLanguages";
import {
  resolveTranslatorChain,
  translatorOption,
} from "@/pages/Settings/Providers/options";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import {
  FlowConfig,
  normalizeDependencies,
  normalizeOrder,
  WantedLanguage,
} from "./flow";
import { useFlowSettings } from "./useFlowSettings";

const translatorLabels = Object.fromEntries(
  translatorOption.map((option) => [option.value, option.label]),
);

/**
 * Snapshot of the flow-related settings, read from the staged values so the
 * summary and the warnings update before the user saves.
 */
export const useFlowConfig = (): FlowConfig => {
  const { data: languages } = useLanguages();
  const profiles = useLatestProfiles();

  const flow = useFlowSettings();
  const syncEnabled =
    useSettingValue<boolean>("settings-subsync-use_subsync") ?? false;
  const importEnabled =
    useSettingValue<boolean>("settings-translator-auto_translate_on_import") ??
    false;
  const embeddedEnabled =
    useSettingValue<boolean>("settings-general-use_embedded_subs") ?? false;
  const languageEquals =
    useSettingValue<string[]>("settings-general-language_equals") ?? [];
  const providers =
    useSettingValue<string[]>("settings-general-enabled_providers") ?? [];
  const minScore = useSettingValue<number>("settings-general-minimum_score");
  const minScoreMovie = useSettingValue<number>(
    "settings-general-minimum_score_movie",
  );
  const pairs =
    useSettingValue<string[]>("settings-translator-auto_translate_pairs") ?? [];
  const primary = useSettingValue<string>(
    "settings-translator-translator_type",
  );
  const fallbacks = useSettingValue<string[]>(
    "settings-translator-fallback_translators",
  );
  const whisperEndpoint =
    useSettingValue<string>("settings-whisperai-endpoint") ?? "";
  const engine = useSettingValue<string>("settings-whisperai-engine");
  const whisperEngine =
    engine === "groq" || engine === "antigravity" ? engine : "local";
  const antigravityModel =
    useSettingValue<string>("settings-whisperai-antigravity_model") ?? "";
  const groqApiKey =
    useSettingValue<string>("settings-whisperai-groq_api_key") ?? "";
  const groqModel =
    useSettingValue<string>("settings-whisperai-groq_model") ?? "";
  const geminiKeys = useSettingValue<string[]>(
    "settings-translator-gemini_keys",
  );
  const lingarrUrl = useSettingValue<string>("settings-translator-lingarr_url");
  const openaiBaseUrl = useSettingValue<string>(
    "settings-translator-openai_base_url",
  );
  const openaiModel = useSettingValue<string>(
    "settings-translator-openai_model",
  );
  const libreUrl = useSettingValue<string>(
    "settings-translator-libretranslate_url",
  );

  const serieEnabled = useSettingValue<boolean>(
    "settings-general-serie_default_enabled",
  );
  const serieProfile = useSettingValue<number>(
    "settings-general-serie_default_profile",
  );
  const movieEnabled = useSettingValue<boolean>(
    "settings-general-movie_default_enabled",
  );
  const movieProfile = useSettingValue<number>(
    "settings-general-movie_default_profile",
  );

  const languageNames = useMemo(() => {
    const names: Record<string, string> = {};
    (languages ?? []).forEach((lang) => {
      names[lang.code2.toLowerCase()] = lang.name;
    });
    return names;
  }, [languages]);

  const wantedLanguages = useMemo(
    () =>
      wantedFromProfiles(
        profiles,
        [
          serieEnabled ? serieProfile : null,
          movieEnabled ? movieProfile : null,
        ],
        languageNames,
      ),
    [
      profiles,
      serieEnabled,
      serieProfile,
      movieEnabled,
      movieProfile,
      languageNames,
    ],
  );

  return {
    order: normalizeOrder(flow.order.value),
    enabled: {
      existing: flow.enabled.existing.value,
      search: flow.enabled.search.value,
      translate: flow.enabled.translate.value,
      audio: flow.enabled.audio.value,
    },
    waitFor: {
      existing: normalizeDependencies(flow.waitFor.existing.value),
      search: normalizeDependencies(flow.waitFor.search.value),
      translate: normalizeDependencies(flow.waitFor.translate.value),
      audio: normalizeDependencies(flow.waitFor.audio.value),
    },
    syncEnabled,
    importEnabled,
    wantedLanguages,
    embeddedEnabled,
    languageEquals: [...languageEquals],
    providers: [...providers],
    minScore: minScore ?? 0,
    minScoreMovie: minScoreMovie ?? 0,
    pairs: [...pairs],
    languageNames,
    translatorChain: resolveTranslatorChain(primary, fallbacks),
    translatorLabels,
    translatorSettings: {
      gemini_keys: geminiKeys,
      lingarr_url: lingarrUrl,
      openai_base_url: openaiBaseUrl,
      openai_model: openaiModel,
      libretranslate_url: libreUrl,
    },
    whisperEndpoint,
    whisperEngine,
    groqApiKey,
    groqModel,
    antigravityModel,
  };
};

/**
 * Languages wanted by the default profiles; when none is set as default, by
 * every profile.
 */
export const wantedFromProfiles = (
  profiles: readonly Language.Profile[],
  defaultIds: (number | null | undefined)[],
  languageNames: Record<string, string>,
): WantedLanguage[] => {
  const ids = defaultIds.filter((id): id is number => typeof id === "number");
  const selected = profiles.filter((p) => ids.includes(p.profileId));
  const source = selected.length > 0 ? selected : profiles;

  const seen = new Set<string>();
  const wanted: WantedLanguage[] = [];
  source.forEach((profile) => {
    profile.items.forEach((item) => {
      const code = item.language.toLowerCase();
      if (!seen.has(code)) {
        seen.add(code);
        wanted.push({ code, name: languageNames[code] ?? item.language });
      }
    });
  });
  return wanted;
};
