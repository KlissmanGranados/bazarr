import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Button,
  Divider,
  LoadingOverlay,
  Stack,
  Switch,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { showNotification } from "@mantine/notifications";
import { isObject } from "lodash";
import { useSubtitleAction, useSystemSettings } from "@/apis/hooks";
import { Selector } from "@/components/inputs";
import { msg } from "@/i18n";
import { useModals, withModal } from "@/modules/modals";
import { notification } from "@/modules/task";
import {
  normalizeTranslatorKey,
  resolveTranslatorChain,
} from "@/pages/Settings/Providers/options";
import { toPython, useSelectorOptions } from "@/utilities";
import FormUtils from "@/utilities/form";
import { useEnabledLanguages } from "@/utilities/languages";

const translations = {
  af: "afrikaans",
  sq: "albanian",
  am: "amharic",
  ar: "arabic",
  hy: "armenian",
  az: "azerbaijani",
  eu: "basque",
  be: "belarusian",
  bn: "bengali",
  bs: "bosnian",
  bg: "bulgarian",
  ca: "catalan",
  ceb: "cebuano",
  ny: "chichewa",
  zh: "chinese (simplified)",
  zt: "chinese (traditional)",
  co: "corsican",
  hr: "croatian",
  cs: "czech",
  da: "danish",
  nl: "dutch",
  en: "english",
  eo: "esperanto",
  et: "estonian",
  tl: "filipino",
  fi: "finnish",
  fr: "french",
  fy: "frisian",
  gl: "galician",
  ka: "georgian",
  de: "german",
  el: "greek",
  gu: "gujarati",
  ht: "haitian creole",
  ha: "hausa",
  haw: "hawaiian",
  iw: "hebrew",
  hi: "hindi",
  hmn: "hmong",
  hu: "hungarian",
  is: "icelandic",
  ig: "igbo",
  id: "indonesian",
  ga: "irish",
  it: "italian",
  ja: "japanese",
  jw: "javanese",
  kn: "kannada",
  kk: "kazakh",
  km: "khmer",
  ko: "korean",
  ku: "kurdish (kurmanji)",
  ky: "kyrgyz",
  lo: "lao",
  la: "latin",
  lv: "latvian",
  lt: "lithuanian",
  lb: "luxembourgish",
  mk: "macedonian",
  mg: "malagasy",
  ms: "malay",
  ml: "malayalam",
  mt: "maltese",
  mi: "maori",
  mr: "marathi",
  mn: "mongolian",
  my: "myanmar (burmese)",
  ne: "nepali",
  no: "norwegian",
  ps: "pashto",
  fa: "persian",
  pl: "polish",
  pt: "portuguese",
  pa: "punjabi",
  ro: "romanian",
  ru: "russian",
  sm: "samoan",
  gd: "scots gaelic",
  sr: "serbian",
  st: "sesotho",
  sn: "shona",
  sd: "sindhi",
  si: "sinhala",
  sk: "slovak",
  sl: "slovenian",
  so: "somali",
  es: "spanish",
  su: "sundanese",
  sw: "swahili",
  sv: "swedish",
  tg: "tajik",
  ta: "tamil",
  te: "telugu",
  th: "thai",
  tr: "turkish",
  uk: "ukrainian",
  ur: "urdu",
  uz: "uzbek",
  vi: "vietnamese",
  cy: "welsh",
  xh: "xhosa",
  yi: "yiddish",
  yo: "yoruba",
  zu: "zulu",
  fil: "Filipino",
  he: "Hebrew",
};

interface Props {
  selections: FormType.ModifySubtitle[];
  onSubmit?: VoidFunction;
}

interface TranslationConfig {
  service: string;
  model: string;
}

const formatProviderLabel = (
  provider: string,
  geminiModel?: string,
  openaiModel?: string,
  antigravityModel?: string,
): string => {
  switch (provider) {
    case "antigravity":
      return `Antigravity${antigravityModel ? ` (${antigravityModel})` : ""}`;
    case "gemini":
      return `Gemini${geminiModel ? ` (${geminiModel})` : ""}`;
    case "lingarr":
      return "Lingarr";
    case "openai_compatible":
      return `OpenAI Compatible${openaiModel ? ` (${openaiModel})` : ""}`;
    case "libretranslate":
      return "LibreTranslate";
    case "google_translate":
    default:
      return "Google Translate";
  }
};

