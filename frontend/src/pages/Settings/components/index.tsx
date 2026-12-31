import { FunctionComponent, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mantine/core";
import api from "@/apis/raw";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import { useResetOnChange } from "@/utilities/resetOnChange";

export const URLTestButton: FunctionComponent<{
  category: "sonarr" | "radarr";
}> = ({ category }) => {
  const { t } = useTranslation();
  const [outcome, setTitle] = useState<string | null>(null);
  const title = outcome ?? t("Test");
  const [color, setVar] = useState("primary");

  const address = useSettingValue<string>(`settings-${category}-ip`);
  const port = useSettingValue<number>(`settings-${category}-port`);
  const url = useSettingValue<string>(`settings-${category}-base_url`);
  const apikey = useSettingValue<string>(`settings-${category}-apikey`);
  const ssl = useSettingValue<boolean>(`settings-${category}-ssl`);

  const click = useCallback(() => {
    if (address && apikey && ssl !== null) {
      const baseUrl = url && !url.startsWith("/") ? "/" + url : url;
      const testUrl = port
        ? `${address}:${port}${baseUrl ?? ""}`
        : `${address}${baseUrl ?? ""}`;
      const request = {
        protocol: ssl ? "https" : "http",
        url: testUrl,
        params: {
          apikey,
        },
      };

      if (!request.url.endsWith("/")) {
        request.url += "/";
      }

      api.utils
        .urlTest(request.protocol, request.url, request.params)
        .then((result) => {
          if (result.status) {
            setTitle(t("Version: {{version}}", { version: result.version }));
            setVar("success");
          } else {
            setTitle(result.error);
            setVar("danger");
          }
        });
    }
  }, [address, port, url, apikey, ssl, t]);

  return (
    <Button autoContrast onClick={click} variant={color} title={title}>
      {title}
    </Button>
  );
};

export const ProviderTestButton: FunctionComponent<{
  category: string;
}> = ({ category }) => {
  const { t } = useTranslation();
  const [outcome, setTitle] = useState<string | null>(null);
  const title = outcome ?? t("Test Connection");
  const [color, setVar] = useState("primary");

  const testUrl = useSettingValue<string>(`settings-${category}-endpoint`);

  const click = useCallback(() => {
    if (testUrl !== null) {
      // Keep the scheme and any path (e.g. a reverse-proxy subpath or a
      // per-user URL) so the test calls the same base URL the provider uses.
      const parsed = new URL(testUrl);
      const request = {
        protocol: parsed.protocol.replace(":", ""),
        url: parsed.host + parsed.pathname.replace(/\/+$/, ""),
      };
      if (!request.url.endsWith("/")) {
        request.url += "/";
      }

      api.utils
        .providerUrlTest(request.protocol, request.url)
        .then((result) => {
          if (result.status) {
            setTitle(`${result.version}`);
            setVar("success");
          } else {
            setVar("danger");
            if (result.code === 404) {
              setTitle(
                t("Connected but no version found (possibly whisper-asr?)"),
              );
            } else {
              setTitle(result.error);
            }
          }
        });
    }
  }, [testUrl, t]);

  useResetOnChange(testUrl ?? "", () => setTitle(null));

  return (
    <Button onClick={click} variant={color} title={title}>
      {title}
    </Button>
  );
};

export * from "./Card";
export * from "./Layout";
export { default as Layout } from "./Layout";
export { default as LayoutModal } from "./LayoutModal";
export * from "./Message";
export * from "./Unit";
export * from "./Section";
export { default as SegmentedTabs } from "./SegmentedTabs";
export type { SegmentedTab } from "./SegmentedTabs";
export * from "./collapse";
export { default as CollapseBox } from "./collapse";
export * from "./forms";
export * from "./pathMapper";
