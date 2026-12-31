import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it } from "vitest";
import queryClient from "@/apis/queries";
import { customRender, screen, waitFor } from "@/tests";
import server from "@/tests/mocks/node";
import BackLink from "./BackLink";
import { samplePayload } from "./samples";

const events = ["subtitle.downloaded", "subtitle.deleted"];

const serve = (items: Destination.Item[]) => {
  const state = { items, created: [] as unknown[] };

  server.use(
    http.get("/api/system/destinations", () =>
      HttpResponse.json({ data: state.items }),
    ),
    http.get("/api/system/destinations/events", () =>
      HttpResponse.json({
        data: [],
        kinds: [
          { kind: "plex", events },
          { kind: "jellyfin", events },
        ],
      }),
    ),
    http.post("/api/system/destinations", async ({ request }) => {
      const body = (await request.json()) as Destination.Input;
      state.created.push(body);
      state.items = [...state.items, { enabled: true, ...body, id: 9 }];
      return HttpResponse.json(state.items.at(-1), { status: 201 });
    }),
  );

  return state;
};

const plex: Destination.Item = {
  id: 3,
  kind: "plex",
  name: "Plex",
  enabled: true,
  config: {},
  events,
};

describe("the way back from a media server screen", () => {
  beforeEach(() => {
    queryClient.clear();
  });

  it("links back to notifications", () => {
    serve([plex]);
    customRender(<BackLink kind="plex" />);

    expect(
      screen.getByRole("link", { name: "Back to notifications" }),
    ).toHaveAttribute("href", "/settings/notifications");
  });

  it("says nothing more when the server is a destination", async () => {
    const state = serve([plex]);
    customRender(<BackLink kind="plex" />);

    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    expect(screen.queryByText(/receives no events/)).not.toBeInTheDocument();
    expect(state.created).toEqual([]);
  });

  it("offers to add a server that is not a destination yet", async () => {
    const state = serve([plex]);
    customRender(<BackLink kind="jellyfin" />);

    expect(
      await screen.findByText(
        "Jellyfin is not a destination yet, so it receives no events.",
      ),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Add Jellyfin as a destination" }),
    );

    await waitFor(() =>
      expect(state.created).toEqual([
        { kind: "jellyfin", name: "Jellyfin", config: {}, events },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByText(/receives no events/)).not.toBeInTheDocument(),
    );
  });
});

describe("the sample of an event", () => {
  it("carries every key of a real event, manual included", () => {
    expect(samplePayload("subtitle.downloaded")).toMatchObject({
      forced: false,
      manual: false,
    });
  });
});
