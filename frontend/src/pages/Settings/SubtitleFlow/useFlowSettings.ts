import { useBaseInput } from "@/pages/Settings/utilities/hooks";
import { flowSteps } from "./flow";

export interface StagedSetting<T> {
  value: T;
  /** Stages the value, or clears the staged change when it is the saved one. */
  update: (value: T) => void;
}

const useStaged = <T>(settingKey: string, fallback: T): StagedSetting<T> => {
  const { value, update } = useBaseInput<object, T>({ settingKey });
  return { value: value ?? fallback, update };
};

/** The `flow.*` settings, read from and written to the staged form. */
export const useFlowSettings = () => {
  const order = useStaged<string[]>("settings-flow-order", [...flowSteps]);
  const enabled = {
    existing: useStaged("settings-flow-existing_enabled", true),
    search: useStaged("settings-flow-search_enabled", true),
    translate: useStaged("settings-flow-translate_enabled", false),
    audio: useStaged("settings-flow-audio_enabled", false),
  };
  const waitFor = {
    existing: useStaged<string[]>("settings-flow-existing_wait_for", []),
    search: useStaged<string[]>("settings-flow-search_wait_for", []),
    translate: useStaged<string[]>("settings-flow-translate_wait_for", []),
    audio: useStaged<string[]>("settings-flow-audio_wait_for", []),
  };
  // Other backend code still reads the old audio switch.
  const oldAudio = useStaged(
    "settings-general-use_whisper_fallback",
    enabled.audio.value,
  );

  const setEnabled = (step: (typeof flowSteps)[number], value: boolean) => {
    enabled[step].update(value);
    if (step === "audio") {
      oldAudio.update(value);
    }
  };

  return { order, enabled, waitFor, setEnabled };
};
