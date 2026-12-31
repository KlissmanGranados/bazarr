// @vitest-environment node
import { compileModule, phoneRule } from "@/components/tables/compileStyles";

const file = "pages/Settings/SubtitleFlow/SubtitleFlow.module.scss";

describe("Subtitle flow styles", () => {
  it("gives the step switch label a 44px target on phones", () => {
    const css = compileModule(file);

    expect(phoneRule(css, ".toggle .mantine-Switch-body")).toContain(
      "min-height: 2.75rem",
    );
    expect(phoneRule(css, ".toggle .mantine-Switch-body")).toContain(
      "min-width: 2.75rem",
    );
  });

  it("draws no focus box around the editor heading", () => {
    expect(compileModule(file)).toMatch(
      /\.heading:focus[^{]*\{\s*outline: none;/,
    );
  });

  it("keeps the full-width move buttons on phones", () => {
    expect(phoneRule(compileModule(file), ".move")).toContain(
      "min-height: 2.75rem",
    );
  });
});
