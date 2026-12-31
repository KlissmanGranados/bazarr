import { FunctionComponent, ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Card,
  Container,
  Divider,
  Group,
  List,
  Stack,
  Text,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useSystemReleases } from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { QueryOverlay } from "@/components/async";
import { BuildKey } from "@/utilities";

const parseIssueLinks = (text: string): ReactNode[] => {
  const parts = text.split(/(#\d+)/);
  return parts.map((part, idx) => {
    if (/^#\d+$/.test(part)) {
      const issueNumber = part.slice(1);
      return (
        <a
          key={idx}
          href={`https://github.com/morpheus65535/bazarr/issues/${issueNumber}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {part}
        </a>
      );
    }
    return part;
  });
};

const SystemReleasesView: FunctionComponent = () => {
  const { t } = useTranslation();
  const releases = useSystemReleases();
  const { data } = releases;

  useDocumentTitle(`${t("Releases")} - ${useInstanceName()} (${t("System")})`);

  return (
    <Container size="md" py={12}>
      <QueryOverlay result={releases}>
        <Stack gap="lg">
          {data?.map((v, idx) => (
            <ReleaseCard key={BuildKey(idx, v.date)} {...v}></ReleaseCard>
          ))}
        </Stack>
      </QueryOverlay>
    </Container>
  );
};

const ReleaseCard: FunctionComponent<ReleaseInfo> = ({
  name,
  body,
  date,
  prerelease,
  current,
}) => {
  const { t } = useTranslation();
  const infos = useMemo(
    () => body.map((v) => v.replace(/(\s\[.*?\])\(.*?\)/, "")),
    [body],
  );
  return (
    <Card shadow="md" p="lg">
      <Group>
        <Text fw="bold">{name}</Text>
        <Badge color="info">{date}</Badge>
        <Badge color={prerelease ? "warning" : "success"}>
          {prerelease ? t("Development") : t("Master")}
        </Badge>
        {current && <Badge color="info">{t("Installed")}</Badge>}
      </Group>
      <Divider my="sm"></Divider>
      <Text>{t("From newest to oldest:")}</Text>
      <List>
        {infos.map((v, idx) => (
          <List.Item key={idx}>{parseIssueLinks(v)}</List.Item>
        ))}
      </List>
    </Card>
  );
};

export default SystemReleasesView;
