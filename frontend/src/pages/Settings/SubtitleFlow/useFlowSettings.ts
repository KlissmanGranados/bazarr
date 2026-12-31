import { useEffect } from "react";
import { isEqual } from "lodash";
import {
  useFormActions,
  useStagedValues,
} from "@/pages/Settings/utilities/FormValues";
import {
  useBaseInput,
  useSettingValue,
} from "@/pages/Settings/utilities/hooks";
import { flowGroups, FlowStep } from "./flow";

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
  const order = {
    obtain: useStaged<string[]>("settings-flow-obtain_order", [
      ...flowGroups.obtain,
    ]),
    process: useStaged<string[]>("settings-flow-process_order", [
      ...flowGroups.process,
    ]),
  };
  const enabled = {
    existing: useStaged("settings-flow-existing_enabled", true),
    search: useStaged("settings-flow-search_enabled", true),
    audio: useStaged("settings-flow-audio_enabled", false),
    sync: useStaged("settings-flow-sync_enabled", false),
    translate: useStaged("settings-flow-translate_enabled", false),
    fixes: useStaged("settings-flow-fixes_enabled", false),
  };
  const waitFor = {
    existing: useStaged<string[]>("settings-flow-existing_wait_for", []),
    search: useStaged<string[]>("settings-flow-search_wait_for", []),
    audio: useStaged<string[]>("settings-flow-audio_wait_for", []),
    sync: useStaged<string[]>("settings-flow-sync_wait_for", []),
    translate: useStaged<string[]>("settings-flow-translate_wait_for", []),
    fixes: useStaged<string[]>("settings-flow-fixes_wait_for", []),
  };
  const setEnabled = (step: FlowStep, value: boolean) => {
    enabled[step].update(value);
  };

  return { order, enabled, waitFor, setEnabled };
};

const obtainOrderKey = "settings-flow-obtain_order";
const obtainKeys = flowGroups.obtain.flatMap((step) => [
  `settings-flow-${step}_enabled`,
  `settings-flow-${step}_wait_for`,
]);

/**
 * The server only validates the Obtain group when its order is posted, so the
 * order goes along with any staged switch or dependency of that group.
 */
export const useObtainOrderWithChanges = () => {
  const staged = useStagedValues();
  const { setValue, removeValue } = useFormActions();
  const saved = useSettingValue<string[]>(obtainOrderKey, { original: true });
  const needed = obtainKeys.some((key) => key in staged);
  const posted = obtainOrderKey in staged;
  const unchanged = posted && isEqual(staged[obtainOrderKey], saved);

  useEffect(() => {
    if (needed && !posted) {
      setValue(saved ?? [...flowGroups.obtain], obtainOrderKey);
    } else if (!needed && unchanged) {
      removeValue(obtainOrderKey);
    }
  }, [needed, posted, unchanged, saved, setValue, removeValue]);
};
