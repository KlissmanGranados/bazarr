import React, { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  Collapse,
  Divider,
  Stack,
  Text,
} from "@mantine/core";
import {
  faCaretDown,
  faCloudDownloadAlt,
  faDownload,
  faInfoCircle,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { UseQueryResult } from "@tanstack/react-query";
import { isString } from "lodash";
import { Action } from "@/components";
import Language from "@/components/bazarr/Language";
import StateIcon from "@/components/StateIcon";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import PageTable from "@/components/tables/PageTable";
import { msg } from "@/i18n";
import { withModal } from "@/modules/modals";
import { providerName } from "@/pages/Settings/Providers/list";
import { GetItemId } from "@/utilities";

type SupportType = Item.Movie | Item.Episode;

interface Props<T extends SupportType> {
  download: (item: T, result: SearchResultType) => Promise<void>;
  query: (id?: number) => UseQueryResult<SearchResultType[] | undefined>;
  item: T;
}

const ManualSearchView = <T extends SupportType>(props: Props<T>) => {
  const { download, query: useSearch, item } = props;
  const { t } = useTranslation();

  const [searchStarted, setSearchStarted] = useState(false);

  const itemId = useMemo(() => GetItemId(item), [item]);

  const results = useSearch(searchStarted ? itemId : undefined);

  const haveResult = results.data !== undefined;

  const search = useCallback(() => {
    setSearchStarted(true);

    void results.refetch();
  }, [results]);

  const ReleaseInfoCell = React.memo(
    ({ releaseInfo }: { releaseInfo: string[] }) => {
      const [open, setOpen] = useState(false);

      const items = useMemo(
        () => releaseInfo.slice(1).map((v, idx) => <Text key={idx}>{v}</Text>),
        [releaseInfo],
      );

      if (releaseInfo.length === 0) {
        return <Text c="dimmed">{t("Cannot get release info")}</Text>;
      }

      return (
        <Stack gap={0} onClick={() => setOpen((o) => !o)}>
          <Text className="table-primary" span>
            {releaseInfo[0]}
            {releaseInfo.length > 1 && (
              <FontAwesomeIcon
                icon={faCaretDown}
                rotation={open ? 180 : undefined}
              ></FontAwesomeIcon>
            )}
          </Text>
          <Collapse expanded={open}>
            <>{items}</>
          </Collapse>
        </Stack>
      );
    },
  );

  const [Downloaded, setDownloaded] = useState({ id: "", state: false });

  const columns = useMemo<ColumnDef<SearchResultType>[]>(
    () => [
      {
        header: t("Score"),
        accessorKey: "score",
        cell: ({
          row: {
            original: { score },
          },
        }) => {
          return <Text className="table-no-wrap">{score}%</Text>;
        },
      },
      {
        header: t("Language"),
        accessorKey: "language",
        cell: ({
          row: {
            original: { language, hearingImpaired: hi, forced },
          },
        }) => {
          const lang: Language.Info = {
            code2: language,
            hi: hi === "True",
            forced: forced === "True",
            name: "",
          };
          return (
            <Badge>
              <Language.Text value={lang}></Language.Text>
            </Badge>
          );
        },
      },
      {
        header: t("Provider"),
        accessorKey: "provider",
        cell: ({
          row: {
            original: { provider, url },
          },
        }) => {
          const value = providerName(provider);

          if (url) {
            return (
              <Anchor
                className="table-no-wrap"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {value}
              </Anchor>
            );
          } else {
            return <Text>{value}</Text>;
          }
        },
      },
      {
        header: t("Release"),
        accessorKey: "releaseInfo",
        cell: ({
          row: {
            original: { releaseInfo },
          },
        }) => {
          return <ReleaseInfoCell releaseInfo={releaseInfo} />;
        },
      },
      {
        header: t("Uploader"),
        accessorKey: "uploader",
        cell: ({
          row: {
            original: { uploader },
          },
        }) => {
          return <Text className="table-no-wrap">{uploader ?? "-"}</Text>;
        },
      },
      {
        header: t("Match"),
        accessorKey: "matches",
        cell: (row) => {
          const { matches, dontMatches: dont } = row.row.original;
          return (
            <StateIcon
              matches={matches}
              dont={dont}
              isHistory={false}
            ></StateIcon>
          );
        },
      },
      {
        header: t("Get"),
        accessorKey: "subtitle",
        cell: ({ row }) => {
          const result = row.original;
          const isDownloaded = Downloaded.id === row.id && Downloaded.state;
          return (
            <Action
              label={t("Download")}
              icon={isDownloaded ? faCloudDownloadAlt : faDownload}
              color={isDownloaded ? "brand" : "secondary"}
              disabled={item === null}
              onClick={async () => {
                if (!item) return;

                setDownloaded({ id: row.id, state: true });
                await download(item, result);
              }}
            ></Action>
          );
        },
      },
    ],
    [download, item, ReleaseInfoCell, Downloaded, t],
  );

  const bSceneNameAvailable =
    isString(item.sceneName) && item.sceneName.length !== 0;

  const searchButtonText = useMemo(() => {
    if (results.isFetching) {
      return t("Searching");
    }

    return searchStarted ? t("Search Again") : t("Search");
  }, [results.isFetching, searchStarted, t]);

  return (
    <Stack>
      <Alert
        title={t("Resource")}
        color="secondary"
        icon={<FontAwesomeIcon icon={faInfoCircle}></FontAwesomeIcon>}
        styles={{ body: { minWidth: 0 } }}
      >
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>
          {item?.path}
        </Text>
        <Divider hidden={!bSceneNameAvailable} my="xs"></Divider>
        <Code
          block
          hidden={!bSceneNameAvailable}
          style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}
        >
          {item?.sceneName}
        </Code>
      </Alert>
      <Collapse expanded={haveResult && !results.isFetching}>
        <PageTable
          autoScroll={false}
          tableStyles={{ emptyText: t("No result"), placeholder: 10 }}
          columns={columns}
          data={results.data ?? []}
        ></PageTable>
      </Collapse>
      <Divider></Divider>
      <Button loading={results.isFetching} fullWidth onClick={search}>
        {searchButtonText}
      </Button>
    </Stack>
  );
};

export const MovieSearchModal = withModal<Props<Item.Movie>>(
  ManualSearchView,
  "movie-manual-search",
  { title: msg("Search Subtitles"), size: "calc(100vw - 4rem)" },
);
export const EpisodeSearchModal = withModal<Props<Item.Episode>>(
  ManualSearchView,
  "episode-manual-search",
  { title: msg("Search Subtitles"), size: "calc(100vw - 4rem)" },
);
