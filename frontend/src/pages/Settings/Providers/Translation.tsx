import { FunctionComponent } from "react";
import { Code, Table } from "@mantine/core";
import {
  Check,
  Chips,
  CollapseBox,
  Layout,
  Message,
  Number,
  Password,
  Section,
  Selector,
  Slider,
  Text,
} from "@/pages/Settings/components";
import { commandOptions } from "@/pages/Settings/SubtitleProcessing/options";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import AutoTranslatePairs from "./AutoTranslatePairs";
import {
  normalizeTranslatorKey,
  postTranslationModeOptions,
  translatorOption,
} from "./options";
import TranslatorFallbacks from "./TranslatorFallbacks";

const postTranslationCommandOptionElements = commandOptions.map((op, idx) => (
  <tr key={idx}>
    <td>
      <Code>{op.option}</Code>
    </td>
    <td>{op.description}</td>
  </tr>
));

const GlobalPostProcessingNote: FunctionComponent = () => {
  const globalPostProcessingCmd = useSettingValue<string>(
    "settings-general-postprocessing_cmd",
  );

  return (
    <Message>
      Reuses the global command configured under Settings → Subtitles → Custom
      Post-Processing
      {globalPostProcessingCmd
        ? ` (${globalPostProcessingCmd})`
        : " (currently empty)"}
      .
    </Message>
  );
};

const ProviderConfigSection: FunctionComponent<{
  provider: string;
  children: React.ReactNode;
}> = ({ provider, children }) => {
  const rawPrimary = useSettingValue<string>(
    "settings-translator-translator_type",
    { defaultValue: "google_translate" },
  );
  const rawFallbacks = useSettingValue<string[]>(
    "settings-translator-fallback_translators",
    { defaultValue: [] },
  );

  const primary = normalizeTranslatorKey(rawPrimary) || "google_translate";
  const fallbacks = (rawFallbacks ?? []).map(normalizeTranslatorKey);

  if (primary !== provider && !fallbacks.includes(provider)) {
    return null;
  }

  return <>{children}</>;
};

