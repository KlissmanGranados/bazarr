import { msg, t } from "@/i18n";

export interface DestinationValues {
  name: string;
  url: string;
  method: string;
  authorization: string;
  body: string;
  username: string;
  password: string;
  skipManual: boolean;
}

interface KindDefinition {
  label: string;
  description: string;
  urlPlaceholder: string;
  httpOnly: boolean;
  /** A new destination of this kind starts with every event it accepts. */
  selectsAllEvents: boolean;
  /** A media server: at most one, configured on its own connection screen. */
  server?: { usedSetting: "use_plex" | "use_jellyfin"; path: string };
  toConfig: (
    values: DestinationValues,
    previous?: Destination.Config,
  ) => Destination.Config;
  summary: (config: Destination.Config) => string;
}

const isAuthorization = (header: string) =>
  header.toLowerCase() === "authorization";

export const authorizationOf = (config?: Destination.Config) =>
  Object.entries(config?.headers ?? {}).find(([name]) =>
    isAuthorization(name),
  )?.[1] ?? "";

// Only the origin is shown: paths and credentials may carry tokens.
const originOf = (url: string) => {
  try {
    const { protocol, host } = new URL(url);
    return `${protocol}//${host}`;
  } catch {
    return t("Address configured");
  }
};

const mediaServer = (
  label: string,
  usedSetting: "use_plex" | "use_jellyfin",
  path: string,
): KindDefinition => ({
  label,
  // {{server}} is the label of the kind.
  description: msg("Refresh the item in {{server}} when its subtitles change."),
  urlPlaceholder: "",
  httpOnly: false,
  selectsAllEvents: true,
  server: { usedSetting, path },
  toConfig: () => ({}),
  summary: () => "",
});

const skipManualConfig = ({ skipManual }: DestinationValues) =>
  skipManual ? { skip_manual: true } : {};

export const kinds: Record<Destination.Kind, KindDefinition> = {
  apprise: {
    label: msg("Apprise service"),
    description: msg("Discord, Telegram, email and many other services."),
    urlPlaceholder: "discord://webhook_id/webhook_token",
    httpOnly: false,
    selectsAllEvents: false,
    toConfig: (values) => ({
      url: values.url.trim(),
      ...skipManualConfig(values),
    }),
    summary: ({ url = "" }) => `${url.split(":")[0]}://…`,
  },
  webhook: {
    label: msg("Custom webhook"),
    description: msg("Send the event data to your own URL."),
    urlPlaceholder: "https://example.com/hook?dir={{directory}}",
    httpOnly: true,
    selectsAllEvents: false,
    toConfig: (values, previous) => {
      const { url, method, authorization, body } = values;
      // Settings the form does not show are kept as they are.
      const kept: Partial<Destination.Config> = { ...previous };
      delete kept.headers;
      delete kept.body;
      delete kept.skip_manual;
      const headers = Object.fromEntries(
        Object.entries(previous?.headers ?? {}).filter(
          ([name]) => !isAuthorization(name),
        ),
      );
      if (authorization.trim()) {
        headers.Authorization = authorization.trim();
      }
      return {
        ...kept,
        url: url.trim(),
        method,
        ...(Object.keys(headers).length > 0 && { headers }),
        ...(body.trim() && { body }),
        ...skipManualConfig(values),
      };
    },
    summary: ({ url = "", method }) => `${method ?? "POST"} ${originOf(url)}`,
  },
  autoscan: {
    label: "Autoscan",
    description: msg("Ask Autoscan to scan the folder of the video."),
    urlPlaceholder: "http://autoscan:3030",
    httpOnly: true,
    selectsAllEvents: true,
    toConfig: ({ url, username, password }) => ({
      url: url.trim(),
      ...(username && { username }),
      ...(password && { password }),
    }),
    summary: ({ url = "" }) => originOf(url),
  },
  plex: mediaServer("Plex", "use_plex", "/settings/notifications/plex"),
  jellyfin: mediaServer(
    "Jellyfin",
    "use_jellyfin",
    "/settings/notifications/jellyfin",
  ),
};
