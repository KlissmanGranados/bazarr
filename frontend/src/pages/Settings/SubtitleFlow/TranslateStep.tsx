import { FunctionComponent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Text as MantineText } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useOpenAICompatibleTranslatorTestMutation } from "@/apis/hooks";
import { useTranslatedOptions } from "@/i18n";
import {
  Check,
  Chips,
  CollapseBox,
  Message,
  Number,
  Password,
  Section,
  Selector,
  Slider,
  Text,
  UnitSuffix,
} from "@/pages/Settings/components";
import {
  antigravityModelOptions,
  optionLabel,
  postTranslationModeOptions,
  translatorOption,
} from "@/pages/Settings/Providers/options";
import AutomaticTranslationSection from "@/pages/Settings/Providers/Translation";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import { CommandVariables } from "./CommandVariables";
import { missingTranslatorSettings, translateIntro } from "./flow";
import { ServiceList } from "./ServiceList";
import { TranslationSources } from "./TranslationSources";
import { useFlowConfig } from "./useFlowConfig";
import { useStaged } from "./useFlowSettings";

const GlobalPostProcessingNote: FunctionComponent = () => {
  const { t } = useTranslation();
  const globalPostProcessingCmd = useSettingValue<string>(
    "settings-general-postprocessing_cmd",
  );

  return (
    <Message>
      {globalPostProcessingCmd
        ? t(
            "Reuses the global command configured under Subtitle flow → After saving → Custom post-processing ({{command}}).",
            { command: globalPostProcessingCmd },
          )
        : t(
            "Reuses the global command configured under Subtitle flow → After saving → Custom post-processing (currently empty).",
          )}
    </Message>
  );
};

const OpenAICompatibleTestButton: FunctionComponent = () => {
  const { t } = useTranslation();
  const testTranslator = useOpenAICompatibleTranslatorTestMutation();
  const baseUrl = useSettingValue<string>(
    "settings-translator-openai_base_url",
  );
  const model = useSettingValue<string>("settings-translator-openai_model");
  const apiKey = useSettingValue<string>("settings-translator-openai_api_key");
  const timeout = useSettingValue<number>("settings-translator-openai_timeout");

  const testConnection = async () => {
    if (!baseUrl?.trim() || !model?.trim()) {
      return;
    }

    try {
      const result = await testTranslator.mutateAsync({
        baseUrl,
        model,
        apiKey: apiKey ?? "",
        timeout: timeout ?? 180,
      });
      notifications.show({
        title: result.success
          ? t("Connection successful")
          : t("Connection failed"),
        message: result.message,
        color: result.success ? "success" : "danger",
      });
    } catch {
      notifications.show({
        title: t("Connection test failed"),
        message: t("Could not test the OpenAI-compatible endpoint"),
        color: "danger",
      });
    }
  };

  return (
    <>
      <Button
        type="button"
        disabled={!baseUrl?.trim() || !model?.trim()}
        loading={testTranslator.isPending}
        onClick={testConnection}
      >
        {t("Test Connection")}
      </Button>
      <Message>
        {t(
          "Use the OpenAI API root (for example, http://127.0.0.1:11434/v1). A bare host is also treated as the /v1 API root. The test sends one English-to- French translation using the current values without saving them.",
        )}
      </Message>
    </>
  );
};

const GeminiSettings: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <>
      <Text
        label={t("Gemini model")}
        settingKey="settings-translator-gemini_model"
      />
      <Number
        label={t("Gemini batch size")}
        settingKey="settings-translator-gemini_batch_size"
        min={1}
      />
      <Message>
        {t(
          "Number of subtitle lines sent in each Gemini request. Higher values reduce the number of API calls and can speed up translation, but may increase timeout or response-size errors. Start with 300 (default), then lower it if requests fail or raise it gradually if your model handles larger batches reliably.",
        )}
      </Message>
      <Chips
        label={t("Gemini API keys")}
        settingKey="settings-translator-gemini_keys"
        sanitizeFn={(values) => {
          const uniqueKeys = new Set(
            (values ?? []).map((value) => value.trim()).filter(Boolean),
          );
          return Array.from(uniqueKeys);
        }}
      ></Chips>
      <Message>
        {t(
          "You can generate keys here: https://aistudio.google.com/apikey. Add as many keys as needed; Bazarr rotates across available keys.",
        )}
      </Message>
    </>
  );
};

