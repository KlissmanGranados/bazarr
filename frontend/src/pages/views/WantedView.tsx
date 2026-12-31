import { useTranslation } from "react-i18next";
import { Container } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { faSearch } from "@fortawesome/free-solid-svg-icons";
import { useIsAnyActionRunning } from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { UsePaginationQueryResult } from "@/apis/queries/hooks";
import { QueryPageTable, Toolbox } from "@/components";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import { msg } from "@/i18n";

interface Props<T extends Wanted.Base> {
  name: keyof typeof texts;
  columns: ColumnDef<T>[];
  query: UsePaginationQueryResult<T>;
  searchAll: () => Promise<void>;
}

const texts = {
  Movies: {
    title: msg("Wanted Movies"),
    empty: msg("No missing Movies subtitles"),
  },
  Series: {
    title: msg("Wanted Series"),
    empty: msg("No missing Series subtitles"),
  },
};

const WantedView = <T extends Wanted.Base>({
  name,
  columns,
  query,
  searchAll,
}: Props<T>) => {
  const { t } = useTranslation();
  const dataCount = query.paginationStatus.totalCount;
  const hasTask = useIsAnyActionRunning();

  useDocumentTitle(`${t(texts[name].title)} - ${useInstanceName()}`);

  return (
    <Container fluid px={0}>
      <Toolbox>
        <Toolbox.Button
          disabled={hasTask || dataCount === 0}
          onClick={searchAll}
          icon={faSearch}
        >
          {t("Search All")}
        </Toolbox.Button>
      </Toolbox>
      <QueryPageTable
        tableStyles={{ emptyText: t(texts[name].empty) }}
        query={query}
        columns={columns}
      ></QueryPageTable>
    </Container>
  );
};

export default WantedView;
