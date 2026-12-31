export interface DestinationValues {
  name: string;
  url: string;
  method: string;
  authorization: string;
  body: string;
  username: string;
  password: string;
}

interface KindDefinition {
  label: string;
  description: string;
  urlPlaceholder: string;
  httpOnly: boolean;
  /** A new destination of this kind starts with every event it accepts. */
  selectsAllEvents: boolean;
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
    return "Address configured";
  }
};

export const kinds: Record<Destination.Kind, KindDefinition> = {
  apprise: {
    label: "Apprise service",
    description: "Discord, Telegram, email and many other services.",
    urlPlaceholder: "discord://webhook_id/webhook_token",
    httpOnly: false,
    selectsAllEvents: false,
    toConfig: ({ url }) => ({ url: url.trim() }),
    summary: ({ url }) => `${url.split(":")[0]}://…`,
  },
  webhook: {
    label: "Custom webhook",
    description: "Send the event data to your own URL.",
    urlPlaceholder: "https://example.com/hook?dir={{directory}}",
    httpOnly: true,
    selectsAllEvents: false,
    toConfig: ({ url, method, authorization, body }, previous) => {
      const headers = Object.fromEntries(
        Object.entries(previous?.headers ?? {}).filter(
          ([name]) => !isAuthorization(name),
        ),
      );
      if (authorization.trim()) {
        headers.Authorization = authorization.trim();
      }
      return {
        url: url.trim(),
        method,
        ...(Object.keys(headers).length > 0 && { headers }),
        ...(body.trim() && { body }),
      };
    },
    summary: ({ url, method }) => `${method ?? "POST"} ${originOf(url)}`,
  },
  autoscan: {
    label: "Autoscan",
    description: "Ask Autoscan to scan the folder of the video.",
    urlPlaceholder: "http://autoscan:3030",
    httpOnly: true,
    selectsAllEvents: true,
    toConfig: ({ url, username, password }) => ({
      url: url.trim(),
      ...(username && { username }),
      ...(password && { password }),
    }),
    summary: ({ url }) => originOf(url),
  },
};
