import { msg } from "@/i18n";
import {
  flowSteps,
  groupNames,
  groupOf,
  partNames,
} from "@/pages/Settings/SubtitleFlow/flow";

const colors: Record<FlowStatus.Step, string> = {
  existing: "blue",
  search: "blue",
  audio: "yellow",
  sync: "cyan",
  translate: "green",
  fixes: "grape",
};

// Jobs that do not name their step are still told apart by their queue lane.
export const LANE_STEP: Record<FlowStatus.Lane, FlowStatus.Step> = {
  search: "search",
  translate: "translate",
  whisper: "audio",
};

const UNKNOWN_STEP = { label: msg("Subtitle flow"), color: "gray" };

/** Name, color and group of a step, in the words of the Subtitle flow screen. */
export const stepOf = (
  id: string | null | undefined,
): { label: string; color: string; group?: string } => {
  const step = flowSteps.find((known) => known === id);
  return step
    ? {
        label: partNames[step],
        color: colors[step],
        group: groupNames[groupOf(step)],
      }
    : UNKNOWN_STEP;
};
