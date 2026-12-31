import { SelectorOption } from "@/components";
import { msg } from "@/i18n";

export const securityOptions: SelectorOption<string>[] = [
  {
    label: msg("Basic"),
    value: "basic",
  },
  {
    label: msg("Form"),
    value: "form",
  },
  {
    label: msg("OpenID Connect (OIDC)"),
    value: "oidc",
  },
];

export const proxyOptions: SelectorOption<string>[] = [
  {
    label: msg("Socks5 (local DNS)"),
    value: "socks5",
  },
  {
    label: msg("Socks5h (remote DNS)"),
    value: "socks5h",
  },
  {
    label: "HTTP(S)",
    value: "http",
  },
];
