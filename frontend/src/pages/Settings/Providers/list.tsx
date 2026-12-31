import { ReactNode } from "react";
import { Trans } from "react-i18next";
import { Anchor } from "@mantine/core";
import { SelectorOption } from "@/components";
import { msg, t } from "@/i18n";

type Text = string | number;

type Input<T, N> = {
  type: N;
  key: string;
  defaultValue?: T;
  name?: string;
  description?: string;
  options?: SelectorOption<string>[];
  validation?: {
    rule: (value: string) => string | null;
  };
};

type AvailableInput =
  | Input<Text, "text">
  | Input<string, "password">
  | Input<boolean, "switch">
  | Input<string, "select">
  | Input<string, "testbutton">
  | Input<Text[], "chips">;

export interface ProviderInfo {
  key: string;
  name?: string;
  description?: string;
  // Extra information shown at the bottom of the provider/integration modal.
  // Accepts rich content (e.g. text with inline links).
  message?: ReactNode;
  // Key of an integration (from IntegrationList) this provider depends on.
  // When set, the provider modal warns if that integration is not configured.
  requiredIntegration?: string;
  inputs?: AvailableInput[];
}

export const logLevelOptions: SelectorOption<string>[] = [
  { label: "DEBUG", value: "DEBUG" }, // i18n-ignore: log level names
  { label: "INFO", value: "INFO" }, // i18n-ignore: log level names
  { label: "WARNING", value: "WARNING" }, // i18n-ignore: log level names
  { label: "ERROR", value: "ERROR" }, // i18n-ignore: log level names
  { label: "CRITICAL", value: "CRITICAL" }, // i18n-ignore: log level names
];