const SettingsProvidersTranslationView: FunctionComponent = () => {
  return (
    <Layout name="Providers">
      <Section header="Translating">
        <Slider
          label="Score for Translated Episode and Movie Subtitles"
          settingKey="settings-translator-default_score"
        ></Slider>
        <Selector
          label="Translator"
          clearable
          options={translatorOption}
          placeholder="Default translator"
          settingKey="settings-translator-translator_type"
        ></Selector>
        <TranslatorFallbacks />
        <ProviderConfigSection provider="gemini">
          <Text
            label="Gemini model"
            settingKey="settings-translator-gemini_model"
          />
          <Number
            label="Gemini batch size"
            settingKey="settings-translator-gemini_batch_size"
            min={1}
          />
          <Message>
            Number of subtitle lines sent in each Gemini request. Higher values
            reduce the number of API calls and can speed up translation, but may
            increase timeout or response-size errors. Start with 300 (default),
            then lower it if requests fail or raise it gradually if your model
            handles larger batches reliably.
          </Message>
          <Chips
            label="Gemini API keys"
            settingKey="settings-translator-gemini_keys"
            sanitizeFn={(values) => {
              const uniqueKeys = new Set(
                (values ?? []).map((value) => value.trim()).filter(Boolean),
              );
              return Array.from(uniqueKeys);
            }}
          ></Chips>
          <Message>
            You can generate keys here: https://aistudio.google.com/apikey. Add
            as many keys as needed; Bazarr rotates across available keys.
          </Message>
        </ProviderConfigSection>
        <ProviderConfigSection provider="lingarr">
          <Text
            label="Lingarr endpoint"
            settingKey="settings-translator-lingarr_url"
          />
          <Message>Base URL of Lingarr (e.g., http://localhost:9876)</Message>
          <Text
            label="Lingarr API Key (optional)"
            settingKey="settings-translator-lingarr_token"
          />
          <Message>
            Optional API key for authentication. Leave empty if your Lingarr
            instance doesn&apos;t require authentication.
          </Message>
        </ProviderConfigSection>
        <ProviderConfigSection provider="openai_compatible">
          <Text
            label="OpenAI-compatible Base URL"
            placeholder="https://opencode.ai/inference/openai/v1"
            settingKey="settings-translator-openai_base_url"
          />
          <Message>
            Endpoint URL compatible with OpenAI Chat Completions, e.g. OpenCode
            Zen (https://opencode.ai/inference/openai/v1 or
            https://opencode.ai/zen/v1), DeepSeek (https://api.deepseek.com/v1),
            OpenRouter, or Ollama. /chat/completions is appended automatically
            if omitted.
          </Message>
          <Password
            label="OpenAI-compatible API Key"
            settingKey="settings-translator-openai_api_key"
          />
          <Message>
            API key sent as Authorization Bearer token (never logged).
          </Message>
          <Text
            label="OpenAI-compatible Model"
            placeholder="deepseek-v4.1-flash-free"
            settingKey="settings-translator-openai_model"
          />
          <Message>
            Editable model identifier, e.g. deepseek-v4.1-flash-free (OpenCode
            Zen) or deepseek-chat (DeepSeek).
          </Message>
          <Number
            label="OpenAI-compatible Batch Size"
            settingKey="settings-translator-openai_batch_size"
            min={1}
          />
          <Message>
            Number of subtitle lines sent per completion request (default 100).
          </Message>
        </ProviderConfigSection>
        <ProviderConfigSection provider="libretranslate">
          <Text
            label="LibreTranslate URL"
            placeholder="http://libretranslate:5000"
            settingKey="settings-translator-libretranslate_url"
          />
          <Message>
            Base URL of your LibreTranslate instance (e.g.
            http://libretranslate:5000 or http://localhost:5000). Calls
            /languages and /translate directly with native batching.
          </Message>
          <Password
            label="LibreTranslate API Key (optional)"
            settingKey="settings-translator-libretranslate_api_key"
          />
          <Message>
            Optional API key for LibreTranslate instances with authentication
            enabled. Leave empty for self-hosted instances without auth (never
            logged).
          </Message>
          <Number
            label="LibreTranslate Batch Size"
            settingKey="settings-translator-libretranslate_batch_size"
            min={1}
          />
          <Message>
            Number of subtitle lines sent per native /translate batch request
            (default 50).
          </Message>
        </ProviderConfigSection>
        <Check
          label="Add translation info at the beginning"
          settingKey="settings-translator-translator_info"
        ></Check>
      </Section>

      <Section header="Automatic Translation">
        <Check
          label="Enable On-Demand Auto-Translation (Manual / API)"
          settingKey="settings-translator-auto_translate_manual_enabled"
        ></Check>
        <Message>
          Allow running configured language-pair translation manually from the
          UI or via the REST API. Checks external subtitles (.srt/.ass) first,
          then extracts compatible embedded tracks (srt/subrip, ass/ssa) via
          ffmpeg.
        </Message>
        <Check
          label="Auto-Translate on Media Import"
          settingKey="settings-translator-auto_translate_on_import"
        ></Check>
        <Message>
          Automatically trigger translation when Bazarr indexes a newly imported
          episode or movie, if a matching external or embedded source exists and
          the target subtitle is missing.
        </Message>
        <Check
          label="Preserve Original Format"
          settingKey="settings-translator-auto_translate_original_format"
        ></Check>
        <Message>
          Keep the source subtitle format (e.g., .ass, .ssa) instead of always
          writing .srt when supported by the active translator.
        </Message>
        <AutoTranslatePairs />
      </Section>

      <Section header="Post-Translation Processing">
        <Check
          label="Run Post-Translation Command"
          settingKey="settings-translator-use_postprocessing"
        ></Check>
        <Message>
          Execute a post-processing command after completing any subtitle
          translation.
        </Message>
        <CollapseBox indent settingKey="settings-translator-use_postprocessing">
          <Selector
            label="Command Source"
            options={postTranslationModeOptions}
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
              label="Post-Translation Command"
              settingKey="settings-translator-postprocessing_cmd"
            ></Text>
            <Message>
              Command to run after translation completes. Supports the same
              placeholders and BAZARR_* environment variables as standard Custom
              Post-Processing.
            </Message>
            <Table highlightOnHover fs="sm">
              <tbody>{postTranslationCommandOptionElements}</tbody>
            </Table>
          </CollapseBox>
        </CollapseBox>
      </Section>
    </Layout>
  );
};

export default SettingsProvidersTranslationView;
