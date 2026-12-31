import { FunctionComponent, useCallback, useMemo, useRef } from "react";
import { Navigate, useParams } from "react-router";
import { Container, Group, Menu, Stack } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { showNotification } from "@mantine/notifications";
import {
  faCloudUploadAlt,
  faHand,
  faHardDrive,
  faHistory,
  faSearch,
  faSync,
  faToolbox,
  faUser,
  faWrench,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { isNumber } from "lodash";
import {
  useDownloadMovieSubtitles,
  useFlowStatus,
  useIsMovieActionRunning,
  useMoviesProvider,
} from "@/apis/hooks";
import {
  useMovieAction,
  useMovieById,
  useMovieModification,
} from "@/apis/hooks/movies";
import { useInstanceName } from "@/apis/hooks/site";
import { Toolbox, UploadDropzone } from "@/components";
import { QueryOverlay } from "@/components/async";
import FlowStatusBadge from "@/components/FlowStatusBadge";
import { ItemEditModal } from "@/components/forms/ItemEditForm";
import { MovieUploadModal } from "@/components/forms/MovieUploadForm";
import { MovieHistoryModal, SubtitleToolsModal } from "@/components/modals";
import { MovieSearchModal } from "@/components/modals/ManualSearchModal";
import { useModals } from "@/modules/modals";
import { notification, task, TaskGroup } from "@/modules/task";
import ItemOverview from "@/pages/views/ItemOverview";
import { RouterNames } from "@/Router/RouterNames";
import { useLanguageProfileBy } from "@/utilities/languages";
import Table from "./table";

const MovieDetailView: FunctionComponent = () => {
  const param = useParams();
  const id = Number.parseInt(param.id ?? "");
  const movieQuery = useMovieById(id);
  const { data: movie, isFetched } = movieQuery;

  const profile = useLanguageProfileBy(movie?.profileId);

  const modals = useModals();

  const mutation = useMovieModification();
  const { mutateAsync: action } = useMovieAction();
  const { mutateAsync: downloadAsync } = useDownloadMovieSubtitles();
  const download = useCallback(
    (item: Item.Movie, result: SearchResultType) => {
      const {
        language,
        hearingImpaired: hi,
        forced,
        provider,
        subtitle,
        originalFormat,
      } = result;
      const { radarrId } = item;

      return downloadAsync({
        radarrId,
        form: {
          language,
          hi,
          forced,
          provider,
          subtitle,
          originalFormat,
        },
      });
    },
    [downloadAsync],
  );

  const onDrop = useCallback(
    (files: File[]) => {
      if (movie && profile) {
        modals.openContextModal(MovieUploadModal, {
          files,
          movie,
        });
      } else {
        showNotification(
          notification.warn(
            "Cannot Upload Files",
            "movie or language profile is not ready",
          ),
        );
      }
    },
    [modals, movie, profile],
  );

  const hasTask = useIsMovieActionRunning();

  const flowStatusIds = useMemo(() => (isNaN(id) ? [] : [id]), [id]);
  const { byId: flowStatusById, dataUpdatedAt: flowStatusAt } = useFlowStatus(
    "movie",
    flowStatusIds,
  );

  useDocumentTitle(
    `${movie?.title ?? "Unknown Movie"} - ${useInstanceName()} (Movies)`,
  );

  const openDropzone = useRef<VoidFunction>(null);

  if (isNaN(id) || (isFetched && !movie)) {
    return <Navigate to={RouterNames.NotFound}></Navigate>;
  }

  const allowEdit = movie?.profileId !== undefined;

  return (
    <Container fluid px={0}>
      <QueryOverlay result={movieQuery}>
        <UploadDropzone
          openRef={openDropzone}
          active={profile !== undefined}
          onDrop={onDrop}
        ></UploadDropzone>
        <Toolbox>
          <Group gap="xs">
            <Toolbox.Button
              icon={faSync}
              disabled={hasTask}
              onClick={async () => {
                if (movie) {
                  await action({
                    action: "sync",
                    radarrId: id,
                  });
                }
              }}
            >
              Sync
            </Toolbox.Button>
            <Toolbox.Button
              icon={faHardDrive}
              disabled={hasTask}
              onClick={() => {
                if (movie) {
                  task.create(movie.title, TaskGroup.ScanDisk, action, {
                    action: "scan-disk",
                    radarrId: id,
                  });
                }
              }}
            >
              Scan Disk
            </Toolbox.Button>
            <Toolbox.Button
              icon={faSearch}
              disabled={!isNumber(movie?.profileId)}
              loading={hasTask}
              onClick={async () => {
                if (movie) {
                  await action({
                    action: "search-missing",
                    radarrId: id,
                  });
                }
              }}
            >
              Search
            </Toolbox.Button>
            <Menu withinPortal>
              <Menu.Target>
                <Toolbox.Button icon={faHand}>Manual</Toolbox.Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  mih={{ base: 44, sm: "auto" }}
                  leftSection={<FontAwesomeIcon icon={faUser} />}
                  disabled={!isNumber(movie?.profileId) || hasTask}
                  onClick={() => {
                    if (movie) {
                      modals.openContextModal(MovieSearchModal, {
                        item: movie,
                        download,
                        query: useMoviesProvider,
                      });
                    }
                  }}
                >
                  Manual Search
                </Menu.Item>
                <Menu.Item
                  mih={{ base: 44, sm: "auto" }}
                  leftSection={<FontAwesomeIcon icon={faCloudUploadAlt} />}
                  disabled={!allowEdit || movie.profileId === null || hasTask}
                  onClick={() => openDropzone.current?.()}
                >
                  Upload
                </Menu.Item>
                <Menu.Item
                  mih={{ base: 44, sm: "auto" }}
                  leftSection={<FontAwesomeIcon icon={faToolbox} />}
                  disabled={hasTask}
                  onClick={() => {
                    if (movie) {
                      modals.openContextModal(SubtitleToolsModal, {
                        payload: [movie],
                      });
                    }
                  }}
                >
                  Mass Edit
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
          <Group gap="xs">
            <Toolbox.Button
              icon={faWrench}
              disabled={hasTask}
              onClick={() => {
                if (movie) {
                  modals.openContextModal(
                    ItemEditModal,
                    {
                      item: movie,
                      mutation,
                    },
                    { title: movie.title },
                  );
                }
              }}
            >
              Edit Movie
            </Toolbox.Button>
            <Toolbox.Button
              icon={faHistory}
              disabled={hasTask}
              onClick={() => {
                if (movie) {
                  modals.openContextModal(MovieHistoryModal, { movie });
                }
              }}
            >
              History
            </Toolbox.Button>
          </Group>
        </Toolbox>
        <Stack>
          <FlowStatusBadge
            status={flowStatusById.get(id)}
            now={flowStatusAt || undefined}
          />
          <ItemOverview item={movie ?? null} details={[]}></ItemOverview>
          <Table movie={movie ?? null} disabled={hasTask}></Table>
        </Stack>
      </QueryOverlay>
    </Container>
  );
};

export default MovieDetailView;
