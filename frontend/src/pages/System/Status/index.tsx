import {
  FunctionComponent,
  JSX,
  PropsWithChildren,
  ReactNode,
  useCallback,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Anchor,
  Container,
  Divider,
  Grid,
  Space,
  Stack,
  Text,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { IconDefinition } from "@fortawesome/fontawesome-common-types";
import {
  faDiscord,
  faGithub,
  faWikipediaW,
} from "@fortawesome/free-brands-svg-icons";
import { faCode, faPaperPlane } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useSystemHealth, useSystemStatus } from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { QueryOverlay } from "@/components/async";
import { GithubRepoRoot } from "@/constants";
import { Environment, useInterval } from "@/utilities";
import {
  divisorDay,
  divisorHour,
  divisorMinute,
  divisorSecond,
  formatTime,
} from "@/utilities/time";
import Table from "./table";

interface InfoProps {
  title: string;
  children: ReactNode;
}

const Row = (props: InfoProps): JSX.Element => {
  const { title, children } = props;
  return (
    <Grid columns={10}>
      <Grid.Col span={2}>
        <Text size="sm" ta="right" fw="bold">
          {title}
        </Text>
      </Grid.Col>
      <Grid.Col span={3}>
        <Text size="sm"> {children}</Text>
      </Grid.Col>
    </Grid>
  );
};

interface IconProps {
  icon: IconDefinition;
  link: string;
  children: string;
}

const Label = (props: IconProps): JSX.Element => {
  const { icon, link, children } = props;
  return (
    <>
      <FontAwesomeIcon icon={icon} style={{ width: "2rem" }}></FontAwesomeIcon>
      <Anchor href={link} target="_blank" rel="noopener noreferrer">
        {children}
      </Anchor>
    </>
  );
};

interface InfoContainerProps {
  title: string;
}

const InfoContainer: FunctionComponent<
  PropsWithChildren<InfoContainerProps>
> = ({ title, children }) => {
  return (
    <Stack>
      <Divider
        labelPosition="left"
        label={
          <Text size="md" fw="bold">
            {title}
          </Text>
        }
      ></Divider>
      {children}
      <Space />
    </Stack>
  );
};

const SystemStatusView: FunctionComponent = () => {
  const { t } = useTranslation();
  const health = useSystemHealth();
  const { data: status } = useSystemStatus();

  const [uptime, setUptime] = useState<string>();

  const update = useCallback(() => {
    const startTime = status?.start_time;
    if (startTime) {
      // Current time in seconds
      const currentTime = Math.floor(Date.now() / 1000);

      const uptimeInSeconds = currentTime - startTime;

      const uptime: string = formatTime(uptimeInSeconds, [
        { unit: "d", divisor: divisorDay },
        { unit: "h", divisor: divisorHour },
        { unit: "m", divisor: divisorMinute },
        { unit: "s", divisor: divisorSecond },
      ]);

      setUptime(uptime);
    }
  }, [status?.start_time]);

  useInterval(update, 1000);

  useDocumentTitle(`${t("Status")} - ${useInstanceName()} (${t("System")})`);

  return (
    <Container fluid>
      <Stack>
        <InfoContainer title={t("Health")}>
          <QueryOverlay result={health}>
            <Table health={health.data ?? []}></Table>
          </QueryOverlay>
        </InfoContainer>
        <InfoContainer title={t("About")}>
          <Row title={t("Bazarr Version")}>{status?.bazarr_version}</Row>
          {status?.package_version !== "" && (
            <Row title={t("Package Version")}>{status?.package_version}</Row>
          )}
          <Row title={t("Sonarr Version")}>{status?.sonarr_version}</Row>
          <Row title={t("Radarr Version")}>{status?.radarr_version}</Row>
          <Row title={t("Operating System")}>{status?.operating_system}</Row>
          <Row title={t("Python Version")}>{status?.python_version}</Row>
          <Row title={t("Database Engine")}>{status?.database_engine}</Row>
          <Row title={t("Database Version")}>{status?.database_migration}</Row>
          <Row title={t("Bazarr Directory")}>{status?.bazarr_directory}</Row>
          <Row title={t("Bazarr Config Directory")}>
            {status?.bazarr_config_directory}
          </Row>
          <Row title={t("Uptime")}>{uptime}</Row>
          <Row title={t("Time Zone")}>{status?.timezone}</Row>
        </InfoContainer>
        <InfoContainer title={t("More Info")}>
          <Row title={t("Home Page")}>
            <Label icon={faPaperPlane} link="https://www.bazarr.media/">
              {t("Bazarr Website")}
            </Label>
          </Row>
          <Row title={t("Source")}>
            <Label icon={faGithub} link={GithubRepoRoot}>
              {t("Bazarr on Github")}
            </Label>
          </Row>
          <Row title="Wiki">
            <Label icon={faWikipediaW} link="https://wiki.bazarr.media">
              {t("Bazarr Wiki")}
            </Label>
          </Row>
          <Row title={t("API documentation")}>
            {/* i18n-ignore: product name */}
            <Label icon={faCode} link={`${Environment.baseUrl}/api/`}>
              Swagger UI
            </Label>
          </Row>
          <Row title="Discord">
            <Label icon={faDiscord} link="https://discord.gg/MH2e2eb">
              {t("Bazarr on Discord")}
            </Label>
          </Row>
        </InfoContainer>
      </Stack>
    </Container>
  );
};

export default SystemStatusView;
