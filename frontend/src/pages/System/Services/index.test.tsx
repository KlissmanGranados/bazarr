import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { vi } from "vitest";
import { customRender, screen, waitFor, within } from "@/tests";
import server from "@/tests/mocks/node";
import SystemServicesView from ".";

const service = (values: Partial<System.Service>): System.Service => ({
  kind: "provider",
  name: "addic7ed",
  label: "addic7ed",
  status: "ok",
  reason: null,
  since: null,
  retry: null,
  ...values,
});

const translator = service({
  kind: "translator",
  name: "libretranslate",
  label: "LibreTranslate",
});

const audio = service({
  kind: "audio",
  name: "whisperai",
  label: "Local Whisper",
});

const since = "2026-12-31T13:20:00+00:00";

const serve = (...data: System.Service[]) =>
  server.use(
    http.get("/api/system/services", () => HttpResponse.json({ data })),
  );

const group = (name: string) => screen.getByRole("region", { name });

const row = async (name: string) => {
  const cell = await screen.findByRole("cell", { name });
  return within(cell.closest("tr") as HTMLElement);
};

describe("System Services", () => {
  it("lists the three groups in order", async () => {
    serve(service({}), translator, audio);

    customRender(<SystemServicesView />);

    expect((await row("Addic7ed")).getByText("Available")).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading").map((heading) => heading.textContent),
    ).toEqual(["Providers", "Translator", "Audio engine"]);
    expect(
      within(group("Translator")).getByText("LibreTranslate"),
    ).toBeInTheDocument();
    expect(
      within(group("Audio engine")).getByText("Local Whisper"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/step is off/)).not.toBeInTheDocument();
  });

  it("shows why a provider is throttled and when it is tried again", async () => {
    serve(
      service({
        status: "throttled",
        reason: "TooManyRequests",
        retry: "in 3 hours",
      }),
    );

    customRender(<SystemServicesView />);

    const cells = await row("Addic7ed");
    expect(cells.getByText("Throttled")).toBeInTheDocument();
    expect(cells.getByText("TooManyRequests")).toBeInTheDocument();
    expect(cells.getByText("in 3 hours")).toBeInTheDocument();
  });

  it("shows why and since when a service is unavailable", async () => {
    serve({
      ...translator,
      status: "unavailable",
      reason: "Connection refused",
      since,
    });

    customRender(<SystemServicesView />);

    const cells = await row("LibreTranslate");
    expect(cells.getByText("Unavailable")).toBeInTheDocument();
    expect(cells.getByText("Connection refused")).toBeInTheDocument();
    expect(
      cells.getByText(new Date(since).toLocaleString()),
    ).toBeInTheDocument();
  });

  it("says when no provider is enabled", async () => {
    serve(translator, audio);

    customRender(<SystemServicesView />);

    expect(
      await screen.findByText("No provider is enabled"),
    ).toBeInTheDocument();
  });

  it.each([
    ["Translator", "Translate", "translate", audio],
    ["Audio engine", "Generate from audio", "audio", translator],
  ])(
    "says the step of the %s group is off and links to it",
    async (name, step, id, other) => {
      serve(service({}), other);

      customRender(<SystemServicesView />);

      await row("Addic7ed");
      const off = within(group(name));
      expect(off.getByText(`The ${step} step is off.`)).toBeInTheDocument();
      expect(
        off.getByRole("link", {
          name: `Open the ${step} step in the Subtitle flow`,
        }),
      ).toHaveAttribute("href", `/settings/subtitle-flow?step=${id}`);
      expect(screen.getAllByText(/step is off/)).toHaveLength(1);
    },
  );

  it("asks for the services again on Refresh", async () => {
    const requests = vi.fn();
    server.use(
      http.get("/api/system/services", () => {
        requests();
        return HttpResponse.json({ data: [service({})] });
      }),
    );
    customRender(<SystemServicesView />);
    await row("Addic7ed");
    const before = requests.mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() =>
      expect(requests.mock.calls.length).toBeGreaterThan(before),
    );
  });

  it("sends the reset and shows the new state", async () => {
    const posted = vi.fn();
    server.use(
      http.get("/api/system/services", () =>
        HttpResponse.json({
          data: [
            service({
              status: posted.mock.calls.length ? "ok" : "throttled",
            }),
          ],
        }),
      ),
      http.post("/api/providers", async ({ request }) => {
        posted((await request.formData()).get("action"));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    customRender(<SystemServicesView />);
    expect((await row("Addic7ed")).getByText("Throttled")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Reset" }));

    expect(await screen.findByText("Available")).toBeInTheDocument();
    expect(posted).toHaveBeenCalledWith("reset");
  });
});

describe("System Services provider names", () => {
  it.each([
    ["opensubtitlescom", "OpenSubtitles.com"],
    ["someprovider", "someprovider"],
  ])("names %s as %s", async (id, name) => {
    serve(service({ name: id, label: id }));

    customRender(<SystemServicesView />);

    expect(await screen.findByRole("cell", { name })).toBeInTheDocument();
  });
});
