import { FunctionComponent } from "react";
import { useTranslation } from "react-i18next";
import { Container } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useSystemAnnouncements } from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { QueryOverlay } from "@/components/async";
import Table from "./table";

const SystemAnnouncementsView: FunctionComponent = () => {
  const { t } = useTranslation();
  const announcements = useSystemAnnouncements();

  const { data } = announcements;

  useDocumentTitle(
    `${t("Announcements")} - ${useInstanceName()} (${t("System")})`,
  );

  return (
    <QueryOverlay result={announcements}>
      <Container fluid px={0}>
        <Table announcements={data ?? []}></Table>
      </Container>
    </QueryOverlay>
  );
};

export default SystemAnnouncementsView;
