import { FunctionComponent, useMemo, useState } from "react";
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
      onAction={async (action) => {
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
            },
          });
        }
      }}
    >
      <Badge variant={variant}>
        <Language.Text span value={subtitle} long={false}></Language.Text>{" "}
        {missing ? (
          "missing"
        ) : (
          <SubtitleOrigin origin={subtitle.origin}></SubtitleOrigin>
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
      <Tooltip label="Set in Bazarr, overrides Sonarr">
        <Badge variant="outline" color="info" size="xs">
          edited
        </Badge>
      </Tooltip>
    </Group>
  );
};
