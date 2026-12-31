import { FunctionComponent, lazy, useMemo } from "react";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import {
  faClock,
  faCogs,
  faExclamationTriangle,
  faFilm,
  faLaptop,
  faPlay,
} from "@fortawesome/free-solid-svg-icons";
import { useBadges } from "@/apis/hooks";
import { useEnabledStatus } from "@/apis/hooks/site";
import App from "@/App";
import { Lazy } from "@/components/async";
import { msg } from "@/i18n";
import ActivityLayout from "@/pages/Activity/Layout";
import ActivityQueueView from "@/pages/Activity/Queue";
import Authentication from "@/pages/Authentication";
import BlacklistLayout from "@/pages/Blacklist/Layout";
import BlacklistMoviesView from "@/pages/Blacklist/Movies";
import BlacklistSeriesView from "@/pages/Blacklist/Series";
import Episodes from "@/pages/Episodes";
import NotFound from "@/pages/errors/NotFound";
import HistoryLayout from "@/pages/History/Layout";
import MoviesHistoryView from "@/pages/History/Movies";
import SeriesHistoryView from "@/pages/History/Series";
import MovieView from "@/pages/Movies";
import MovieDetailView from "@/pages/Movies/Details";
import SeriesView from "@/pages/Series";
import SettingsApplicationView from "@/pages/Settings/Application";
import SettingsGeneralView from "@/pages/Settings/General";
import SettingsJellyfinView from "@/pages/Settings/Jellyfin";
import SettingsLanguagesGeneralView from "@/pages/Settings/Languages/General";
import SettingsLanguagesLayout from "@/pages/Settings/Languages/Layout";
import SettingsLanguageProfilesView from "@/pages/Settings/Languages/Profiles";
import SettingsLibraryView from "@/pages/Settings/Library";
import SettingsMaintenanceView from "@/pages/Settings/Maintenance";
import SettingsNotificationsView from "@/pages/Settings/Notifications";
import SettingsPlexView from "@/pages/Settings/Plex";
import SettingsRadarrView from "@/pages/Settings/Radarr";
import SettingsSchedulerView from "@/pages/Settings/Scheduler";
import SettingsSonarrView from "@/pages/Settings/Sonarr";
import SettingsSubtitleFlowView from "@/pages/Settings/SubtitleFlow";
import SettingsUIView from "@/pages/Settings/UI";
import SystemAnnouncementsView from "@/pages/System/Announcements";
import SystemBackupsView from "@/pages/System/Backups";
import SystemLogsView from "@/pages/System/Logs";
import SystemReleasesView from "@/pages/System/Releases";
import SystemServicesView from "@/pages/System/Services";
import SystemTasksView from "@/pages/System/Tasks";
import WantedMoviesView from "@/pages/Wanted/Movies";
import WantedSeriesView from "@/pages/Wanted/Series";
import { Environment } from "@/utilities";
import Redirector from "./Redirector";
import { RouterNames } from "./RouterNames";
import { CustomRouteObject } from "./type";
import { RouterItemContext } from "./useRouteItems";

const HistoryStats = lazy(
  () => import("@/pages/History/Statistics/HistoryStats"),
);
const SystemStatusView = lazy(() => import("@/pages/System/Status"));

const toFlowStep = (step: string) => (
  <Navigate to={`/settings/subtitle-flow?step=${step}`} replace></Navigate>
);

const toNotifications = (server: string) => (
  <Navigate to={`/settings/notifications/${server}`} replace></Navigate>
);

const flowRedirects = (
  path: string,
  indexStep: string,
  pages: Record<string, string>,
): CustomRouteObject => ({
  path,
  hidden: true,
  children: [
    { index: true, element: toFlowStep(indexStep) },
    ...Object.entries(pages).map(([page, step]) => ({
      path: page,
      hidden: true,
      element: toFlowStep(step),
    })),
  ],
});

