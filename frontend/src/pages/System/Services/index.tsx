import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Anchor, Container, Group, Stack, Text, Title } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { faSync, faTrash } from "@fortawesome/free-solid-svg-icons";
import { useResetProvider } from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { useSystemServices } from "@/apis/hooks/system";
import { Toolbox } from "@/components";
import { QueryOverlay } from "@/components/async";
import { msg } from "@/i18n";
import Table from "./table";

interface ServiceGroup {
  kind: System.Service["kind"];
  title: string;
  // The step of the Subtitle flow that uses these services, when it can be off
  step?: { id: string; off: string; open: string };
}

const GROUPS: ServiceGroup[] = [
  { kind: "provider", title: msg("Providers") },
  {
    kind: "translator",
    title: msg("Translator"),
    step: {
      id: "translate",
      off: msg("The Translate step is off."),
      open: msg("Open the Translate step in the Subtitle flow"),
    },
  },
  {
    kind: "audio",
    title: msg("Audio engine"),
    step: {
      id: "audio",
      off: msg("The Generate from audio step is off."),
      open: msg("Open the Generate from audio step in the Subtitle flow"),
    },
  },
];

const SystemServicesView: FunctionComponent = () => {
  const { t } = useTranslation();
  const services = useSystemServices();

  const { isFetching, data, refetch } = services;

  const { mutate: reset, isPending: isResetting } = useResetProvider();

  useDocumentTitle(`${t("Services")} - ${useInstanceName()} (${t("System")})`);

  return (
    <QueryOverlay result={services}>
      <Container fluid px={0}>
        <Toolbox>
          <Group>
            <Toolbox.Button
              loading={isFetching}
              icon={faSync}
              onClick={() => refetch()}
            >
              {t("Refresh")}
            </Toolbox.Button>
            <Toolbox.Button
              icon={faTrash}
              loading={isResetting}
              onClick={() => reset()}
            >
              {t("Reset")}
            </Toolbox.Button>
          </Group>
        </Toolbox>
        <Stack p="md" gap="lg">
          {GROUPS.map(({ kind, title, step }) => {
            const rows = data?.filter((service) => service.kind === kind);
            // A step that is on always has its service in the answer
            const off = step !== undefined && rows?.length === 0;

            return (
              <Stack
                key={kind}
                component="section"
                gap="xs"
                aria-labelledby={`services-${kind}`}
              >
                <Title order={2} size="h4" id={`services-${kind}`}>
                  {t(title)}
                </Title>
                {off ? (
                  <>
                    <Text>{t(step.off)}</Text>
                    <Anchor
                      component={Link}
                      to={`/settings/subtitle-flow?step=${step.id}`}
                      display="inline-flex"
                      mih={44}
                      style={{ alignItems: "center", alignSelf: "flex-start" }}
                    >
                      {t(step.open)}
                    </Anchor>
                  </>
                ) : (
                  <Table
                    services={rows ?? []}
                    emptyText={
                      kind === "provider" && data
                        ? t("No provider is enabled")
                        : undefined
                    }
                  ></Table>
                )}
              </Stack>
            );
          })}
        </Stack>
      </Container>
    </QueryOverlay>
  );
};

export default SystemServicesView;