const LingarrSettings: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <>
      <Text
        label={t("Lingarr endpoint")}
        settingKey="settings-translator-lingarr_url"
      />
      <Message>
        {t("Base URL of Lingarr (e.g., http://localhost:9876)")}
      </Message>
      <Text
        label={t("Lingarr API key (optional)")}
        settingKey="settings-translator-lingarr_token"
      />
      <Message>
        {t(
          "Optional API key for authentication. Leave empty if your Lingarr instance doesn't require authentication.",
        )}
      </Message>
      <Number
        label={t("Request timeout")}
        rightSection={<UnitSuffix unit="s" />}
        settingKey="settings-translator-lingarr_timeout"
        min={1}
      />
      <Message>
        {t(
          "Maximum time Bazarr waits for Lingarr to translate a whole subtitle file. Increase it for slow models; the default is 1920 (32 minutes).",
        )}
      </Message>
    </>
  );
};

const OpenAISettings: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <>
      <Text
        label={t("OpenAI-compatible base URL")}
        placeholder="https://opencode.ai/inference/openai/v1"
        settingKey="settings-translator-openai_base_url"
      />
      <Message>
        {t(
          "Endpoint URL compatible with OpenAI Chat Completions, e.g. OpenCode Zen (https://opencode.ai/inference/openai/v1 or https://opencode.ai/zen/v1), DeepSeek (https://api.deepseek.com/v1), OpenRouter, or Ollama. A bare host is also treated as the /v1 API root and /chat/completions is appended automatically if omitted.",
        )}
      </Message>
      <Password
        label={t("OpenAI-compatible API key")}
        settingKey="settings-translator-openai_api_key"
      />
      <Message>
        {t(
          "Optional API key sent as Authorization Bearer token for hosted endpoints (never logged). Leave empty for unauthenticated local servers like Ollama.",
        )}
      </Message>
      <Text
        label={t("OpenAI-compatible model")}
        placeholder="deepseek-v4.1-flash-free"
        settingKey="settings-translator-openai_model"
      />
      <Message>
        {t(
          "Editable model identifier, e.g. deepseek-v4.1-flash-free (OpenCode Zen) or deepseek-chat (DeepSeek).",
        )}
      </Message>
      <Number
        label={t("OpenAI-compatible batch size")}
        settingKey="settings-translator-openai_batch_size"
        min={1}
      />
      <Message>
        {t(
          "Number of subtitle lines sent per completion request (default 12).",
        )}
      </Message>
      <Number
        label={t("Request timeout")}
        rightSection={<UnitSuffix unit="s" />}
        settingKey="settings-translator-openai_timeout"
        min={1}
      />
      <OpenAICompatibleTestButton />
    </>
  );
};

const LibreTranslateSettings: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <>
      <Text
        label={t("LibreTranslate URL")}
        placeholder="http://libretranslate:5000"
        settingKey="settings-translator-libretranslate_url"
      />
      <Message>
        {t(
          "Base URL of your LibreTranslate instance (e.g. http://libretranslate:5000 or http://localhost:5000). Calls /languages and /translate directly with native batching.",
        )}
      </Message>
      <Password
        label={t("LibreTranslate API key (optional)")}
        settingKey="settings-translator-libretranslate_api_key"
      />
      <Message>
        {t(
          "Optional API key for LibreTranslate instances with authentication enabled. Leave empty for self-hosted instances without auth (never logged).",
        )}
      </Message>
      <Number
        label={t("LibreTranslate batch size")}
        settingKey="settings-translator-libretranslate_batch_size"
        min={1}
      />
      <Message>
        {t(
          "Number of subtitle lines sent per native /translate batch request (default 50).",
        )}
      </Message>
    </>
  );
};

const AntigravitySettings: FunctionComponent = () => {
  const { t } = useTranslation();
  return (
    <>
      <Selector
        label={t("Antigravity translation model")}
        settingKey="settings-translator-antigravity_model"
        options={antigravityModelOptions}
      />
      <Message>
        {t(
          "Translates with natural phrasing, using the previous lines as context. Subtitles are sent to Google and use the quota of your Antigravity account. Sign in once with: docker exec -it bazarr agy login --no-browser",
        )}
      </Message>
      <Number
        label={t("Antigravity batch size")}
        settingKey="settings-translator-antigravity_batch_size"
        min={1}
        max={500}
      />
      <Message>
        {t("Number of subtitle lines sent per request (default 150).")}
      </Message>
    </>
  );
};

const GoogleSettings: FunctionComponent = () => {
  const { t } = useTranslation();
  return <Message>{t("No account or settings needed")}</Message>;
};

