import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { useTranslatedOptions } from "@/i18n";
import {
  Check,
  CollapseBox,
  Message,
  Section,
  Selector,
  Text,
} from "@/pages/Settings/components";
import {
  embeddedSubtitlesParserOption,
  folderOptions,
  hiExtensionOptions,
} from "./options";

/** Where subtitle files go and how hearing-impaired ones are named. */
export const SubtitleFileOptions: FunctionComponent = () => {
  const { t } = useTranslation();
  const folders = useTranslatedOptions(folderOptions);
  const extensions = useTranslatedOptions(hiExtensionOptions);

  return (
    <Section name="Subtitle file options" header={t("Subtitle file options")}>
      <Selector
        label={t("Subtitle Folder")}
        options={folders}
        settingKey="settings-general-subfolder"
      ></Selector>
      <Message>
        {t("Choose the folder you wish to store/read the subtitles.")}
      </Message>
      <CollapseBox
        settingKey="settings-general-subfolder"
        on={(k) => k !== "" && k !== "current"}
      >
        <Text
          label={t("Custom Subtitles Folder")}
          settingKey="settings-general-subfolder_custom"
        ></Text>
      </CollapseBox>
      <Selector
        label={t("Hearing-impaired subtitles extension")}
        options={extensions}
        settingKey="settings-general-hi_extension"
        allowDeselect={false}
      ></Selector>
      <Message>
        {t(
          "What file extension to use when saving hearing-impaired subtitles to disk (e.g., video.en.sdh.srt).",
        )}
      </Message>
    </Section>
  );
};

/** Naming, encoding and permissions of the saved files. */
export const SubtitleFormatOptions: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <>
      <Check
        label={t("Save Subtitles With M.49 Region Language Tags")}
        settingKey="settings-general-use_m49_language_tag"
      ></Check>
      <Message>
        {t(
          "Write subtitles with UN M.49 region tags where one is mapped, for example es-419 instead of es-MX for Latin American Spanish. Applies to subtitles saved after this is enabled; existing files are not renamed.",
        )}
      </Message>
      <Check
        label={t("Encode Subtitles To UTF-8")}
        settingKey="settings-general-utf8_encode"
      ></Check>
      <Message>
        {t(
          "Re-encode downloaded subtitles to UTF-8. Should be left enabled in most cases.",
        )}
      </Message>
      <Check
        label={t("Change Subtitle File Permission After Download (chmod)")}
        settingKey="settings-general-chmod_enabled"
      ></Check>
      <CollapseBox indent settingKey="settings-general-chmod_enabled">
        <Text placeholder="0777" settingKey="settings-general-chmod"></Text>
        <Message>
          {t("Must be a 4 digit octal number. Only for non-Windows systems.")}
        </Message>
      </CollapseBox>
    </>
  );
};

/** Which embedded tracks count. */
export const EmbeddedSubtitleOptions: FunctionComponent = () => {
  const { t } = useTranslation();

  return (
    <CollapseBox settingKey="settings-general-use_embedded_subs">
      <Section header={t("Embedded subtitles handling")}>
        <Check
          label={t("Ignore Embedded PGS Subtitles")}
          settingKey="settings-general-ignore_pgs_subs"
        ></Check>
        <Message>
          {t("Ignore PGS Subtitles when detecting embedded subtitles.")}
        </Message>
        <Check
          label={t("Ignore Embedded VobSub Subtitles")}
          settingKey="settings-general-ignore_vobsub_subs"
        ></Check>
        <Message>
          {t("Ignore VobSub Subtitles when detecting embedded subtitles.")}
        </Message>
        <Check
          label={t("Ignore Embedded ASS Subtitles")}
          settingKey="settings-general-ignore_ass_subs"
        ></Check>
        <Message>
          {t("Ignore ASS Subtitles when detecting embedded subtitles.")}
        </Message>
        <Check
          label={t("Show Only Desired Languages")}
          settingKey="settings-general-embedded_subs_show_desired"
        ></Check>
        <Message>
          {t(
            "Hide Embedded Subtitles for languages that are not currently desired.",
          )}
        </Message>
      </Section>
    </CollapseBox>
  );
};

/** How media files are read to find embedded tracks. */
export const EmbeddedSubtitleAdvancedOptions: FunctionComponent = () => {
  const { t } = useTranslation();
  const parsers = useTranslatedOptions(embeddedSubtitlesParserOption);

  return (
    <>
      <Check
        label={t("Enable .strm Support")}
        settingKey="settings-general-enable_strm_support"
      ></Check>
      <Message>
        {t(
          "Enable support for .strm files. Bazarr will read the stream URL from the file and analyze it for embedded tracks.",
        )}
      </Message>
      <CollapseBox indent settingKey="settings-general-use_embedded_subs">
        <Selector
          label={t("Embedded subtitles parser")}
          settingKey="settings-general-embedded_subtitles_parser"
          settingOptions={{
            onSaved: (v) => (v === undefined ? "ffprobe" : v),
          }}
          options={parsers}
        ></Selector>
        <Message>
          {t("Parser used to detect embedded subtitles in video files.")}
        </Message>
      </CollapseBox>
    </>
  );
};
