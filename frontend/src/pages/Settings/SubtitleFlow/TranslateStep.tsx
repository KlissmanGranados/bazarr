import { FunctionComponent } from "react";
import { Button, Code, Text as MantineText, Table } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useOpenAICompatibleTranslatorTestMutation } from "@/apis/hooks";
import {
  Check,
  Chips,
  CollapseBox,
  Message,
  Number,
  Password,
  Selector,
  Slider,
  Text,
  UnitSuffix,
} from "@/pages/Settings/components";
import AutoTranslatePairs from "@/pages/Settings/Providers/AutoTranslatePairs";
import {
  antigravityModelOptions,
  normalizeTranslatorKey,
  postTranslationModeOptions,
  translatorOption,
} from "@/pages/Settings/Providers/options";
import TranslatorFallbacks from "@/pages/Settings/Providers/TranslatorFallbacks";
import { commandOptions } from "@/pages/Settings/SubtitleProcessing/options";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";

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

const OpenAICompatibleTestButton: FunctionComponent = () => {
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
        title: result.success ? "Connection successful" : "Connection failed",
        message: result.message,
        color: result.success ? "success" : "danger",
      });
    } catch {
      notifications.show({
        title: "Connection test failed",
        message: "Could not test the OpenAI-compatible endpoint",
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
        Test Connection
      </Button>
      <Message>
        Use the OpenAI API root (for example, http://127.0.0.1:11434/v1). A bare
        host is also treated as the /v1 API root. The test sends one English-to-
        French translation using the current values without saving them.
      </Message>
    </>
  );
};

export const TranslateStep: FunctionComponent = () => {
  return (
    <>
      <MantineText size="sm" fw={500}>
        Sources, in order
      </MantineText>
      <Message>
        Each pair says which language can be translated into which. The subtitle
        flow uses these pairs to decide which languages to search online and to
        translate from; &quot;Auto-detect&quot; only looks at what is already on
        disk or embedded.
      </Message>
      <AutoTranslatePairs />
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
          You can generate keys here: https://aistudio.google.com/apikey. Add as
          many keys as needed; Bazarr rotates across available keys.
        </Message>
      </ProviderConfigSection>
      <ProviderConfigSection provider="lingarr">
        <Text
          label="Lingarr endpoint"
          settingKey="settings-translator-lingarr_url"
        />
        <Message>Base URL of Lingarr (e.g., http://localhost:9876)</Message>
        <Text
          label="Lingarr API key (optional)"
          settingKey="settings-translator-lingarr_token"
        />
        <Message>
          Optional API key for authentication. Leave empty if your Lingarr
          instance doesn&apos;t require authentication.
        </Message>
        <Number
          label="Request timeout"
          rightSection={<UnitSuffix unit="s" />}
          settingKey="settings-translator-lingarr_timeout"
          min={1}
        />
        <Message>
          Maximum time Bazarr waits for Lingarr to translate a whole subtitle
          file. Increase it for slow models; the default is 1920 (32 minutes).
        </Message>
      </ProviderConfigSection>
      <ProviderConfigSection provider="openai_compatible">
        <Text
          label="OpenAI-compatible base URL"
          placeholder="https://opencode.ai/inference/openai/v1"
          settingKey="settings-translator-openai_base_url"
        />
        <Message>
          Endpoint URL compatible with OpenAI Chat Completions, e.g. OpenCode
          Zen (https://opencode.ai/inference/openai/v1 or
          https://opencode.ai/zen/v1), DeepSeek (https://api.deepseek.com/v1),
          OpenRouter, or Ollama. A bare host is also treated as the /v1 API root
          and /chat/completions is appended automatically if omitted.
        </Message>
        <Password
          label="OpenAI-compatible API key"
          settingKey="settings-translator-openai_api_key"
        />
        <Message>
          Optional API key sent as Authorization Bearer token for hosted
          endpoints (never logged). Leave empty for unauthenticated local
          servers like Ollama.
        </Message>
        <Text
          label="OpenAI-compatible model"
          placeholder="deepseek-v4.1-flash-free"
          settingKey="settings-translator-openai_model"
        />
        <Message>
          Editable model identifier, e.g. deepseek-v4.1-flash-free (OpenCode
          Zen) or deepseek-chat (DeepSeek).
        </Message>
        <Number
          label="OpenAI-compatible batch size"
          settingKey="settings-translator-openai_batch_size"
          min={1}
        />
        <Message>
          Number of subtitle lines sent per completion request (default 12).
        </Message>
        <Number
          label="Request timeout"
          rightSection={<UnitSuffix unit="s" />}
          settingKey="settings-translator-openai_timeout"
          min={1}
        />
        <OpenAICompatibleTestButton />
      </ProviderConfigSection>
      <ProviderConfigSection provider="libretranslate">
        <Text
          label="LibreTranslate URL"
          placeholder="http://libretranslate:5000"
          settingKey="settings-translator-libretranslate_url"
        />
        <Message>
          Base URL of your LibreTranslate instance (e.g.
          http://libretranslate:5000 or http://localhost:5000). Calls /languages
          and /translate directly with native batching.
        </Message>
        <Password
          label="LibreTranslate API key (optional)"
          settingKey="settings-translator-libretranslate_api_key"
        />
        <Message>
          Optional API key for LibreTranslate instances with authentication
          enabled. Leave empty for self-hosted instances without auth (never
          logged).
        </Message>
        <Number
          label="LibreTranslate batch size"
          settingKey="settings-translator-libretranslate_batch_size"
          min={1}
        />
        <Message>
          Number of subtitle lines sent per native /translate batch request
          (default 50).
        </Message>
      </ProviderConfigSection>
      <ProviderConfigSection provider="antigravity">
        <Selector
          label="Antigravity translation model"
          settingKey="settings-translator-antigravity_model"
          options={antigravityModelOptions}
        />
        <Message>
          Translates with natural phrasing, using the previous lines as context.
          Subtitles are sent to Google and use the quota of your Antigravity
          account. Sign in once with: docker exec -it bazarr agy login
          --no-browser
        </Message>
        <Number
          label="Antigravity batch size"
          settingKey="settings-translator-antigravity_batch_size"
          min={1}
          max={500}
        />
        <Message>
          Number of subtitle lines sent per request (default 150).
        </Message>
      </ProviderConfigSection>
      <Slider
        label="Score for translated subtitles"
        suffix="%"
        settingKey="settings-translator-default_score"
      ></Slider>
      <Message>
        Score given to translated subtitles, from 0% to 100%. It is compared
        with the minimum scores in Search online.
      </Message>
      <Check
        label="Translate from another language"
        settingKey="settings-translator-translate_fallback_enabled"
      />
      <Message>
        The subtitle flow uses the pairs above. This option applies to the
        classic search: when the requested language is unavailable, download a
        subtitle in another language and translate it.
      </Message>
      <CollapseBox
        settingKey="settings-translator-translate_fallback_enabled"
        on={(val) => val === true}
      >
        <Text
          label="Source language (ISO 639-1)"
          settingKey="settings-translator-translate_fallback_source_language"
        />
        <Message>
          Default: en. Translation uses the selected translator and writes a
          separate target-language subtitle.
        </Message>
      </CollapseBox>
      <Check
        label="Add translation info at the beginning"
        settingKey="settings-translator-translator_info"
      ></Check>
      <MantineText size="sm" fw={500} mt="xs">
        After translating
      </MantineText>
      <Check
        label="Run command after translation"
        settingKey="settings-translator-use_postprocessing"
      ></Check>
      <Message>
        Execute a post-processing command after completing any subtitle
        translation.
      </Message>
      <CollapseBox indent settingKey="settings-translator-use_postprocessing">
        <Selector
          label="Command source"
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
            label="Command after translation"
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
    </>
  );
};
