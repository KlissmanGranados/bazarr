import { FunctionComponent } from "react";
import {
  Check,
  Layout,
  Message,
  MovedToSubtitleFlow,
  Section,
} from "@/pages/Settings/components";

const SettingsProvidersTranslationView: FunctionComponent = () => {
  return (
    <Layout name="Providers">
      <Section header="Translating">
        <MovedToSubtitleFlow
          what="Translator, fallback translators, per-translator settings, translated score and post-translation command"
          step="Translate"
        ></MovedToSubtitleFlow>
      </Section>

      <Section header="Automatic translation">
        <Check
          label="Enable on-demand auto-translation (manual / API)"
          settingKey="settings-translator-auto_translate_manual_enabled"
        ></Check>
        <Message>
          Allow running configured language-pair translation manually from the
          UI or via the REST API. Checks external subtitles (.srt/.ass) first,
          then extracts compatible embedded tracks (srt/subrip, ass/ssa) via
          ffmpeg.
        </Message>
        <Check
          label="Preserve original format"
          settingKey="settings-translator-auto_translate_original_format"
        ></Check>
        <Message>
          Keep the source subtitle format (e.g., .ass, .ssa) instead of always
          writing .srt when supported by the active translator.
        </Message>
        <MovedToSubtitleFlow
          what="Language pairs and run on import"
          step="Translate and When it runs"
        ></MovedToSubtitleFlow>
      </Section>
    </Layout>
  );
};

export default SettingsProvidersTranslationView;
