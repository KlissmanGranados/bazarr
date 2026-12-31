import { useTranslation } from "react-i18next";
import { Container } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { UsePaginationQueryResult } from "@/apis/queries/hooks";
import { QueryPageTable } from "@/components";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import { msg } from "@/i18n";

interface Props<T extends History.Base> {
  name: keyof typeof texts;
  query: UsePaginationQueryResult<T>;
  columns: ColumnDef<T>[];
}

const texts = {
  Movies: {
    title: msg("Movies History"),
    empty: msg("Nothing Found in Movies History"),
  },
  Series: {
    title: msg("Series History"),
    empty: msg("Nothing Found in Series History"),
  },
};

const HistoryView = <T extends History.Base = History.Base>({
  columns,
  name,
  query,
}: Props<T>) => {
  const { t } = useTranslation();
  useDocumentTitle(`${t(texts[name].title)} - ${useInstanceName()}`);
  return (
    <Container fluid px={0}>
      <QueryPageTable
        tableStyles={{ emptyText: t(texts[name].empty) }}
        columns={columns}
        query={query}
      ></QueryPageTable>
    </Container>
  );
};

export default HistoryView;
