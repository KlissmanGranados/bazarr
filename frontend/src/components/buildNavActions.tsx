import { useNavigate } from "react-router";
import { SpotlightActionData } from "@mantine/spotlight";
import { IconDefinition } from "@fortawesome/fontawesome-common-types";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { t as currentTranslation } from "@/i18n";
import {
  FlowStep,
  flowSteps,
  partNames,
} from "@/pages/Settings/SubtitleFlow/flow";
import { CustomRouteObject } from "@/Router/type";

// The other names people look a flow step up by.
const STEP_KEYWORDS: Record<FlowStep, string[]> = {
  existing: ["embedded"],
  search: ["providers"],
  audio: ["audio", "whisper"],
  sync: ["subsync", "synchronization"],
  translate: ["translation", "translator"],
  fixes: ["modifications", "sub-zero"],
};

// Words people look a page up by that its name does not say.
const PAGE_KEYWORDS: Record<string, string[]> = {
  "/system/services": ["providers", "translator", "audio engine", "health"],
};

export const buildNavActions = (
  routes: CustomRouteObject[],
  navigate: ReturnType<typeof useNavigate>,
  // The palette passes its own, so that its actions follow a language change.
  t: typeof currentTranslation = currentTranslation,
): SpotlightActionData[] => {
  const actions: SpotlightActionData[] = [];

  const walk = (
    routeList: CustomRouteObject[],
    parentPath: string,
    parentName?: string,
    parentIcon?: IconDefinition,
  ): void => {
    for (const route of routeList) {
      // Hidden routes are excluded from the sidebar, but named tab pages of
      // settings groups and of the Activity tabs should still be searchable.
      // Unnamed hidden routes (legacy redirects) stay excluded.
      const isActivityPage = parentPath.startsWith("/activity/");
      const isTabPage = isActivityPage || parentPath.startsWith("/settings");

      if (route.hidden && !(route.name && isTabPage)) {
        continue;
      }

      const fullPath = (
        route.path?.startsWith("/")
          ? route.path
          : route.path
            ? parentPath
              ? `${parentPath}/${route.path}`
              : `/${route.path}`
            : parentPath
      ).replace(/\/+/g, "/");

      if (fullPath.includes(":")) continue;

      if (
        route.name &&
        (route.element || route.children?.some((c) => c.index))
      ) {
        const icon = route.icon || parentIcon;
        actions.push({
          id: fullPath,
          // "Episodes" alone does not say which list it opens.
          label: isActivityPage
            ? t("{{section}}: {{page}}", {
                section: t(parentName ?? ""),
                page: t(route.name),
              })
            : t(route.name),
          description: parentName && t(parentName),
          keywords: PAGE_KEYWORDS[fullPath],
          leftSection: icon ? <FontAwesomeIcon icon={icon} /> : undefined,
          onClick: () => navigate(fullPath),
        });

        if (fullPath === "/settings/subtitle-flow") {
          flowSteps.forEach((step) =>
            actions.push({
              id: `${fullPath}?step=${step}`,
              label: t(partNames[step]),
              description: route.name && t(route.name),
              keywords: STEP_KEYWORDS[step],
              leftSection: icon ? <FontAwesomeIcon icon={icon} /> : undefined,
              onClick: () => navigate(`${fullPath}?step=${step}`),
            }),
          );
        }
      }

      if (route.children) {
        walk(
          route.children,
          fullPath,
          route.name || parentName,
          route.icon || parentIcon,
        );
      }
    }
  };

  walk(routes, "");
  return actions;
};
