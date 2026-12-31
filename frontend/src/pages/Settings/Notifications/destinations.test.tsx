import { cleanNotifications } from "@mantine/notifications";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import queryClient from "@/apis/queries";
import { customRender, screen, waitFor, within } from "@/tests";
import server from "@/tests/mocks/node";
import SettingsNotificationsView from "./index";

const subtitleEvents = ["subtitle.downloaded", "subtitle.deleted"];
const allEvents = [...subtitleEvents, "flow.no_result"];

const catalog = {
  data: [
    {
      id: "subtitle.downloaded",
      label: "Subtitle downloaded",
      description: "A subtitle was downloaded from a provider.",
    },
    {
      id: "subtitle.deleted",
      label: "Subtitle deleted",
      description: "A subtitle file was deleted.",
    },
    {
      id: "flow.no_result",
      label: "No subtitle found",
      description: "The subtitle flow ended without a result.",
    },
  ],
  kinds: [
    { kind: "apprise", events: allEvents },
    { kind: "webhook", events: allEvents },
    { kind: "autoscan", events: subtitleEvents },
  ],
};

const webhook: Destination.Item = {
  id: 1,
  kind: "webhook",
  name: "Home hook",
  enabled: true,
  config: {
    url: "https://example.com/hook",
    method: "PUT",
    headers: { Authorization: "Bearer abc", "X-Extra": "1" },
  },
  events: ["subtitle.downloaded"],
};

const autoscan: Destination.Item = {
  id: 2,
  kind: "autoscan",
  name: "Autoscan",
  enabled: true,
  config: { url: "http://autoscan:3030" },
  events: [],
};

interface Call {
  method: string;
  id: string | null;
  body: unknown;
}

