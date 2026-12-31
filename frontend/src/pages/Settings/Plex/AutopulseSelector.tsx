import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Code,
  Group,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { faCopy } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  usePlexAuthValidationQuery,
  usePlexAutopulseConfigQuery,
} from "@/apis/hooks/plex";
import { Message } from "@/pages/Settings/components";

export type AutopulseSelectorProps = {
  label: string;
  description?: React.ReactNode;
};

const AutopulseSelector: FunctionComponent<AutopulseSelectorProps> = (
  props,
) => {
  const { label, description } = props;
  const { t } = useTranslation();

  // Check if user is authenticated with OAuth
  const { data: authData } = usePlexAuthValidationQuery();
  const isAuthenticated = Boolean(
    authData?.valid && authData?.authMethod === "oauth",
  );

  const {
    data: configData,
    refetch: refetchConfig,
    isFetching: isFetchingConfig,
  } = usePlexAutopulseConfigQuery({
    enabled: false,
    retry: false,
  });

  const handleGenerateAutopulseConfig = async () => {
    const result = await refetchConfig();

    if (result.isSuccess && result.data) {
      notifications.show({
        id: "autopulse-config",
        title: t("Success"),
        message: t("Autopulse configuration generated successfully"),
        color: "success",
      });
    } else if (result.isError) {
      const status = (result.error as { response?: { status?: number } })
        ?.response?.status;

      const errorMessage =
        status === 401
          ? t(
              "Plex OAuth authentication required. Please configure OAuth authentication above.",
            )
          : status === 400
            ? t(
                "Unable to generate configuration. Please ensure the external webhook is configured and saved in Settings.",
              )
            : t(
                "Failed to generate Autopulse configuration. Please ensure Autopulse is running and supports the template API.",
              );

      notifications.show({
        id: "autopulse-config",
        title: t("Error"),
        message: errorMessage,
        color: "danger",
      });
    }
  };

  if (!isAuthenticated) {
    return (
      <Stack gap="xs">
        <Text fw={500} size="sm">
          {label}
        </Text>
        <Message>
          {t("Connect to Plex above to generate an Autopulse configuration.")}
        </Message>
      </Stack>
    );
  }

  return (
    <Stack gap="xs">
      <Stack gap={2}>
        <Text fw={500} size="sm">
          {label}
        </Text>
        <Message>{description}</Message>
      </Stack>

      <Group gap="xs">
        <Button
          onClick={handleGenerateAutopulseConfig}
          loading={isFetchingConfig}
        >
          {t("Generate Configuration")}
        </Button>

        {configData && (
          <Badge color="success" variant="light" size="sm">
            {t("Dynamic")}
          </Badge>
        )}
      </Group>

      {configData && (
        <Card withBorder p="md" radius="sm">
          <Group justify="space-between" align="center" mb="xs">
            <Text size="sm" fw={600}>
              {t("Autopulse Configuration")}
            </Text>
            <Tooltip label={t("Copy configuration")}>
              <ActionIcon
                aria-label={t("Copy configuration")}
                size="sm"
                onClick={async () => {
                  const yamlContent = configData?.configYaml;

                  if (!yamlContent) {
                    notifications.show({
                      title: t("Error"),
                      message: t("No configuration to copy"),
                      color: "danger",
                    });
                    return;
                  }

                  if (!window.isSecureContext) {
                    notifications.show({
                      title: t("Cannot Copy"),
                      message: t(
                        "Clipboard access requires a secure context (HTTPS or http://localhost). Please copy manually from the code block below.",
                      ),
                      color: "warning",
                    });
                    return;
                  }

                  try {
                    await navigator.clipboard.writeText(yamlContent);
                    notifications.show({
                      title: t("Copied!"),
                      message: t("Autopulse configuration copied to clipboard"),
                      color: "success",
                    });
                  } catch {
                    notifications.show({
                      title: t("Copy Failed"),
                      message: t(
                        "Failed to copy to clipboard. Please copy manually from the code block below.",
                      ),
                      color: "danger",
                    });
                  }
                }}
              >
                <FontAwesomeIcon icon={faCopy} />
              </ActionIcon>
            </Tooltip>
          </Group>

          <Code block style={{ maxHeight: 300, overflow: "auto" }}>
            {configData.configYaml}
          </Code>

          <Stack gap="xs" mt="sm">
            <Text size="xs" c="dimmed">
              <Text component="span" fw={600}>
                {t("Server:")}
              </Text>{" "}
              {configData.serverName}
            </Text>

            {configData.rewriteSuggestion && (
              <Alert
                color={configData.rewriteDetected ? "warning" : "brand"}
                variant="light"
              >
                <Text size="xs">
                  <Text component="span" fw={600}>
                    {t("Configuration Notes:")}
                  </Text>{" "}
                  {configData.rewriteSuggestion}
                </Text>
              </Alert>
            )}

            {configData.templateInfo && (
              <Text size="xs" c="dimmed">
                {configData.templateInfo}
              </Text>
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
};

export default AutopulseSelector;
