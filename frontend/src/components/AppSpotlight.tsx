import { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { Image, rem } from "@mantine/core";
import {
  Spotlight,
  SpotlightActionData,
  SpotlightActionGroupData,
  useSpotlight,
} from "@mantine/spotlight";
import { useServerSearch } from "@/apis/hooks";
import { useRouteItems } from "@/Router/useRouteItems";
import { useDebouncedValue } from "@/utilities";
import { buildNavActions } from "./buildNavActions";
import { spotlightStore } from "./spotlight";

const AppSpotlight: FunctionComponent = () => {
  const { t } = useTranslation();

  const navigate = useNavigate();
  const routes = useRouteItems();
  const { query } = useSpotlight(spotlightStore);
  const debouncedQuery = useDebouncedValue(query, 300);
  const { data: searchResults } = useServerSearch(
    debouncedQuery,
    debouncedQuery.length >= 2,
  );

  const navActions = useMemo(
    () => buildNavActions(routes, navigate, t),
    [routes, navigate, t],
  );

  const searchActions = useMemo<SpotlightActionData[]>(() => {
    if (!searchResults?.length) return [];

    return searchResults.reduce<SpotlightActionData[]>((acc, v) => {
      if (v.sonarrSeriesId != null) {
        const link = `/series/${v.sonarrSeriesId}`;
        acc.push({
          id: link,
          label: `${v.title} (${v.year})`,
          description: t("Series"),
          leftSection: <Image src={v.poster} w={55} h={78} fit="cover" />,
          onClick: () => navigate(link),
        });
        return acc;
      }

      if (v.radarrId != null) {
        const link = `/movies/${v.radarrId}`;
        acc.push({
          id: link,
          label: `${v.title} (${v.year})`,
          description: t("Movie"),
          leftSection: <Image src={v.poster} w={55} h={78} fit="cover" />,
          onClick: () => navigate(link),
        });
        return acc;
      }

      return acc;
    }, []);
  }, [searchResults, navigate, t]);

  const actions = useMemo<
    (SpotlightActionData | SpotlightActionGroupData)[]
  >(() => {
    const result: (SpotlightActionData | SpotlightActionGroupData)[] = [];

    if (navActions.length > 0) {
      result.push({ group: t("Navigation"), actions: navActions });
    }

    if (searchActions.length > 0) {
      result.push({ group: t("Series & Movies"), actions: searchActions });
    }

    return result;
  }, [navActions, searchActions, t]);

  return (
    <Spotlight
      store={spotlightStore}
      actions={actions}
      nothingFound={t("No results found")}
      scrollable
      // Uniform row height so actions without a description (e.g. Series,
      // Movies) match the taller two-line ones; content stays centered and
      // long labels can still grow past it.
      styles={{ action: { minHeight: rem(52) } }}
    />
  );
};

export default AppSpotlight;