const TranslationForm: FunctionComponent<Props> = ({
  selections,
  onSubmit,
}) => {
  const settings = useSystemSettings();
  const { mutateAsync, isPending } = useSubtitleAction();
  const modals = useModals();
  const { t } = useTranslation();

  const { data: languages } = useEnabledLanguages();

  const form = useForm({
    initialValues: {
      language: null as Language.Info | null,
      originalFormat: true,
    },
    validate: {
      language: FormUtils.validation(isObject, t("Please select a language")),
    },
  });

  const translatorType = settings?.data?.translator?.translator_type;
  const configuredFallbacks = settings?.data?.translator?.fallback_translators;

  const translatorChain = useMemo(
    () => resolveTranslatorChain(translatorType, configuredFallbacks),
    [translatorType, configuredFallbacks],
  );

  const isGoogleOnly = translatorChain.every(
    (provider) => provider === "google_translate",
  );

  const available = useMemo(() => {
    // Only filter by Google Translate supported map when no non-Google fallback exists
    if (isGoogleOnly) {
      return languages.filter((v) => v.code2 in translations);
    }
    // For other translators or mixed chains, return all enabled languages
    return languages;
  }, [languages, isGoogleOnly]);

  const options = useSelectorOptions(
    available,
    (v) => v.name,
    (v) => v.code2,
  );

  const getTranslationConfig = (
    settings: ReturnType<typeof useSystemSettings>,
  ): TranslationConfig => {
    const translatorType = normalizeTranslatorKey(
      settings?.data?.translator?.translator_type,
    );
    const defaultConfig: TranslationConfig = {
      service: "Google Translate",
      model: "",
    };

    switch (translatorType) {
      case "antigravity": {
        const antigravityModel = settings?.data?.translator?.antigravity_model;
        return {
          ...defaultConfig,
          service: "Antigravity",
          model: antigravityModel ? ` (${antigravityModel})` : "",
        };
      }
      case "gemini":
        return {
          ...defaultConfig,
          service: "Gemini",
          model: ` (${settings?.data?.translator?.gemini_model || ""})`,
        };
      case "lingarr":
        return {
          ...defaultConfig,
          service: "Lingarr",
        };
      case "openai_compatible": {
        const openaiModel = settings?.data?.translator?.openai_model;
        return {
          ...defaultConfig,
          service: "OpenAI Compatible",
          model: openaiModel ? ` (${openaiModel})` : "",
        };
      }
      case "libretranslate":
        return {
          ...defaultConfig,
          service: "LibreTranslate",
        };
      default:
        return defaultConfig;
    }
  };

  // In the component, replace lines 167-185 with:
  const config = getTranslationConfig(settings);
  const translatorService = config.service;
  const translatorModel = config.model;

  return (
    <form
      onSubmit={form.onSubmit(async ({ language, originalFormat }) => {
        if (language) {
          try {
            await Promise.all(
              selections.map((s) =>
                mutateAsync({
                  action: "translate",
                  form: {
                    ...s,
                    language: language.code2,
                    originalFormat: toPython(originalFormat),
                  },
                }),
              ),
            );
            showNotification(
              notification.info(
                t("Translation started"),
                t("{{total}} subtitle(s) submitted for translation", {
                  total: selections.length,
                }),
              ),
            );
            onSubmit?.();
            modals.closeSelf();
          } catch {
            showNotification(
              notification.error(
                t("Translation failed"),
                t("An error occurred while translating subtitles"),
              ),
            );
          }
        }
      })}
    >
      <Stack pos="relative">
        <LoadingOverlay visible={isPending} />
        <Alert>
          <div>
            {t("{{service}} will be used.", {
              service: `${translatorService}${translatorModel}`,
            })}
          </div>
          {translatorChain.length > 1 && (
            <div>
              {t("Fallback order: {{chain}}", {
                chain: translatorChain
                  .slice(1)
                  .map((provider) =>
                    formatProviderLabel(
                      provider,
                      settings?.data?.translator?.gemini_model,
                      settings?.data?.translator?.openai_model,
                      settings?.data?.translator?.antigravity_model,
                    ),
                  )
                  .join(" -> "),
              })}
            </div>
          )}
          <div>
            {t(
              "You can choose the translation service in Settings → Subtitle flow → Translate.",
            )}
          </div>
        </Alert>
        {isGoogleOnly && (
          <Alert variant="outline">
            {t(
              "Enabled languages not listed here are unsupported by {{service}}.",
              {
                service: translatorService,
              },
            )}
          </Alert>
        )}
        <Selector {...options} {...form.getInputProps("language")}></Selector>
        <Switch
          label={t("Preserve original format")}
          description={t(
            "Keep the source subtitle format (e.g. .ass, .vtt) instead of converting to .srt.",
          )}
          {...form.getInputProps("originalFormat", { type: "checkbox" })}
        ></Switch>
        <Divider></Divider>
        <Button type="submit" loading={isPending}>
          {t("Start")}
        </Button>
      </Stack>
    </form>
  );
};

export const TranslationModal = withModal(TranslationForm, "translation-tool", {
  title: msg("Translate Subtitle(s)"),
});

export default TranslationForm;
