import { FunctionComponent } from "react";
import { Link } from "react-router";
import { Anchor } from "@mantine/core";

interface Props {
  media: Pick<
    System.JobMedia,
    "series_id" | "media_id" | "title" | "season" | "episode" | "episode_title"
  > & { type: string };
  onNavigate?: () => void;
}

/** The episode or movie something is about, linked to its page. */
export const MediaLink: FunctionComponent<Props> = ({ media, onNavigate }) => (
  <Anchor
    component={Link}
    to={
      media.type === "movie"
        ? `/movies/${media.media_id}`
        : `/series/${media.series_id}`
    }
    onClick={onNavigate}
    size="sm"
    fw={600}
    style={{ overflowWrap: "anywhere" }}
  >
    {media.type === "movie"
      ? media.title
      : `${media.title} - ${media.season}x${String(media.episode).padStart(2, "0")} - ${media.episode_title}`}
  </Anchor>
);