// Old addresses of the pages that live under Activity now.
const movedToActivity = (path: string, pages: string[]): CustomRouteObject => ({
  path,
  hidden: true,
  children: [
    {
      index: true,
      element: <Navigate to={`/activity/${path}`} replace></Navigate>,
    },
    ...pages.map((page) => ({
      path: page,
      hidden: true,
      element: <Navigate to={`/activity/${path}/${page}`} replace></Navigate>,
    })),
  ],
});

const useRoutes = (): CustomRouteObject[] => {
  const { data } = useBadges();
  const { sonarr, radarr } = useEnabledStatus();

  return useMemo(
    () => [
      {
        path: "/",
        element: <App></App>,
        children: [
          {
            index: true,
            element: <Redirector></Redirector>,
          },
          {
            icon: faPlay,
            name: msg("Series"),
            path: "series",
            badge: data?.sonarr_signalr,
            hidden: !sonarr,
            children: [
              {
                index: true,
                element: <SeriesView></SeriesView>,
              },
              {
                path: ":id",
                element: <Episodes></Episodes>,
              },
            ],
          },
          {
            icon: faFilm,
            name: msg("Movies"),
            path: "movies",
            badge: data?.radarr_signalr,
            hidden: !radarr,
            children: [
              {
                index: true,
                element: <MovieView></MovieView>,
              },
              {
                path: ":id",
                element: <MovieDetailView></MovieDetailView>,
              },
            ],
          },
          {
            icon: faClock,
            name: msg("Activity"),
            path: "activity",
            element: <ActivityLayout></ActivityLayout>,
            children: [
              {
                index: true,
                element: <Navigate to="queue" replace></Navigate>,
              },
              {
                path: "queue",
                name: msg("Queue"),
                element: <ActivityQueueView></ActivityQueueView>,
              },
              {
                path: "history",
                name: msg("History"),
                hidden: !sonarr && !radarr,
                element: <HistoryLayout></HistoryLayout>,
                children: [
                  {
                    index: true,
                    element: (
                      <Navigate
                        to={sonarr ? "series" : "movies"}
                        replace
                      ></Navigate>
                    ),
                  },
                  {
                    path: "series",
                    name: msg("Episodes"),
                    hidden: true,
                    element: <SeriesHistoryView></SeriesHistoryView>,
                  },
                  {
                    path: "movies",
                    name: msg("Movies"),
                    hidden: true,
                    element: <MoviesHistoryView></MoviesHistoryView>,
                  },
                  {
                    path: "stats",
                    name: msg("Statistics"),
                    hidden: true,
                    element: (
                      <Lazy>
                        <HistoryStats></HistoryStats>
                      </Lazy>
                    ),
                  },
                ],
              },
              {
                path: "blacklist",
                name: msg("Blacklist"),
                hidden: !sonarr && !radarr,
                element: <BlacklistLayout></BlacklistLayout>,
                children: [
                  {
                    index: true,
                    element: (
                      <Navigate
                        to={sonarr ? "series" : "movies"}
                        replace
                      ></Navigate>
                    ),
                  },
                  {
                    path: "series",
                    name: msg("Episodes"),
                    hidden: true,
                    element: <BlacklistSeriesView></BlacklistSeriesView>,
                  },
                  {
                    path: "movies",
                    name: msg("Movies"),
                    hidden: true,
                    element: <BlacklistMoviesView></BlacklistMoviesView>,
                  },
                ],
              },
            ],
          },
          movedToActivity("history", ["series", "movies", "stats"]),
          {
            icon: faExclamationTriangle,
            name: msg("Wanted"),
            path: "wanted",
            hidden: !sonarr && !radarr,
            children: [
              {
                name: msg("Episodes"),
                path: "series",
                badge: data?.episodes,
                hidden: !sonarr,
                element: <WantedSeriesView></WantedSeriesView>,
              },
              {
                name: msg("Movies"),
                path: "movies",
                badge: data?.movies,
                hidden: !radarr,
                element: <WantedMoviesView></WantedMoviesView>,
              },
            ],
          },
          movedToActivity("blacklist", ["series", "movies"]),
          {
            icon: faCogs,
            name: msg("Settings"),
            path: "settings",
            children: [
              {
                path: "library",
                name: msg("Library"),
                element: <SettingsLibraryView></SettingsLibraryView>,
                children: [
                  {
                    index: true,
                    element: <Navigate to="sonarr" replace></Navigate>,
                  },
                  {
                    path: "sonarr",
                    name: "Sonarr",
                    hidden: true,
                    element: <SettingsSonarrView></SettingsSonarrView>,
                  },
                  {
                    path: "radarr",
                    name: "Radarr",
                    hidden: true,
                    element: <SettingsRadarrView></SettingsRadarrView>,
                  },
                ],
              },
              // Old addresses of the media server pages, now destinations.
              {
                path: "integrations",
                hidden: true,
                children: [
                  { index: true, element: toNotifications("plex") },
                  {
                    path: "plex",
                    hidden: true,
                    element: toNotifications("plex"),
                  },
                  {
                    path: "jellyfin",
                    hidden: true,
                    element: toNotifications("jellyfin"),
                  },
                  {
                    path: "sonarr",
                    hidden: true,
                    element: (
                      <Navigate
                        to="/settings/library/sonarr"
                        replace
                      ></Navigate>
                    ),
                  },
                  {
                    path: "radarr",
                    hidden: true,
                    element: (
                      <Navigate
                        to="/settings/library/radarr"
                        replace
                      ></Navigate>
                    ),
                  },
                ],
              },
              {
                path: "languages",
                name: msg("Languages"),
                element: <SettingsLanguagesLayout></SettingsLanguagesLayout>,
                children: [
                  {
                    index: true,
                    element: <Navigate to="general" replace></Navigate>,
                  },
                  {
                    path: "general",
                    name: msg("Selection"),
                    hidden: true,
                    element: (
                      <SettingsLanguagesGeneralView></SettingsLanguagesGeneralView>
                    ),
                  },
                  {
                    path: "mappings",
                    hidden: true,
                    element: toFlowStep("existing"),
                  },
                  {
                    path: "profiles",
                    name: msg("Profiles"),
                    hidden: true,
                    element: (
                      <SettingsLanguageProfilesView></SettingsLanguageProfilesView>
                    ),
                  },
                ],
              },
              {
                path: "subtitle-flow",
                name: msg("Subtitle flow"),
                element: <SettingsSubtitleFlowView></SettingsSubtitleFlowView>,
              },
              // Old addresses of the settings that live in the flow steps now.
              flowRedirects("providers", "search", {
                subtitles: "search",
                translation: "translate",
                protection: "search",
                metadata: "search",
                advanced: "search",
              }),
              flowRedirects("subtitles", "after", {
                files: "after",
                general: "after",
                search: "when",
                processing: "after",
                translation: "translate",
              }),
              {
                path: "notifications",
                name: msg("Notifications"),
                children: [
                  {
                    index: true,
                    element: (
                      <SettingsNotificationsView></SettingsNotificationsView>
                    ),
                  },
                  {
                    path: "plex",
                    name: "Plex",
                    hidden: true,
                    element: <SettingsPlexView></SettingsPlexView>,
                  },
                  {
                    path: "jellyfin",
                    name: "Jellyfin",
                    hidden: true,
                    element: <SettingsJellyfinView></SettingsJellyfinView>,
                  },
                ],
              },
              {
                path: "application",
                name: msg("Application"),
                element: <SettingsApplicationView></SettingsApplicationView>,
                children: [
                  {
                    index: true,
                    element: <Navigate to="general" replace></Navigate>,
                  },
                  {
                    path: "general",
                    name: msg("General"),
                    hidden: true,
                    element: <SettingsGeneralView></SettingsGeneralView>,
                  },
                  {
                    path: "ui",
                    name: msg("UI"),
                    hidden: true,
                    element: <SettingsUIView></SettingsUIView>,
                  },
                  {
                    path: "scheduler",
                    name: msg("Scheduler"),
                    hidden: true,
                    element: <SettingsSchedulerView></SettingsSchedulerView>,
                  },
                  {
                    path: "maintenance",
                    name: msg("Maintenance"),
                    hidden: true,
                    element: (
                      <SettingsMaintenanceView></SettingsMaintenanceView>
                    ),
                  },
                ],
              },
              {
                path: "sonarr",
                hidden: true,
                element: (
                  <Navigate to="/settings/library/sonarr" replace></Navigate>
                ),
              },
              {
                path: "radarr",
                hidden: true,
                element: (
                  <Navigate to="/settings/library/radarr" replace></Navigate>
                ),
              },
              {
                path: "plex",
                hidden: true,
                element: toNotifications("plex"),
              },
              {
                path: "jellyfin",
                hidden: true,
                element: toNotifications("jellyfin"),
              },
              {
                path: "general",
                hidden: true,
                element: (
                  <Navigate
                    to="/settings/application/general"
                    replace
                  ></Navigate>
                ),
              },
              {
                path: "ui",
                hidden: true,
                element: (
                  <Navigate to="/settings/application/ui" replace></Navigate>
                ),
              },
              {
                path: "scheduler",
                hidden: true,
                element: (
                  <Navigate
                    to="/settings/application/scheduler"
                    replace
                  ></Navigate>
                ),
              },
              {
                path: "maintenance",
                hidden: true,
                element: (
                  <Navigate
                    to="/settings/application/maintenance"
                    replace
                  ></Navigate>
                ),
              },
            ],
          },
          {
            icon: faLaptop,
            name: msg("System"),
            path: "system",
            children: [
              {
                path: "tasks",
                name: msg("Tasks"),
                element: <SystemTasksView></SystemTasksView>,
              },
              {
                path: "logs",
                name: msg("Logs"),
                element: <SystemLogsView></SystemLogsView>,
              },
              {
                path: "services",
                name: msg("Services"),
                badge: data?.providers,
                element: <SystemServicesView></SystemServicesView>,
              },
              {
                path: "providers",
                hidden: true,
                element: <Navigate to="/system/services" replace></Navigate>,
              },
              {
                path: "backup",
                name: msg("Backups"),
                element: <SystemBackupsView></SystemBackupsView>,
              },
              {
                path: "status",
                name: msg("Status"),
                badge: data?.status,
                element: (
                  <Lazy>
                    <SystemStatusView></SystemStatusView>
                  </Lazy>
                ),
              },
              {
                path: "releases",
                name: msg("Releases"),
                element: <SystemReleasesView></SystemReleasesView>,
              },
              {
                path: "announcements",
                name: msg("Announcements"),
                badge: data?.announcements,
                element: <SystemAnnouncementsView></SystemAnnouncementsView>,
              },
            ],
          },
          {
            path: "*",
            hidden: true,
            element: <NotFound></NotFound>,
          },
        ],
      },
      {
        path: RouterNames.Auth,
        hidden: true,
        element: <Authentication></Authentication>,
      },
    ],
    [
      data?.episodes,
      data?.movies,
      data?.providers,
      data?.sonarr_signalr,
      data?.radarr_signalr,
      data?.announcements,
      data?.status,
      radarr,
      sonarr,
    ],
  );
};

export const Router: FunctionComponent = () => {
  const routes = useRoutes();

  // TODO: Move this outside the function component scope
  const router = useMemo(
    () =>
      createBrowserRouter(routes, {
        basename: Environment.baseUrl,
      }),
    [routes],
  );

  return (
    <RouterItemContext.Provider value={routes}>
      <RouterProvider router={router}></RouterProvider>
    </RouterItemContext.Provider>
  );
};
