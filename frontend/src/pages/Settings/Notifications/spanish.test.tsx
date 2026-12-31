import { http, HttpResponse } from "msw/http";
import { changeLanguage } from "@/i18n";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import SettingsNotificationsView from "./index";

describe("Notifications settings in Spanish", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/system/destinations", () =>
        HttpResponse.json({ data: [] }),
      ),
      http.get("/api/system/destinations/events", () =>
        HttpResponse.json({
          data: [
            {
              id: "subtitle.downloaded",
              label: "Subtitle downloaded",
              description: "A subtitle was downloaded from a provider.",
            },
          ],
          kinds: [],
        }),
      ),
    );
  });

  afterEach(async () => {
    await changeLanguage("en");
  });

  it("shows the screen and the event texts from the API in Spanish", async () => {
    await changeLanguage("es");
    customRender(<SettingsNotificationsView />);

    expect(
      await screen.findByText("Todavía no hay destinos"),
    ).toBeInTheDocument();
    expect(await screen.findAllByText("Subtítulo descargado")).not.toHaveLength(
      0,
    );
    expect(
      screen.getByText("Se descargó un subtítulo de un proveedor."),
    ).toBeInTheDocument();
  });
});
