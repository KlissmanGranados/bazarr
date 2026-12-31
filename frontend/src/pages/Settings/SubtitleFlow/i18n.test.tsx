import { act } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { afterEach, describe, expect, it } from "vitest";
import { changeLanguage } from "@/i18n";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import SettingsSubtitleFlowView from ".";

describe("Subtitle flow in Spanish", () => {
  afterEach(async () => {
    await act(() => changeLanguage("en"));
  });

  it("translates the screen and follows a language change", async () => {
    server.use(
      http.get("/api/system/settings", () =>
        HttpResponse.json({
          general: { theme: "auto", enabled_providers: [] },
          translator: {},
          whisperai: {},
          flow: {
            obtain_order: ["existing", "search", "audio"],
            process_order: ["sync", "translate", "fixes"],
            existing_enabled: true,
            search_enabled: true,
          },
          subsync: {},
        }),
      ),
      http.get("/api/system/languages", () => HttpResponse.json([])),
      http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
    );
    customRender(<SettingsSubtitleFlowView />);
    expect(
      await screen.findByRole("switch", { name: "Use Search online" }),
    ).toBeInTheDocument();

    await act(() => changeLanguage("es"));

    expect(
      screen.getByRole("switch", { name: "Usar Buscar en línea" }),
    ).toBeInTheDocument();
    // Summaries and warnings are built by the helpers in flow.ts.
    expect(screen.getByText("Ningún proveedor activado")).toBeInTheDocument();
    expect(screen.getByText("Se ejecuta primero")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Traducir está desactivado: no hay segunda ronda, así que solo se usa un subtítulo en el idioma deseado.",
      ),
    ).toBeInTheDocument();
  });
});
