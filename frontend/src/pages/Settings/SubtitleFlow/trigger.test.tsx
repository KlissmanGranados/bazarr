import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it } from "vitest";
import queryClient from "@/apis/queries";
import { customRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import SettingsSubtitleFlowView from ".";

const setup = ({ used, oauth }: { used: boolean; oauth: boolean }) => {
  window.history.pushState({}, "", "/?step=when");
  server.use(
    http.get("/api/system/settings", () =>
      HttpResponse.json({
        general: { theme: "auto", enabled_providers: [], use_plex: used },
        translator: {},
        whisperai: {},
        flow: { order: ["existing", "search", "translate", "audio"] },
        subsync: {},
      }),
    ),
    http.get("/api/system/languages", () => HttpResponse.json([])),
    http.get("/api/system/languages/profiles", () => HttpResponse.json([])),
    http.get("/api/plex/oauth/validate", () =>
      HttpResponse.json({
        data: { valid: oauth, auth_method: "oauth" },
      }),
    ),
    http.get("/api/plex/webhook/list", () =>
      HttpResponse.json({
        data: {
          webhooks: [],
          plex_pass_subscription: { has_webhooks_feature: true },
        },
      }),
    ),
  );
  customRender(<SettingsSubtitleFlowView />);
};

describe("Plex playback trigger in When it runs", () => {
  beforeEach(() => {
    queryClient.clear();
  });

  it("sets up the webhook when Plex is connected", async () => {
    setup({ used: true, oauth: true });

    expect(
      await screen.findByText("No webhooks found on your Plex server."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toHaveAttribute(
      "type",
      "button",
    );
    expect(
      screen.queryByText("Plex is not connected."),
    ).not.toBeInTheDocument();
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
  ])(
    "says Plex is not connected and links to it (enabled %s, signed in %s)",
    async (used, oauth) => {
      setup({ used, oauth });

      expect(
        await screen.findByText("Plex is not connected."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Open the Plex destination" }),
      ).toHaveAttribute("href", "/settings/notifications/plex");
      expect(
        screen.queryByRole("button", { name: "Add" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps the other options of the step", async () => {
    setup({ used: false, oauth: false });

    expect(
      await screen.findByRole("switch", { name: "Run on import" }),
    ).toBeInTheDocument();
  });
});