const settingsOf: Record<string, FunctionComponent> = {
  google_translate: GoogleSettings,
  gemini: GeminiSettings,
  lingarr: LingarrSettings,
  openai_compatible: OpenAISettings,
  libretranslate: LibreTranslateSettings,
  antigravity: AntigravitySettings,
};

const TranslatorList: FunctionComponent = () => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const primary = useStaged(
    "settings-translator-translator_type",
    "google_translate",
  );
  const backups = useStaged<string[]>(
    "settings-translator-fallback_translators",
    [],
  );
  const setting = (key: string) =>
    String(config.translatorSettings[key] ?? "").trim();

  const details: Record<string, string> = {
    google_translate: t("No account or settings needed"),
    gemini: setting("gemini_model"),
    lingarr: setting("lingarr_url"),
    openai_compatible: [setting("openai_model"), setting("openai_base_url")]
      .filter(Boolean)
      .join(", "),
    libretranslate: setting("libretranslate_url"),
    antigravity: optionLabel(
      antigravityModelOptions,
      setting("antigravity_model"),
    ),
  };

  const services = translatorOption.map(({ value, label }) => {
    const Settings = settingsOf[value];
    return {
      id: value,
      name: t(label),
      detail: details[value],
      missing: missingTranslatorSettings(config, value),
      settings: <Settings />,
    };
  });

  return (
    <ServiceList
      kind="translator"
      services={services}
      order={config.translatorChain}
      onChange={([first, ...rest]) => {
        primary.update(first);
        backups.update(rest);
      }}
      whenAllFail={t(
        "The subtitle stays missing and is tried again on the next search.",
      )}
      failures={[
        t("The service does not answer or takes too long."),
        t("Its quota is used up, or it gets too many requests."),
        t("A required setting is missing or wrong."),
        t("The translation comes back incomplete."),
      ]}
    />
  );
};

export const TranslateStep: FunctionComponent<{ waitFor?: ReactNode }> = ({
  waitFor,
}) => {
  const { t } = useTranslation();
  const config = useFlowConfig();
  const commandSources = useTranslatedOptions(postTranslationModeOptions);
  return (
    <>
      <MantineText size="sm">{translateIntro(config)}</MantineText>
      <Section header={t("From which languages")}>
        <Message>{t("The first one found is used.")}</Message>
        <TranslationSources />
        <Message>
          {t(
            "A subtitle generated from audio is always translated, whatever this list says.",
          )}
        </Message>
      </Section>
      <Section header={t("Who translates")}>
        <Message>
          {t(
            "Every subtitle starts with the first one. If it fails, the next one translates the whole file again.",
          )}
        </Message>
        <TranslatorList />
      </Section>
      <Section header={t("More settings")} collapsible defaultCollapsed>
        {waitFor}
        <Slider
          label={t("Score for translated subtitles")}
          suffix="%"
          settingKey="settings-translator-default_score"
        ></Slider>
        <Message>
          {t(
            "Score given to translated subtitles, from 0% to 100%. It is compared with the minimum scores in Search online.",
          )}
        </Message>
        <Check
          label={t("Add translation info at the beginning")}
          settingKey="settings-translator-translator_info"
        ></Check>
        <MantineText size="sm" fw={500} mt="xs">
          {t("After translating")}
        </MantineText>
        <Check
          label={t("Run command after translation")}
          settingKey="settings-translator-use_postprocessing"
        ></Check>
        <Message>
          {t(
            "Execute a post-processing command after completing any subtitle translation.",
          )}
        </Message>
        <CollapseBox indent settingKey="settings-translator-use_postprocessing">
          <Selector
            label={t("Command source")}
            options={commandSources}
            defaultValue="global"
            settingKey="settings-translator-postprocessing_mode"
          ></Selector>
          <CollapseBox
            settingKey="settings-translator-postprocessing_mode"
            on={(val) => !val || val === "global"}
          >
            <GlobalPostProcessingNote />
          </CollapseBox>
          <CollapseBox
            settingKey="settings-translator-postprocessing_mode"
            on={(val) => val === "custom"}
          >
            <Text
              label={t("Command after translation")}
              settingKey="settings-translator-postprocessing_cmd"
            ></Text>
            <Message>
              {t(
                "Command to run after translation completes. Supports the same placeholders and BAZARR_* environment variables as standard Custom Post-Processing.",
              )}
            </Message>
            <CommandVariables />
          </CollapseBox>
        </CollapseBox>
        <AutomaticTranslationSection />
      </Section>
    </>
  );
};