const setupServer = (initial: Destination.Item[] = []) => {
  const state = { items: [...initial], calls: [] as Call[] };

  const record = async (request: Request) => {
    const id = new URL(request.url).searchParams.get("id");
    const text = await request.text();
    const body = text ? JSON.parse(text) : null;
    state.calls.push({ method: request.method, id, body });
    return { id: Number(id), body };
  };

  server.use(
    http.get("/api/system/settings", () =>
      HttpResponse.json({
        general: { theme: "auto", instance_name: "Bazarr" },
        notifications: { providers: [] },
      }),
    ),
    http.get("/api/system/destinations", () =>
      HttpResponse.json({ data: state.items }),
    ),
    http.get("/api/system/destinations/events", () =>
      HttpResponse.json(catalog),
    ),
    http.post("/api/system/destinations", async ({ request }) => {
      const { body } = await record(request);
      const item = {
        enabled: true,
        ...(body as Destination.Input),
        id: state.items.length + 1,
      };
      state.items = [...state.items, item];
      return HttpResponse.json(item, { status: 201 });
    }),
    http.patch("/api/system/destinations", async ({ request }) => {
      const { id, body } = await record(request);
      state.items = state.items.map((item) =>
        item.id === id ? { ...item, ...(body as object) } : item,
      );
      return HttpResponse.json(state.items.find((item) => item.id === id));
    }),
    http.delete("/api/system/destinations", async ({ request }) => {
      const { id } = await record(request);
      state.items = state.items.filter((item) => item.id !== id);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  return state;
};

const renderPage = () => customRender(<SettingsNotificationsView />);

const openAdd = async (kind: string) => {
  await userEvent.click(
    await screen.findByRole("button", { name: "Add destination" }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  await userEvent.click(
    dialog.getByRole("button", { name: new RegExp(`^${kind}`) }),
  );
  return dialog;
};

const card = (name: string) =>
  within(screen.getByRole("group", { name: `Destination ${name}` }));

const toggle = (destination: string, event: string) =>
  screen.getByRole("button", { name: `Send ${event} to ${destination}` });

const findToggle = (destination: string, event: string) =>
  screen.findByRole("button", { name: `Send ${event} to ${destination}` });

const dialogClosed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

describe("Notification destinations and events", () => {
  beforeEach(() => {
    queryClient.clear();
    cleanNotifications();
  });

  it("starts empty, with every event listed and no toggles", async () => {
    setupServer();
    renderPage();

    expect(await screen.findByText("No destinations yet")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /^No subtitle found/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/A destination will appear next to each event/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Send / }),
    ).not.toBeInTheDocument();
  });

  it("keeps the services list and the two options", async () => {
    setupServer();
    renderPage();

    expect(
      await screen.findByText(
        /These services still work and will move to destinations/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Silent for Manual Actions" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", {
        name: "Notify when there are no missing subtitles",
      }),
    ).toBeInTheDocument();
  });

  it("adds an Apprise destination", async () => {
    const state = setupServer();
    renderPage();
    const dialog = await openAdd("Apprise service");

    await userEvent.type(
      dialog.getByRole("textbox", { name: "URL" }),
      "discord://id/token",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await dialogClosed();

    expect(state.calls).toEqual([
      {
        method: "POST",
        id: null,
        body: {
          kind: "apprise",
          name: "Apprise service",
          config: { url: "discord://id/token" },
          events: [],
        },
      },
    ]);
    expect(
      await screen.findByRole("group", {
        name: "Destination Apprise service",
      }),
    ).toBeInTheDocument();
    expect(
      card("Apprise service").getByText("discord://…"),
    ).toBeInTheDocument();
    expect(
      card("Apprise service").getByText("Receives 0 events"),
    ).toBeInTheDocument();
  });

  it("adds a custom webhook and lists its variables", async () => {
    const state = setupServer();
    renderPage();
    const dialog = await openAdd("Custom webhook");

    expect(dialog.getByText("{{directory}}")).toBeInTheDocument();
    expect(dialog.getByText("{{subtitles}}")).toBeInTheDocument();

    const name = dialog.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Mine");
    await userEvent.selectOptions(
      dialog.getByRole("combobox", { name: "Method" }),
      "PUT",
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "URL" }),
      "https://example.com/hook",
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "Authorization header (optional)" }),
      "Bearer abc",
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "Body template (optional)" }),
      "hello",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await dialogClosed();

    expect(state.calls[0].body).toEqual({
      kind: "webhook",
      name: "Mine",
      config: {
        url: "https://example.com/hook",
        method: "PUT",
        headers: { Authorization: "Bearer abc" },
        body: "hello",
      },
      events: [],
    });
    expect(
      await screen.findByRole("group", { name: "Destination Mine" }),
    ).toBeInTheDocument();
  });

  it("adds Autoscan with every event it accepts selected", async () => {
    const state = setupServer();
    renderPage();
    await screen.findByRole("button", { name: /^Subtitle deleted/ });
    const dialog = await openAdd("Autoscan");

    await userEvent.type(
      dialog.getByRole("textbox", { name: "URL" }),
      "http://autoscan:3030",
    );
    await userEvent.type(
      dialog.getByRole("textbox", { name: "Username (optional)" }),
      "me",
    );
    await userEvent.type(
      dialog.getByLabelText("Password (optional)"),
      "secret",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await dialogClosed();

    expect(state.calls[0].body).toEqual({
      kind: "autoscan",
      name: "Autoscan",
      config: {
        url: "http://autoscan:3030",
        username: "me",
        password: "secret",
      },
      events: subtitleEvents,
    });
    expect(
      await screen.findByRole("group", { name: "Destination Autoscan" }),
    ).toBeInTheDocument();
  });

  it("enforces the required fields before sending", async () => {
    const state = setupServer();
    renderPage();
    const dialog = await openAdd("Custom webhook");

    await userEvent.clear(dialog.getByRole("textbox", { name: "Name" }));
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(dialog.getByText("A name is required")).toBeInTheDocument();
    expect(dialog.getByText("A URL is required")).toBeInTheDocument();

    await userEvent.type(
      dialog.getByRole("textbox", { name: "URL" }),
      "ftp://nope",
    );
    await userEvent.click(dialog.getByRole("button", { name: "Test" }));

    expect(
      dialog.getByText("The URL must start with http:// or https://"),
    ).toBeInTheDocument();
    expect(state.calls).toEqual([]);
  });

  it("shows the message of a rejected save and adds nothing", async () => {
    setupServer();
    server.use(
      http.post("/api/system/destinations", () =>
        HttpResponse.json({ message: "Bad address" }, { status: 400 }),
      ),
    );
    renderPage();
    const dialog = await openAdd("Apprise service");

    await userEvent.type(dialog.getByRole("textbox", { name: "URL" }), "x://y");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByRole("alert")).toHaveTextContent("Bad address");
    expect(
      screen.queryByRole("group", { name: /^Destination / }),
    ).not.toBeInTheDocument();
  });

  it("reports a successful and a failed test of the unsaved values", async () => {
    const state = setupServer();
    const tested: unknown[] = [];
    server.use(
      http.post("/api/system/destinations/test", async ({ request }) => {
        tested.push(await request.json());
        return tested.length === 1
          ? new HttpResponse(null, { status: 204 })
          : HttpResponse.json({ message: "HTTP 404" }, { status: 502 });
      }),
    );
    renderPage();
    const dialog = await openAdd("Apprise service");
    await userEvent.type(dialog.getByRole("textbox", { name: "URL" }), "x://y");

    await userEvent.click(dialog.getByRole("button", { name: "Test" }));
    expect(await dialog.findByText("Test sent.")).toBeInTheDocument();

    await userEvent.click(dialog.getByRole("button", { name: "Test" }));
    expect(await dialog.findByText("HTTP 404")).toBeInTheDocument();
    expect(tested[0]).toEqual({ kind: "apprise", config: { url: "x://y" } });
    expect(state.calls).toEqual([]);
  });

  it("reopens a destination with its data and keeps other headers", async () => {
    const state = setupServer([webhook]);
    renderPage();
    await screen.findByRole("group", { name: "Destination Home hook" });

    await userEvent.click(
      card("Home hook").getByRole("button", { name: "Configure" }),
    );
    const dialog = within(await screen.findByRole("dialog"));

    expect(dialog.getByRole("textbox", { name: "URL" })).toHaveValue(
      "https://example.com/hook",
    );
    expect(dialog.getByRole("combobox", { name: "Method" })).toHaveValue("PUT");

    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await dialogClosed();

    expect(state.calls).toEqual([
      {
        method: "PATCH",
        id: "1",
        body: { name: "Home hook", config: webhook.config },
      },
    ]);
  });

  it("sends enabled from the switch and disables its toggles", async () => {
    const state = setupServer([webhook]);
    renderPage();
    await findToggle("Home hook", "Subtitle downloaded");

    await userEvent.click(
      screen.getByRole("switch", { name: "Use Home hook" }),
    );

    await waitFor(() =>
      expect(state.calls).toEqual([
        { method: "PATCH", id: "1", body: { enabled: false } },
      ]),
    );
    await waitFor(() =>
      expect(toggle("Home hook", "Subtitle downloaded")).toBeDisabled(),
    );
  });

  it("sends the full events list when an event is toggled", async () => {
    const state = setupServer([webhook]);
    renderPage();

    await userEvent.click(await findToggle("Home hook", "No subtitle found"));

    await waitFor(() =>
      expect(state.calls).toEqual([
        {
          method: "PATCH",
          id: "1",
          body: { events: ["subtitle.downloaded", "flow.no_result"] },
        },
      ]),
    );
    expect(toggle("Home hook", "No subtitle found")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      card("Home hook").getByText("Receives 2 events"),
    ).toBeInTheDocument();
  });

  it("rolls a toggle back and shows the error when saving fails", async () => {
    setupServer([webhook]);
    const gate: { release?: () => void } = {};
    server.use(
      http.patch("/api/system/destinations", async () => {
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
        return HttpResponse.json({ message: "Database busy" }, { status: 500 });
      }),
    );
    renderPage();

    await userEvent.click(await findToggle("Home hook", "Subtitle downloaded"));

    // Optimistic: off before the request answers
    expect(toggle("Home hook", "Subtitle downloaded")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await waitFor(() => expect(gate.release).toBeDefined());
    gate.release?.();

    expect(await screen.findByText("Database busy")).toBeInTheDocument();
    await waitFor(() =>
      expect(toggle("Home hook", "Subtitle downloaded")).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("does not offer a destination for an event its kind rejects", async () => {
    setupServer([webhook, autoscan]);
    renderPage();

    expect(
      await findToggle("Autoscan", "Subtitle downloaded"),
    ).toBeInTheDocument();
    expect(toggle("Home hook", "No subtitle found")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Send No subtitle found to Autoscan",
      }),
    ).not.toBeInTheDocument();
  });

  it("asks before removing a destination", async () => {
    const state = setupServer([webhook]);
    renderPage();
    await screen.findByRole("group", { name: "Destination Home hook" });

    await userEvent.click(
      card("Home hook").getByRole("button", { name: "Remove" }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(state.calls).toEqual([]);

    await userEvent.click(dialog.getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("No destinations yet")).toBeInTheDocument();
    expect(state.calls).toEqual([{ method: "DELETE", id: "1", body: null }]);
  });

  it("previews the message, full paths, JSON and Autoscan request", async () => {
    setupServer([autoscan]);
    renderPage();
    await findToggle("Autoscan", "Subtitle downloaded");

    const preview = within(screen.getByRole("region", { name: "Preview" }));
    const directory = "/media/Movies/Arrival (2016)";

    expect(preview.getByText(directory)).toBeInTheDocument();
    expect(
      preview.getByText(`${directory}/Arrival (2016).mkv`),
    ).toBeInTheDocument();
    expect(
      preview.getByText(`${directory}/Arrival (2016).es.srt`),
    ).toBeInTheDocument();
    expect(preview.getByTestId("preview-json").textContent).toContain(
      '"event": "subtitle.downloaded"',
    );
    expect(
      preview.getByText(
        `POST http://autoscan:3030/triggers/manual?dir=${directory}`,
      ),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: /^No subtitle found/ }),
    );

    expect(preview.getByTestId("preview-json").textContent).toContain(
      '"event": "flow.no_result"',
    );
    expect(
      preview.getByText("Autoscan does not receive this event."),
    ).toBeInTheDocument();
  });
});
