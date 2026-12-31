import { createMemoryRouter, RouterProvider } from "react-router";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it } from "vitest";
import BlacklistLayout from "@/pages/Blacklist/Layout";
import HistoryLayout from "@/pages/History/Layout";
import { AllProviders } from "@/providers";
import { rawRender, screen, waitFor } from "@/tests";
import server from "@/tests/mocks/node";
import ActivityLayout from "./Layout";

const render = (path: string) => {
  const router = createMemoryRouter(
    [
      {
        path: "/activity",
        element: <ActivityLayout />,
        children: [
          { path: "queue", element: <div>queue page</div> },
          {
            path: "history",
            element: <HistoryLayout />,
            children: [{ path: "*", element: <div>history page</div> }],
          },
          {
            path: "blacklist",
            element: <BlacklistLayout />,
            children: [{ path: "*", element: <div>blacklist page</div> }],
          },
        ],
      },
    ],
    { initialEntries: [path] },
  );

  rawRender(
    <AllProviders>
      <RouterProvider router={router} />
    </AllProviders>,
  );

  return router;
};

const tabNames = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

describe("Activity layout", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/system/settings", () =>
        HttpResponse.json({
          general: { use_sonarr: true, use_radarr: true },
        }),
      ),
    );
  });

  it("switches between the three parts", async () => {
    const router = render("/activity/queue");

    await userEvent.click(await screen.findByRole("tab", { name: "History" }));

    expect(router.state.location.pathname).toBe("/activity/history");
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("offers the history sub-tabs", async () => {
    const router = render("/activity/history/series");

    await waitFor(() =>
      expect(tabNames()).toEqual([
        "Queue",
        "History",
        "Blacklist",
        "Episodes",
        "Movies",
        "Statistics",
      ]),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Statistics" }));

    expect(router.state.location.pathname).toBe("/activity/history/stats");
  });

  it("offers the blacklist sub-tabs", async () => {
    render("/activity/blacklist/movies");

    await waitFor(() =>
      expect(tabNames()).toEqual([
        "Queue",
        "History",
        "Blacklist",
        "Episodes",
        "Movies",
      ]),
    );
    expect(screen.getByRole("tab", { name: "Movies" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
