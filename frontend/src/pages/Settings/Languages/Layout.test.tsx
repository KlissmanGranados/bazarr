import { changeLanguage } from "@/i18n";
import { customRender, screen } from "@/tests";
import SettingsLanguagesLayout from "./Layout";

describe("SettingsLanguagesLayout", () => {
  afterEach(async () => {
    await changeLanguage("en");
  });

  it("names its tabs in Spanish", async () => {
    await changeLanguage("es");
    customRender(<SettingsLanguagesLayout />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Selección",
      "Perfiles",
    ]);
  });

  it("offers Selection and Profiles, without the old Mappings tab", () => {
    customRender(<SettingsLanguagesLayout />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Selection",
      "Profiles",
    ]);
  });
});
