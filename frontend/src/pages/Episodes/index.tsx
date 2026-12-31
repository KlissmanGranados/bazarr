import {
  FunctionComponent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router";
import { Container, Group, Menu, Stack } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { showNotification } from "@mantine/notifications";
import {
  faAdjust,
  faBriefcase,
  faCalendar,
  faCircleChevronDown,
  faCircleChevronRight,
  faCloudUploadAlt,
  faHand,
  faHardDrive,
  faHdd,
  faPlay,
  faSearch,
  faStop,
  faSync,
  faTriangleExclamation,
  faWrench,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  useEpisodesBySeriesId,
  useIsAnyActionRunning,
  useSeriesAction,
  useSeriesById,
  useSeriesModification,
} from "@/apis/hooks";
import { useInstanceName } from "@/apis/hooks/site";
import { Toolbox, UploadDropzone } from "@/components";
import { QueryOverlay } from "@/components/async";
import { ItemEditModal } from "@/components/forms/ItemEditForm";
import { SeriesUploadModal } from "@/components/forms/SeriesUploadForm";
import { SubtitleToolsModal } from "@/components/modals";
import { type AppTable as TableInstance } from "@/components/tables/features";
import { useModals } from "@/modules/modals";
import { notification, task, TaskGroup } from "@/modules/task";
import { seriesTypeOptions } from "@/pages/Settings/options";
import ItemOverview from "@/pages/views/ItemOverview";
import { RouterNames } from "@/Router/RouterNames";
import { useLanguageProfileBy } from "@/utilities/languages";
import Table from "./table";

const SeriesEpisodesView: FunctionComponent = () => {
  const { t } = useTranslation();
  const params = useParams();
  const id = Number.parseInt(params.id as string);

  const seriesQuery = useSeriesById(id);
  const episodesQuery = useEpisodesBySeriesId(id);

  const { data: episodes } = episodesQuery;
  const { data: series, isFetched } = seriesQuery;

  const mutation = useSeriesModification();
  const { mutateAsync: action } = useSeriesAction();
  const available = episodes?.length !== 0;

  const details = useMemo(
    () => [
      {
        icon: faHdd,
        text: t("{{count}} files", {
          count: series?.episodeFileCount,
        }),
      },
      {
        icon: faTriangleExclamation,
        text: t("{{count}} episodes missing subtitles", {
          count: series?.episodeMissingCount,
        }),
      },
      {
        icon: series?.ended ? faStop : faPlay,
        text: series?.ended ? t("Ended") : t("Continuing"),
      },
      ...(series?.lastAired
        ? [
            {
              icon: faCalendar,
              text: series.ended
                ? t("Last aired on: {{date}}", { date: series.lastAired })
                : t("Last known airdate: {{date}}", { date: series.lastAired }),
            },
          ]
        : []),
      {
        icon: faAdjust,
        text: t(
          seriesTypeOptions.find((type) => type.value === series?.seriesType)
            ?.label ??
            series?.seriesType ??
            "",
        ),
      },
    ],
    [series, t],
  );

  const modals = useModals();

  const profile = useLanguageProfileBy(series?.profileId);

  const hasTask = useIsAnyActionRunning();

  const onDrop = useCallback(
    (files: File[]) => {
      if (series && profile) {
        modals.openContextModal(SeriesUploadModal, {
          files,
          series,
        });
      } else {
        showNotification(
          notification.warn(
            t("Cannot Upload Files"),
            t("series or language profile is not ready"),
          ),
        );
      }
    },
    [modals, profile, series, t],
  );

  useDocumentTitle(
    `${series?.title ?? t("Unknown Series")} - ${useInstanceName()} (${t("Series")})`,
  );

  const tableRef = useRef<TableInstance<Item.Episode> | null>(null);

  const [isAllRowExpanded, setIsAllRowExpanded] = useState(false);

  const openDropzone = useRef<VoidFunction>(null);

  if (isNaN(id) || (isFetched && !series)) {
    return <Navigate to={RouterNames.NotFound}></Navigate>;
  }

  return (
    <Container px={0} fluid>
      <QueryOverlay result={seriesQuery}>
        <UploadDropzone
          openRef={openDropzone}
          active={profile !== undefined}
          onDrop={onDrop}
        ></UploadDropzone>
        <Toolbox>
          <Group gap="xs">
            <Toolbox.Button
              icon={faSync}
              disabled={!available || hasTask}
              onClick={async () => {
                if (series) {
                  await action({
                    action: "sync",
                    seriesId: id,
                  });
                }
              }}
            >
              {t("Sync")}
            </Toolbox.Button>
            <Toolbox.Button
              icon={faHardDrive}
              disabled={!available || hasTask}
              onClick={() => {
                if (series) {
                  task.create(series.title, TaskGroup.ScanDisk, action, {
                    action: "scan-disk",
                    seriesId: id,
                  });
                }
              }}
            >
              {t("Scan Disk")}
            </Toolbox.Button>
            <Toolbox.Button
              icon={faSearch}
              onClick={async () => {
                if (series) {
                  await action({
                    action: "search-missing",
                    seriesId: id,
                  });
                }
              }}
              disabled={
                series === undefined ||
                series.episodeFileCount === 0 ||
                series.profileId === null ||
                !available
              }
              loading={hasTask}
            >
              {t("Search")}
            </Toolbox.Button>
            <Menu withinPortal>
              <Menu.Target>
                <Toolbox.Button icon={faHand}>{t("Manual")}</Toolbox.Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  mih={{ base: 44, sm: "auto" }}
                  leftSection={<FontAwesomeIcon icon={faCloudUploadAlt} />}
                  disabled={
                    series === undefined ||
                    series.episodeFileCount === 0 ||
                    series.profileId === null ||
                    !available ||
                    hasTask
                  }
                  onClick={() => openDropzone.current?.()}
                >
                  {t("Upload")}
                </Menu.Item>
                <Menu.Item
                  mih={{ base: 44, sm: "auto" }}
                  leftSection={<FontAwesomeIcon icon={faBriefcase} />}
                  disabled={
                    series === undefined ||
                    series.episodeFileCount === 0 ||
                    !available ||
                    hasTask
                  }
                  onClick={() => {
                    if (episodes) {
                      modals.openContextModal(SubtitleToolsModal, {
                        payload: episodes,
                      });
                    }
                  }}
                >
                  {t("Mass Edit")}
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
          <Group gap="xs">
            <Toolbox.Button
              icon={faWrench}
              disabled={hasTask}
              onClick={() => {
                if (series) {
                  modals.openContextModal(
                    ItemEditModal,
                    {
                      item: series,
                      mutation,
                    },
                    { title: series.title },
                  );
                }
              }}
            >
              {t("Edit Series")}
            </Toolbox.Button>
            <Toolbox.Button
              icon={
                isAllRowExpanded ? faCircleChevronRight : faCircleChevronDown
              }
              onClick={() => {
                tableRef.current?.toggleAllRowsExpanded();
              }}
            >
              {isAllRowExpanded ? t("Collapse All") : t("Expand All")}
            </Toolbox.Button>
          </Group>
        </Toolbox>
        <Stack>
          <ItemOverview item={series ?? null} details={details}></ItemOverview>
          <QueryOverlay result={episodesQuery}>
            <Table
              ref={tableRef}
              episodes={episodes ?? null}
              seriesAudioOverride={series?.audioLanguageOverride}
              disabled={hasTask || !series || series.profileId === null}
              onAllRowsExpandedChanged={setIsAllRowExpanded}
            ></Table>
          </QueryOverlay>
        </Stack>
      </QueryOverlay>
    </Container>
  );
};

export default SeriesEpisodesView;
