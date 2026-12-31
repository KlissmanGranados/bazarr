import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { get } from "lodash";
import { useSystemSettings } from "@/apis/hooks";
import {
  usePlexAuthValidationQuery,
  usePlexServersQuery,
} from "@/apis/hooks/plex";
import { QueryKeys } from "@/apis/queries/keys";
import api from "@/apis/raw";

// Undefined while the answer is not known yet.
const State: FunctionComponent<{ connected: boolean | undefined }> = ({
  connected,
}) => {
  const { t } = useTranslation();

  if (connected === undefined) {
    return <Text size="sm">{t("Checking the connection…")}</Text>;
  }

  return (
    <Text size="sm">
      {connected
        ? t("Connected")
        : t("Not connected. Press Configure to set it up.")}
    </Text>
  );
};

// The test of the Plex screen: a linked account and a server that can be reached.
const PlexState: FunctionComponent = () => {
  const auth = usePlexAuthValidationQuery();
  const linked = Boolean(auth.data?.valid && auth.data?.authMethod === "oauth");
  const servers = usePlexServersQuery({ enabled: linked });

  if (auth.isLoading || servers.isLoading) {
    return <State connected={undefined} />;
  }

  const reachable = servers.data?.some(
    (server: Plex.Server) => server.bestConnection,
  );

  return <State connected={linked && Boolean(reachable)} />;
};

// The test of the Jellyfin screen: the saved URL and key answer. A query, not
// its mutation: a mutation started on mount loses its answer in StrictMode.
const JellyfinState: FunctionComponent<{ url: string; apikey: string }> = ({
  url,
  apikey,
}) => {
  const test = useQuery({
    queryKey: [QueryKeys.Jellyfin, "test-connection", url, apikey],
    queryFn: () => api.jellyfin.testConnection(url, apikey),
    retry: false,
  });

  if (test.isLoading) {
    return <State connected={undefined} />;
  }

  return <State connected={Boolean(test.data?.success)} />;
};

/** Whether the media server of a destination is connected. */
const ServerState: FunctionComponent<{
  setting: "use_plex" | "use_jellyfin";
}> = ({ setting }) => {
  const { data: settings } = useSystemSettings();

  if (!settings) {
    return null;
  }

  if (!settings.general[setting]) {
    return <State connected={false} />;
  }

  if (setting === "use_plex") {
    // With a saved API key the backend uses the server, with no linked account.
    const keyed =
      get(settings, "plex.auth_method") === "apikey" &&
      Boolean(get(settings, "plex.apikey"));

    return keyed ? <State connected /> : <PlexState />;
  }

  // Not part of the Settings type: read as the Jellyfin screen reads it.
  const url: string | undefined = get(settings, "jellyfin.url");
  const apikey: string | undefined = get(settings, "jellyfin.apikey");

  return url && apikey ? (
    <JellyfinState url={url} apikey={apikey} />
  ) : (
    <State connected={false} />
  );
};

export default ServerState;
