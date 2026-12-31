import { useMemo } from "react";
import { useLanguages } from "@/apis/hooks";
import { useLatestProfiles } from "@/pages/Settings/Languages/useLatestLanguages";
import {
  resolveTranslatorChain,
  translatorOption,
} from "@/pages/Settings/Providers/options";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import {
  SubzeroColorModification,
  SubzeroModification,
} from "@/pages/Settings/utilities/modifications";
import {
  FlowConfig,
  FlowGroup,
  flowGroups,
  FlowStep,
  flowSteps,
  groupOf,
  normalizeDependencies,
  normalizeOrder,
  WantedLanguage,
} from "./flow";
import { useFlowSettings } from "./useFlowSettings";

const translatorLabels = Object.fromEntries(
  translatorOption.map((option) => [option.value, option.label]),
);

const modificationIds = [
  "remove_HI",
  "remove_tags",
  "emoji",
  "OCR_fixes",
  "common",
  "fix_uppercase",
  "reverse_rtl",
] as const;

// Each modification is staged under its own key by the editor of the Fixes step.
const modificationOptions = modificationIds.map((id) => ({
  key: `subzero-${id}`,
  options: { onLoaded: SubzeroModification(id) },
}));
const colorModification = { onLoaded: SubzeroColorModification };

const useModifications = (): string[] => {
  // A fixed list, so the hooks run in the same order on every render.
  const selected = modificationOptions.filter(({ key, options }) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    Boolean(useSettingValue<boolean>(key, options)),
  );
  const color = useSettingValue<string>("subzero-color", colorModification);
  const ids = selected.map(({ key }) => key);
  return color ? [...ids, color] : ids;
};

/**
 * Snapshot of the flow-related settings, read from the staged values so the
 * summary and the warnings update before the user saves.
 */
export const useFlowConfig = (): FlowConfig => {
  const { data: languages } = useLanguages();
  const profiles = useLatestProfiles();

  const flow = useFlowSettings();
  const fixes = useModifications();
  const commandEnabled =
    useSettingValue<boolean>("settings-general-use_postprocessing") ?? false;
  const useSyncThreshold = useSettingValue<boolean>(
    "settings-subsync-use_subsync_threshold",
  );
  const syncThreshold = useSettingValue<number>(
    "settings-subsync-subsync_threshold",
  );
  const useSyncMovieThreshold = useSettingValue<boolean>(
    "settings-subsync-use_subsync_movie_threshold",
  );
  const syncMovieThreshold = useSettingValue<number>(
    "settings-subsync-subsync_movie_threshold",
  );
  const importEnabled =
    useSettingValue<boolean>("settings-flow-run_on_import") ?? true;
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
  const audioEngines = useSettingValue<string[]>("settings-whisperai-engines");
  const antigravityModel =
    useSettingValue<string>("settings-whisperai-antigravity_model") ?? "";
  const groqApiKey =
    useSettingValue<string>("settings-whisperai-groq_api_key") ?? "";
  const groqModel =
    useSettingValue<string>("settings-whisperai-groq_model") ?? "";
  const geminiKeys = useSettingValue<string[]>(
    "settings-translator-gemini_keys",
  );
  const geminiModel = useSettingValue<string>(
    "settings-translator-gemini_model",
  );
  const antigravityTranslationModel = useSettingValue<string>(
    "settings-translator-antigravity_model",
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

  const orderOf = (group: FlowGroup) =>
    normalizeOrder(flow.order[group].value, flowGroups[group]);
  const perStep = <T>(value: (step: FlowStep) => T) =>
    Object.fromEntries(flowSteps.map((step) => [step, value(step)])) as Record<
      FlowStep,
      T
    >;

  return {
    order: { obtain: orderOf("obtain"), process: orderOf("process") },
    enabled: perStep((step) => flow.enabled[step].value),
    waitFor: perStep((step) =>
      normalizeDependencies(
        flow.waitFor[step].value,
        flowGroups[groupOf(step)],
      ),
    ),
    fixes,
    commandEnabled,
    syncThreshold: useSyncThreshold ? (syncThreshold ?? 0) : null,
    syncMovieThreshold: useSyncMovieThreshold
      ? (syncMovieThreshold ?? 0)
      : null,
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
      gemini_model: geminiModel,
      antigravity_model: antigravityTranslationModel,
      lingarr_url: lingarrUrl,
      openai_base_url: openaiBaseUrl,
      openai_model: openaiModel,
      libretranslate_url: libreUrl,
    },
    whisperEndpoint,
    audioEngines: audioEngines?.length ? [...audioEngines] : ["local"],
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
