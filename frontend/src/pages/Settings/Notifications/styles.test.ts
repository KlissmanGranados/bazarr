// @vitest-environment node
import { compileModule, phoneRule } from "@/components/tables/compileStyles";

const file = "pages/Settings/Notifications/Notifications.module.scss";

describe("Notifications styles", () => {
  it("keeps On/Off beside its switch in a 44px target on phones", () => {
    const body = phoneRule(compileModule(file), ".switch .mantine-Switch-body");

    expect(body).toContain("align-items: center");
    expect(body).toContain("min-height: 2.75rem");
  });

  it("does not stretch the switch label on phones", () => {
    expect(compileModule(file)).not.toContain(".mantine-Switch-label");
  });

  it("highlights the whole row of the selected event", () => {
    expect(compileModule(file)).toMatch(
      /\.event\[data-selected\]\s*\{\s*background-color/,
    );
  });
});
