import { useMemo } from "react";
import {
  QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { usePaginationQuery } from "@/apis/queries/hooks";
import { QueryKeys } from "@/apis/queries/keys";
import api from "@/apis/raw";

// A search queues work at once; do not wait for the next poll to show it.
export const refreshFlowStatus = (client: QueryClient) =>
  client.invalidateQueries({
    queryKey: [QueryKeys.Subtitles, QueryKeys.FlowStatus],
  });

/** What failed, in the page the user is in. */
export const useRejectedSyncs = () => {
  const { data, ...rest } = usePaginationQuery(
    [QueryKeys.Subtitles, QueryKeys.Rejected],
    (param) => api.subtitles.rejected(param),
    false,
  );
  return { ...rest, data: data as RejectedSync.Page | undefined };
};

/** What an action on the target would reach now: items are settled meanwhile. */
export const useRejectedSyncCount = (target: RejectedSync.Target | null) =>
  useQuery({
    queryKey: [QueryKeys.Subtitles, QueryKeys.Rejected, "count", target],
    queryFn: target ? () => api.subtitles.countRejected(target) : skipToken,
  });

/** The newest failures, for a summary. */
export const useLatestRejectedSyncs = (length: number) =>
  useQuery({
    queryKey: [QueryKeys.Subtitles, QueryKeys.Rejected, "latest", length],
    queryFn: () => api.subtitles.rejected({ start: 0, length }),
  });

export const useRejectedSyncAction = () => {
  const client = useQueryClient();
  return useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Rejected],
    mutationFn: (param: {
      action: RejectedSync.Action;
      target: RejectedSync.Target;
      blacklist?: boolean;
    }) =>
      api.subtitles.actOnRejected(param.action, param.target, param.blacklist),
    onSuccess: () => {
      // retrying and deleting run as jobs
      void client.invalidateQueries({
        queryKey: [QueryKeys.Subtitles, QueryKeys.Rejected],
      });
      void client.invalidateQueries({
        queryKey: [QueryKeys.System, QueryKeys.Jobs],
      });
    },
  });
};

export const useSubtitleAction = () => {
  const client = useQueryClient();
  interface Param {
    action: string;
    form: FormType.ModifySubtitle;
  }
  return useMutation({
    mutationKey: [QueryKeys.Subtitles],
    mutationFn: (param: Param) =>
      api.subtitles.modify(param.action, param.form),

    onSuccess: (_, param) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.History],
      });

      // TODO: Query less
      const { type, id } = param.form;
      if (type === "episode") {
        client.invalidateQueries({
          queryKey: [QueryKeys.Series, id],
        });
      } else {
        client.invalidateQueries({
          queryKey: [QueryKeys.Movies, id],
        });
      }
    },
  });
};

export const useEpisodeSubtitleModification = () => {
  const client = useQueryClient();

  interface Param<T> {
    seriesId: number;
    episodeId: number;
    form: T;
  }

  const download = useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Episodes],

    mutationFn: (param: Param<FormType.Subtitle>) =>
      api.episodes.downloadSubtitles(
        param.seriesId,
        param.episodeId,
        param.form,
      ),

    onSuccess: (_, param) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.Series, param.seriesId],
      });
      void refreshFlowStatus(client);
    },
  });

  const remove = useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Episodes],

    mutationFn: (param: Param<FormType.DeleteSubtitle>) =>
      api.episodes.deleteSubtitles(param.seriesId, param.episodeId, param.form),

    onSuccess: (_, param) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.Series, param.seriesId],
      });
    },
  });

  const upload = useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Episodes],

    mutationFn: (param: Param<FormType.UploadSubtitle>) =>
      api.episodes.uploadSubtitles(param.seriesId, param.episodeId, param.form),

    onSuccess: (_, { seriesId }) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.Series, seriesId],
      });
    },
  });

  return { download, remove, upload };
};

