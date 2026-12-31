// @vitest-environment node
import { compileModule, phoneRule } from "./compileStyles";

const css = () => compileModule("components/tables/BaseTable.module.scss");

describe("BaseTable card styles", () => {
  it("keeps a label inside its own row on phones", () => {
    const phone = css();

    // An absolutely placed label adds no height, so a wrapped one ran into
    // the next row. A float inside its own formatting context adds it.
    expect(phoneRule(phone, ".cell[data-label]")).toContain(
      "display: flow-root",
    );
    const label = phoneRule(phone, ".cell[data-label]::before");
    expect(label).toContain("float: left");
    expect(label).not.toContain("position: absolute");
  });

  it("leaves the desktop table cells as they are", () => {
    const [desktop] = css().split("@media not all and (min-width: 48em)");

    expect(desktop).not.toContain(".cell");
  });
});
