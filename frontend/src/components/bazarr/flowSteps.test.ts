import { describe, expect, it } from "vitest";
import {
  flowSteps,
  groupNames,
  groupOf,
  partNames,
} from "@/pages/Settings/SubtitleFlow/flow";
import { stepOf } from "./flowSteps";

describe("stepOf", () => {
  it.each(flowSteps)(
    "names the %s step and its group as the Subtitle flow screen does",
    (step) => {
      expect(stepOf(step)).toMatchObject({
        label: partNames[step],
        group: groupNames[groupOf(step)],
      });
    },
  );

  it.each(["ocr", null, undefined])("has no group for %s", (step) => {
    expect(stepOf(step)).toEqual({ label: "Subtitle flow", color: "gray" });
  });
});
