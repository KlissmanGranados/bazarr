// Name and color of each step of the subtitle flow, and the queue lane that runs it.
export const FLOW_STEPS: Record<
  FlowStatus.Step,
  { label: string; color: string }
> = {
  existing: { label: "Existing subtitles", color: "blue" },
  search: { label: "Search online", color: "blue" },
  translate: { label: "Translate", color: "green" },
  audio: { label: "Generate from audio", color: "yellow" },
};

// Jobs that do not name their step are still told apart by their queue lane.
export const LANE_STEP: Record<FlowStatus.Lane, FlowStatus.Step> = {
  search: "search",
  translate: "translate",
  whisper: "audio",
};

const UNKNOWN_STEP = { label: "Subtitle flow", color: "gray" };

export const stepOf = (step: string | null | undefined) =>
  FLOW_STEPS[step as FlowStatus.Step] ?? UNKNOWN_STEP;