export const useMovieSubtitleModification = () => {
  const client = useQueryClient();

  interface Param<T> {
    radarrId: number;
    form: T;
  }

  const download = useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Movies],

    mutationFn: (param: Param<FormType.Subtitle>) =>
      api.movies.downloadSubtitles(param.radarrId, param.form),

    onSuccess: (_, param) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.Movies, param.radarrId],
      });
      void refreshFlowStatus(client);
    },
  });

  const remove = useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Movies],

    mutationFn: (param: Param<FormType.DeleteSubtitle>) =>
      api.movies.deleteSubtitles(param.radarrId, param.form),

    onSuccess: (_, param) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.Movies, param.radarrId],
      });
    },
  });

  const upload = useMutation({
    mutationKey: [QueryKeys.Subtitles, QueryKeys.Movies],

    mutationFn: (param: Param<FormType.UploadSubtitle>) =>
      api.movies.uploadSubtitles(param.radarrId, param.form),

    onSuccess: (_, { radarrId }) => {
      client.invalidateQueries({
        queryKey: [QueryKeys.Movies, radarrId],
      });
    },
  });

  return { download, remove, upload };
};

export const useSubtitleInfos = (names: string[]) =>
  useQuery({
    queryKey: [QueryKeys.Subtitles, QueryKeys.Infos, names],

    queryFn: () => api.subtitles.info(names),
  });

export const useSubtitleContents = (subtitlePath: string) =>
  useQuery({
    queryKey: [QueryKeys.Subtitles, subtitlePath],
    queryFn: () => api.subtitles.contents(subtitlePath),
    staleTime: Infinity,
  });

export const useRefTracksByEpisodeId = (
  subtitlesPath: string,
  sonarrEpisodeId: number,
  isEpisode: boolean,
) =>
  useQuery({
    queryKey: [
      QueryKeys.Episodes,
      sonarrEpisodeId,
      QueryKeys.Subtitles,
      subtitlesPath,
    ],
    queryFn: () =>
      api.subtitles.getRefTracksByEpisodeId(subtitlesPath, sonarrEpisodeId),
    enabled: isEpisode,
  });

export const useRefTracksByMovieId = (
  subtitlesPath: string,
  radarrMovieId: number,
  isMovie: boolean,
) =>
  useQuery({
    queryKey: [
      QueryKeys.Movies,
      radarrMovieId,
      QueryKeys.Subtitles,
      subtitlesPath,
    ],
    queryFn: () =>
      api.subtitles.getRefTracksByMovieId(subtitlesPath, radarrMovieId),
    enabled: isMovie,
  });

const FLOW_STATUS_POLL_MS = 15_000;

export const useFlowStatus = (type: "episode" | "movie", ids: number[]) => {
  const query = useQuery({
    queryKey: [QueryKeys.Subtitles, QueryKeys.FlowStatus, type, ids],
    queryFn: () => api.subtitles.flowStatus(type, ids),
    enabled: ids.length > 0,
    refetchInterval: (q) =>
      q.state.data?.some(
        (item) => item.state === "queued" || item.state === "running",
      )
        ? FLOW_STATUS_POLL_MS
        : false,
  });

  const byId = useMemo(() => {
    const map = new Map<number, FlowStatus.Item>();
    query.data?.forEach((item) => map.set(item.id, item));
    return map;
  }, [query.data]);

  return { ...query, byId };
};

export const useSeriesFlowStatus = (ids: number[]) => {
  const query = useQuery({
    queryKey: [QueryKeys.Subtitles, QueryKeys.FlowStatus, "series", ids],
    queryFn: () => api.subtitles.seriesFlowStatus(ids),
    enabled: ids.length > 0,
    refetchInterval: (q) =>
      q.state.data?.some((item) => item.running.length > 0 || item.queued > 0)
        ? FLOW_STATUS_POLL_MS
        : false,
  });

  const byId = useMemo(() => {
    const map = new Map<number, FlowStatus.Series>();
    query.data?.forEach((item) => map.set(item.seriesId, item));
    return map;
  }, [query.data]);

  return { ...query, byId };
};
