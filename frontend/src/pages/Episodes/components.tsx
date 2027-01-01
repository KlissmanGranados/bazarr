import { FunctionComponent, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Badge, Group, MantineColor, Tooltip } from "@mantine/core";
import { useEpisodeSubtitleModification, useLanguages } from "@/apis/hooks";
import { AudioList } from "@/components/bazarr";
import Language from "@/components/bazarr/Language";
import SubtitleOrigin from "@/components/bazarr/SubtitleOrigin";
import SubtitleToolsMenu from "@/components/SubtitleToolsMenu";
import { toPython } from "@/utilities";

interface Props {
  seriesId: number;
  episodeId: number;
  mediaTitle?: string;
  missing?: boolean;
  subtitle: Subtitle;
}

export const Subtitle: FunctionComponent<Props> = ({
  seriesId,
  episodeId,
  mediaTitle,
  missing = false,
  subtitle,
}) => {
  // Re-renders the badge when the language changes.
  useTranslation();
  const { remove, download } = useEpisodeSubtitleModification();

  const [opened, setOpen] = useState(false);

  const isEmbedded = subtitle.path === null;

  const variant: MantineColor | undefined = useMemo(() => {
    if (opened && !isEmbedded) {
      return "highlight";
    } else if (missing) {
      return "warning";
    } else if (isEmbedded) {
      return "disabled";
    }
  }, [isEmbedded, missing, opened]);

  const selections = useMemo<FormType.ModifySubtitle[]>(() => {
    const list: FormType.ModifySubtitle[] = [];

    if (!missing) {
      list.push({
        id: episodeId,
        subtitlesId: subtitle.id,
        type: "episode",
        language: subtitle.code2,
        path: subtitle.path ?? null,
        mediaTitle,
        forced: toPython(subtitle.forced),
        hi: toPython(subtitle.hi),
      });
    }

    return list;
  }, [
    episodeId,
    missing,
    subtitle.id,
    subtitle.code2,
    subtitle.path,
    subtitle.forced,
    subtitle.hi,
    mediaTitle,
  ]);

  return (
    <SubtitleToolsMenu
      menu={{
        trigger: "hover",
        onOpen: () => setOpen(true),
        onClose: () => setOpen(false),
      }}
      selections={selections}
      canBlacklist={(subtitle.origin?.kind ?? "downloaded") === "downloaded"}
      onAction={async (action, blacklist) => {
        if (action === "search") {
          await download.mutateAsync({
            seriesId,
            episodeId,
            form: {
              language: subtitle.code2,
              hi: subtitle.hi,
              forced: subtitle.forced,
            },
          });
        } else if (action === "delete" && subtitle.path) {
          await remove.mutateAsync({
            seriesId,
            episodeId,
            form: {
              language: subtitle.code2,
              hi: subtitle.hi,
              forced: subtitle.forced,
              path: subtitle.path,
              blacklist,
            },
          });
        }
      }}
    >
      <Badge variant={variant}>
        {missing ? (
          <Trans
            i18nKey="<1></1> missing"
            components={{
              1: <Language.Text span value={subtitle} long={false} />,
            }}
          />
        ) : (
          <>
            <Language.Text span value={subtitle} long={false}></Language.Text>{" "}
            <SubtitleOrigin origin={subtitle.origin}></SubtitleOrigin>
          </>
        )}
      </Badge>
    </SubtitleToolsMenu>
  );
};

interface AudioCellProps {
  audios: Language.Info[];
  episodeOverride?: string | null;
  seriesOverride?: string | null;
}

// Effective audio language: episode override > series override > Sonarr
export const AudioCell: FunctionComponent<AudioCellProps> = ({
  audios,
  episodeOverride,
  seriesOverride,
}) => {
  const { t } = useTranslation();
  const { data: languages } = useLanguages();
  const override = episodeOverride || seriesOverride;

  if (!override) {
    return <AudioList audios={audios}></AudioList>;
  }

  const name =
    languages?.find((v) => v.code2 === override)?.name ??
    override.toUpperCase();

  return (
    <Group gap="xs">
      <Badge color="info">{name}</Badge>
      <Tooltip label={t("Set in Bazarr, overrides Sonarr")}>
        <Badge variant="outline" color="info" size="xs">
          {t("edited")}
        </Badge>
      </Tooltip>
    </Group>
  );
};
