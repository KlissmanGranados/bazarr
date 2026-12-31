import { customRender, screen } from "@/tests";
import SettingsLanguagesLayout from "./Layout";

describe("SettingsLanguagesLayout", () => {
  it("offers Selection and Profiles, without the old Mappings tab", () => {
    customRender(<SettingsLanguagesLayout />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Selection",
      "Profiles",
    ]);
  });
});
