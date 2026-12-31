import { notifications } from "@mantine/notifications";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import SettingsSubtitleFlowView from ".";

describe("Refused save", () => {
  it("shows one toast with the server message", async () => {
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
      http.post(
        "/api/system/settings",
        () =>
          new HttpResponse(
            "Subtitle flow: circular dependency (Search -> Generate from audio -> Search)",
            {
              status: 406,
            },
          ),
      ),
    );
    notifications.clean();
    customRender(<SettingsSubtitleFlowView />);

    await userEvent.click(
      await screen.findByRole("switch", { name: "Use Search online" }),
    );
    await userEvent.click(screen.getByRole("button", { name: /^Save/ }));

    expect(
      await screen.findByText(
        "Subtitle flow: circular dependency (Search -> Generate from audio -> Search)",
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Save failed")).toHaveLength(1);
    expect(screen.queryByText(/Error 406/)).not.toBeInTheDocument();
  });
});