export const ProviderList: Readonly<ProviderInfo[]> = [
  {
    key: "addic7ed",
    name: "Addic7ed",
    description: msg("Requires Anti-Captcha Provider or cookies"),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
      {
        type: "text",
        key: "cookies",
        name: msg(
          "Cookies, e.g., PHPSESSID=abc; wikisubtitlesuser=xyz; wikisubtitlespass=efg",
        ),
      },
      {
        type: "text",
        key: "user_agent",
        name: msg(
          "User-Agent, e.g., Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:95.0) Gecko/20100101 Firefox/95.0",
        ),
      },
      {
        type: "switch",
        key: "vip",
        name: msg("VIP"),
      },
    ],
  },
  {
    key: "altyazidb",
    name: "AltyaziDB",
    description: msg("Turkish Subtitles Provider"),
    message: (
      <Trans
        i18nKey="An API key is required. It can be obtained on <1>AltyaziDB</1>."
        components={{
          1: (
            <Anchor
              href="https://altyazidb.com/"
              target="_blank"
              rel="noopener noreferrer"
            />
          ),
        }}
      />
    ),
    inputs: [
      {
        type: "password",
        key: "api_key",
        name: msg("API Key"),
      },
    ],
  },
  {
    key: "animekalesi",
    name: "AnimeKalesi",
    description: msg("Turkish Anime Series Subtitles Provider"),
  },
  {
    key: "animetosho",
    name: "Anime Tosho",
    description: msg(
      "Anime Tosho is a free, completely automated service which mirrors most torrents posted on TokyoTosho's anime category, Nyaa.si's English translated anime category and AniDex's anime category.",
    ),
    inputs: [
      {
        type: "text",
        key: "search_threshold",
        defaultValue: 6,
        name: msg(
          "Search Threshold. Increase if you often cannot find subtitles for your Anime. Note that increasing the value will decrease the performance of the search for each Episode.",
        ),
      },
    ],
    requiredIntegration: "anidb",
  },
  {
    key: "animetosho_net",
    name: "AnimeTosho.net",
    description: msg(
      "AnimeTosho.net is a free, completely automated service which mirrors most torrents posted on TokyoTosho's anime category, Nyaa.si's English translated anime category and AniDex's anime category.",
    ),
    requiredIntegration: "anidb",
  },
  {
    key: "tsukihime",
    name: "TsukiHime",
    description: msg(
      "Anime subtitle tracks extracted from the releases indexed by TsukiHime.",
    ),
    requiredIntegration: "anidb",
  },
  {
    key: "animesubinfo",
    name: "AnimeSub.info",
    description: msg("Polish Anime Subtitles Provider"),
  },
  {
    key: "avistaz",
    name: "AvistaZ",
    description: msg(
      "avistaz.to - AvistaZ is an Asian torrent tracker for HD movies, TV shows and music",
    ),
    inputs: [
      {
        type: "text",
        key: "cookies",
        name: msg("Cookies, you must copy the whole value from your browser"),
      },
      {
        type: "text",
        key: "user_agent",
        name: msg(
          "User-Agent, e.g., Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:95.0) Gecko/20100101 Firefox/95.0",
        ),
      },
    ],
  },
  {
    key: "bayflix",
    name: "Bayflix",
    description: msg("Bulgarian Subtitles Provider"),
  },
  {
    key: "assrt",
    name: "Assrt",
    description: msg("Chinese Subtitles Provider"),
    inputs: [
      {
        type: "text",
        key: "token",
      },
    ],
  },
  {
    key: "betaseries",
    name: "BetaSeries",
    description: msg("French / English Provider for TV Shows Only"),
    inputs: [
      {
        type: "text",
        key: "token",
        name: msg("API KEY"),
      },
    ],
  },
  {
    key: "bsplayer",
    name: "BSplayer",
    description: msg(
      "Provider removed from Bazarr because it was causing too many issues.\nIt will always return no subtitles.",
    ),
  },
  {
    key: "cinemaz",
    name: "CinemaZ",
    description: msg(
      "cinemaz.to - CinemaZ is a private torrent tracker which is dedicated to little-known\nand cult films that you will not find on other popular torrent resources.",
    ),
    inputs: [
      {
        type: "text",
        key: "cookies",
        name: msg("Cookies, you must copy the whole value from your browser"),
      },
      {
        type: "text",
        key: "user_agent",
        name: msg(
          "User-Agent, e.g., Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:95.0) Gecko/20100101 Firefox/95.0",
        ),
      },
    ],
  },
  {
    key: "embeddedsubtitles",
    name: "Embedded Subtitles",
    description: msg(
      "This provider extracts embedded subtitles from your media files. You must disable 'Count embedded subtitles' in Subtitle flow → Existing subtitles for this provider to work.",
    ),
    inputs: [
      {
        type: "chips",
        key: "included_codecs",
        name: msg(
          "Allowed codecs (subrip, ass, webvtt, mov_text). Leave empty to allow all.",
        ),
        defaultValue: [],
      },
      {
        type: "text",
        key: "timeout",
        defaultValue: 600,
        name: msg("Extraction timeout in seconds"),
      },
      {
        type: "switch",
        key: "hi_fallback",
        name: msg(
          "Use HI subtitles as a fallback (don't enable this if you have a HI language profile)",
        ),
      },
      {
        type: "switch",
        key: "unknown_as_fallback",
        name: msg(
          "Use subtitles with unknown info/language as fallback language",
        ),
      },
      {
        type: "text",
        key: "fallback_lang",
        name: msg("Fallback language"),
        defaultValue: "en",
      },
      {
        type: "switch",
        key: "use_mediainfo",
        name: msg(
          "Use mediainfo for language detection (detects region variants such as pt-BR that ffprobe may miss; requires the mediainfo binary)",
        ),
      },
      {
        type: "switch",
        key: "prefer_embedded",
        name: msg(
          "Prefer embedded subtitles (search embedded tracks first and skip other providers for any language they satisfy)",
        ),
      },
    ],
    message: msg(
      "Warning for cloud users: this provider needs to read the entire file in order to extract subtitles.",
    ),
  },
  {
    key: "subvault",
    name: "Subvault (Addic7ed proxy)",
    description: msg(
      "Proxy for Addic7ed website. No need for login or cookies.",
    ),
  },
  {
    key: "greeksubs",
    name: "GreekSubs",
    description: msg("Greek Subtitles Provider"),
  },
  {
    key: "greeksubtitles",
    name: "GreekSubtitles",
    description: msg("Greek Subtitles Provider"),
  },
  {
    key: "hdbits",
    name: "HDBits.org",
    description: msg("Private Tracker Subtitles Provider"),
    message: msg(
      "You must have 2FA enabled and whitelist your IP if you are running from a server.",
    ),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "passkey",
        name: msg("Your profile's passkey"),
      },
    ],
  },
  {
    key: "jimaku",
    name: "Jimaku.cc",
    description: msg("Japanese Subtitles Provider"),
    message: msg(
      "API key required. Subtitles stem from various sources and might have quality/timing issues.",
    ),
    requiredIntegration: "anidb",
    inputs: [
      {
        type: "password",
        key: "api_key",
        name: msg("API Key"),
      },
      {
        type: "switch",
        key: "enable_name_search_fallback",
        name: msg(
          "Search by name if no AniList ID was determined (Less accurate, required for live action)",
        ),
      },
      {
        type: "switch",
        key: "enable_archives_download",
        name: msg("Also consider archives alongside uncompressed subtitles"),
      },
      {
        type: "switch",
        key: "enable_ai_subs",
        name: msg("Download AI generated subtitles"),
      },
    ],
  },
  {
    key: "hosszupuska",
    name: "Hosszupuska",
    description: msg("Hungarian Subtitles Provider"),
  },
  {
    key: "karagarga",
    name: "Karagarga.in",
    description: msg("Movie Subtitles Provider (Private Tracker)"),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
      {
        type: "text",
        key: "f_username",
        name: msg("Forum username"),
      },
      {
        type: "password",
        key: "f_password",
        name: msg("Forum password"),
      },
    ],
  },
  {
    key: "ktuvit",
    name: "Ktuvit",
    description: msg("Hebrew Subtitles Provider"),
    inputs: [
      {
        type: "text",
        key: "email",
      },
      {
        type: "text",
        key: "hashed_password",
        name: msg("Hashed Password"),
      },
    ],
  },
  {
    key: "pipocas",
    name: "Pipocas.tv",
    description: msg(
      "Portuguese / Brazilian / English / Spanish Subtitles Provider",
    ),
    inputs: [
      {
        type: "text",
        key: "username",
        name: msg("Username"),
      },
      {
        type: "password",
        key: "password",
        name: msg("Password"),
      },
    ],
  },
  {
    key: "legendasdivx",
    name: "LegendasDivx",
    description: msg("Brazilian / Portuguese Subtitles Provider"),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
      { type: "switch", key: "skip_wrong_fps", name: msg("Skip Wrong FPS") },
    ],
  },
  {
    key: "legendasnet",
    name: "Legendas.net",
    description: msg("Brazilian Subtitles Provider"),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
    ],
  },
  {
    key: "napiprojekt",
    name: "Napiprojekt",
    description: msg("Polish Subtitles Provider"),
    message: msg(
      "Hash-only search is a temporary workaround for catalogue search failures. It searches only for subtitles matching your video file's fingerprint and may return fewer results. Subtitles visible on the NapiProjekt website may not appear in Bazarr. Author filters are ignored while enabled.",
    ),
    inputs: [
      {
        type: "switch",
        key: "hash_only",
        name: msg("Hash-only search"),
      },
      {
        type: "switch",
        key: "only_authors",
        name: msg("Skip subtitles without authors or possibly AI generated"),
      },
      {
        type: "switch",
        key: "only_real_names",
        name: msg("Download subtitles with real name authors only"),
      },
    ],
  },
  {
    key: "napisy24",
    name: "Napisy24",
    description: msg("Polish Subtitles Provider"),
    message: msg(
      "The provided credentials must have API access. Leave empty to use the defaults.",
    ),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
    ],
  },
  {
    key: "nekur",
    name: "Nekur",
    description: msg("Latvian Subtitles Provider"),
  },
  {
    key: "opensubtitlescom",
    name: "OpenSubtitles.com",
    inputs: [
      {
        type: "text",
        key: "username",
        validation: {
          rule: (value: string) =>
            /^.\S+@\S+$/.test(value)
              ? t("Invalid Username. Do not use your e-mail.")
              : null,
        },
      },
      {
        type: "password",
        key: "password",
      },
      {
        type: "switch",
        key: "use_hash",
        name: msg("Use Hash"),
      },
      {
        type: "switch",
        key: "include_ai_translated",
        name: msg(
          "Include subtitles generated by opensubtitles.com's AI translation service in search results",
        ),
      },
      {
        type: "switch",
        key: "include_machine_translated",
        name: msg(
          "Include subtitles machine translated by users in search results",
        ),
      },
    ],
  },
  {
    key: "prijevodionline",
    name: "Prijevodi Online",
    message: msg(
      "API key required, in the form po_... Paid translations spend tokens from your account when downloaded.",
    ),
    inputs: [
      {
        type: "password",
        key: "api_key",
        name: msg("API Key"),
      },
      {
        type: "switch",
        key: "allow_paid_translations",
        name: msg(
          "Allow paid translations (downloading one spends tokens from your account)",
        ),
      },
    ],
  },
  {
    key: "regielive",
    name: "RegieLive",
    description: msg("Romanian Subtitles Provider"),
  },
  {
    key: "soustitreseu",
    name: "Sous-Titres.eu",
    description: msg("Mostly French Subtitles Provider"),
  },
  {
    key: "subclub",
    name: "SubClub.eu",
    description: msg("Estonian Subtitles Provider"),
  },
  {
    key: "subdl",
    name: "SubDL",
    inputs: [
      {
        type: "password",
        key: "api_key",
        name: msg("API Key"),
      },
      {
        type: "switch",
        key: "ai_translate",
        name: msg(
          "AI-translate missing languages (requires SubDL Plus or Pro; also includes AI-translated subtitles in results)",
        ),
        defaultValue: false,
      },
      {
        type: "switch",
        key: "include_ai_translated",
        name: msg("Include AI-translated subtitles in search results"),
        defaultValue: false,
      },
    ],
    message: (
      <Trans
        i18nKey="Everything above works on a free API key except AI translation. That one fills in languages nobody has uploaded yet, in about a minute, using the monthly translation quota that comes with <1>SubDL Plus or Pro</1>. Leave it off on a free key — it has no effect there, and searches behave exactly as before."
        components={{
          1: (
            <Anchor
              href="https://subdl.com/pro?ref=bazarr"
              target="_blank"
              rel="noopener noreferrer"
            />
          ),
        }}
      />
    ),
  },
  {
    key: "subf2m",
    name: "subf2m.co",
    inputs: [
      {
        type: "switch",
        key: "verify_ssl",
        name: msg("Verify SSL"),
        defaultValue: true,
      },
      {
        type: "text",
        key: "user_agent",
        name: msg("User-agent header"),
      },
    ],
    message: msg("Make sure to use a unique and credible user agent."),
  },
  {
    key: "subhd",
    name: "SubHD",
    description: msg("Chinese Subtitles Provider (subhd.tv)"),
    inputs: [
      {
        type: "text",
        key: "base_url",
        name: msg("Base URL"),
        defaultValue: "https://subhd.tv",
      },
    ],
  },
  {
    key: "subsource",
    name: "subsource.net",
    message: msg(
      "API key is  required. You can create your own API key on your Subsource profile page.",
    ),
    inputs: [
      {
        type: "password",
        key: "apikey",
        name: msg("API Key"),
      },
    ],
  },
  {
    key: "subsarr",
    name: "Subsarr",
    description: msg(
      "Self-hosted Subscene subtitle provider. (requires slimcdk/subsarr https://github.com/slimcdk/subsarr)",
    ),
    inputs: [
      {
        type: "text",
        key: "base_url",
        name: msg("Base URL"),
      },
    ],
  },
  {
    key: "subsdump",
    name: "SubsDump",
    description: msg(
      "Connect Bazarr to a self-hosted SubsDump instance for fast subtitle search and downloads from your local Subscene archive.",
    ),
    message: (
      <Anchor
        href="https://github.com/D3lphi3r/SubsDump"
        target="_blank"
        rel="noopener noreferrer"
      >
        <Trans i18nKey="SubsDump project" />
      </Anchor>
    ),
    inputs: [
      {
        type: "text",
        key: "base_url",
        name: msg("Base URL"),
      },
      {
        type: "password",
        key: "api_key",
        name: msg("API Key (optional)"),
      },
    ],
  },
  {
    key: "subssabbz",
    name: "Subs.sab.bz",
    description: msg("Bulgarian Subtitles Provider"),
  },
  {
    key: "subscenter",
    name: "Subscenter",
    description: msg("Hebrew Subtitles Provider"),
  },
  {
    key: "subsro",
    name: "Subs.ro",
    description: msg("Romanian Subtitles Provider"),
    message: msg(
      "API key required. Get your key from Subs.ro website: https://subs.ro/api",
    ),
    inputs: [
      {
        type: "text",
        key: "api_key",
        name: msg("API Key"),
      },
    ],
  },
  {
    key: "subsunacs",
    name: "Subsunacs.net",
    description: msg("Bulgarian Subtitles Provider"),
  },
  {
    key: "subsynchro",
    name: "Subsynchro",
    description: msg("French Subtitles Provider"),
  },
  {
    key: "subtis",
    name: "Subtis",
    description: msg("Spanish Subtitles Provider for Movies"),
    message: msg("No configuration required. Spanish subtitles only."),
  },
  {
    key: "subtitrarinoi",
    name: "Subtitrari-noi.ro",
    description: msg("Romanian Subtitles Provider"),
  },
  {
    key: "subtitriid",
    name: "subtitri.id.lv",
    description: msg("Latvian Subtitles Provider"),
  },
  {
    key: "subtitulamostv",
    name: "Subtitulamos.tv",
    description: msg("Spanish Subtitles Provider"),
  },
  {
    key: "subx",
    name: "SubX",
    description: msg(
      "SubX API is a search and download API for Subdivx, a LatAm Spanish / Spanish Subtitles Provider",
    ),
    message: msg(
      "API key required. Get your key from SubX website: https://subx-api.duckdns.org/",
    ),
    inputs: [
      {
        type: "text",
        key: "api_key",
        name: msg("API Key"),
      },
    ],
  },
  {
    key: "subtitlecat",
    name: "Subtitle Cat",
    description: msg("Multi-language Subtitles Provider"),
    inputs: [
      {
        type: "switch",
        key: "include_machine_translated",
        name: msg(
          "Include subtitles machine translated by SubtitleCat in search results",
        ),
      },
    ],
  },
  { key: "supersubtitles", name: "Supersubtitles" },
  {
    key: "titlovi",
    name: "Titlovi",
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
    ],
  },
  {
    key: "titrari",
    name: "Titrari.ro",
    description: msg("Mostly Romanian Subtitles Provider"),
  },
  {
    key: "titulky",
    name: "Titulky.com",
    description: msg("CZ/SK Subtitles Provider. Available only with VIP."),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
      {
        type: "switch",
        key: "approved_only",
        name: msg("Skip unapproved subtitles"),
      },
      {
        type: "switch",
        key: "skip_wrong_fps",
        name: msg("Skip subtitles with mismatched fps to video's"),
      },
    ],
  },
  {
    key: "turkcealtyaziorg",
    name: "Turkcealtyazi.org",
    description: msg("Turkish Subtitles Provider"),
    message: msg(
      "For requests coming from outside of Turkey, cookies and user agent are required. Especially cf_clearance cookie.",
    ),
    inputs: [
      {
        type: "text",
        key: "cookies",
        name: msg(
          "Cookies, e.g., PHPSESSID=abc; wikisubtitlesuser=xyz; wikisubtitlespass=efg",
        ),
      },
      {
        type: "text",
        key: "user_agent",
        name: msg(
          "User-Agent, e.g., Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:95.0) Gecko/20100101 Firefox/95.0",
        ),
      },
    ],
  },
  { key: "tvsubtitles", name: "TVSubtitles" },
  {
    key: "wizdom",
    name: "Wizdom",
    description: msg("Wizdom.xyz Subtitles Provider"),
  },
  {
    key: "xsubs",
    name: "XSubs",
    description: msg("Greek Subtitles Provider"),
    inputs: [
      {
        type: "text",
        key: "username",
      },
      {
        type: "password",
        key: "password",
      },
    ],
  },
  {
    key: "yavkanet",
    name: "Yavka.net",
    description: msg("Bulgarian Subtitles Provider"),
  },
  { key: "yifysubtitles", name: "YIFY Subtitles" },
  {
    key: "vladoonmooo",
    name: "Vladoon Mooo",
    description: msg("Bulgarian Subtitles Provider"),
  },
  {
    key: "zimuku",
    name: "Zimuku",
    description: msg(
      "Chinese Subtitles Provider.\nRequires Anti-Captcha Provider to solve numeric captchas for each search and download.",
    ),
  },
];

/** The one name a provider is shown with; an unknown id is shown as it is. */
export const providerName = (id: string) =>
  ProviderList.find((provider) => provider.key === id)?.name ?? id;

export const IntegrationList: Readonly<ProviderInfo[]> = [
  {
    key: "anidb",
    name: "AniDB",
    description: msg(
      "AniDB is non-profit database of anime information that is freely open to the public.",
    ),
    message: (
      <Trans
        i18nKey="Register an API client on <1>AniDB</1> to obtain the API Client name and version below."
        components={{
          1: (
            <Anchor
              href="https://anidb.net/software/add"
              target="_blank"
              rel="noopener noreferrer"
            />
          ),
        }}
      />
    ),
    inputs: [
      {
        type: "text",
        key: "api_client",
        name: msg("API Client"),
      },
      {
        type: "text",
        key: "api_client_ver",
        name: msg("API Client Version"),
      },
    ],
  },
];
