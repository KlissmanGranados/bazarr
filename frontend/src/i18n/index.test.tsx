import { useTranslation } from "react-i18next";
import { http, HttpResponse } from "msw/http";
import LanguageLoader from "@/App/LanguageLoader";
import { customRender, screen, waitFor } from "@/tests";
import server from "@/tests/mocks/node";
import i18next, {
  changeLanguage,
  resolveLanguage,
  startLanguage,
  t,
  useTranslatedOptions,
} from ".";

const mockLanguage = (language: string) =>
  server.use(
    http.get("/api/system/settings", () =>
      HttpResponse.json({ general: { theme: "auto", ui_language: language } }),
    ),
  );

const Sample = () => {
  const { t } = useTranslation();
  const [option] = useTranslatedOptions([{ label: "Dark", value: "dark" }]);
  return (
    <p>
      {t("Language")} / {option.label}
    </p>
  );
};

describe("interface language", () => {
  afterEach(async () => {
    localStorage.clear();
    vi.restoreAllMocks();
    await changeLanguage("en");
  });

  it("follows the browser on auto and falls back to English", () => {
    const languages = vi.spyOn(navigator, "languages", "get");

    languages.mockReturnValue(["fr-FR", "es-VE", "en"]);
    expect(resolveLanguage("auto")).toBe("es");
    expect(resolveLanguage(null)).toBe("es");
    expect(resolveLanguage("en")).toBe("en");

    languages.mockReturnValue(["fr-FR"]);
    expect(resolveLanguage("auto")).toBe("en");
    expect(resolveLanguage("unknown")).toBe("en");
  });

  it("applies the saved language and remembers it", async () => {
    mockLanguage("es");

    customRender(<Sample />);

    await waitFor(() => {
      expect(screen.getByText("Idioma / Oscuro")).toBeInTheDocument();
    });
    expect(document.documentElement.lang).toBe("es");
    expect(localStorage.getItem("bazarr-ui-language")).toBe("es");
  });

  it("starts in the remembered language before the settings arrive", async () => {
    localStorage.setItem("bazarr-ui-language", "es");

    await startLanguage();

    expect(i18next.language).toBe("es");
    expect(t("Language")).toBe("Idioma");
  });

  it("keeps the last language asked for when a catalog arrives late", async () => {
    await Promise.all([changeLanguage("es"), changeLanguage("en")]);

    expect(i18next.language).toBe("en");
  });

  it("shows the English text when there is no translation", async () => {
    await changeLanguage("es");

    expect(t("A text: nobody translated. {{name}}", { name: "X" })).toBe(
      "A text: nobody translated. X",
    );
  });

  it("renders nothing by itself", () => {
    const { container } = customRender(<LanguageLoader />);
    expect(container.querySelector("p")).toBeNull();
  });
});
