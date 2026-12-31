import { createBrowserRouter, RouterProvider } from "react-router";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { beforeEach, describe, expect, it } from "vitest";
import { AllProviders } from "@/providers";
import { RouterItemContext } from "@/Router/useRouteItems";
import { customRender, rawRender, screen } from "@/tests";
import server from "@/tests/mocks/node";
import App from ".";
import headerStyles from "./Header.module.scss";

describe("App", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/system/settings", () => {
        return HttpResponse.json({ general: { theme: "auto" }, auth: {} });
      }),
      http.get("/api/system/searches", () => {
        return HttpResponse.json({});
      }),
      http.get("/api/system/jobs", () => {
        return HttpResponse.json({ data: [] });
      }),
    );
  });

  it("should render without crash", () => {
    customRender(<App />);
  });

  it("gives the header controls touch sized targets on phones", () => {
    customRender(<App />);

    [
      screen.getByLabelText("Toggle navigation"),
      screen.getByRole("button", { name: "Jobs Manager" }),
      screen.getByRole("button", { name: "System" }),
    ].forEach((button) => {
      expect(button).toHaveClass(headerStyles.control);
    });
  });

  it("names the header entry that starts the app tour App tour", async () => {
    customRender(<App />);

    await userEvent.click(screen.getByRole("button", { name: "System" }));

    expect(
      await screen.findByRole("menuitem", { name: "App tour", hidden: true }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Guided setup")).not.toBeInTheDocument();
  });

  it("opens the navbar from the burger and closes it after navigating", async () => {
    const router = createBrowserRouter([{ path: "*", element: <App /> }]);

    rawRender(
      <AllProviders>
        <RouterItemContext.Provider
          value={[{ path: "history", name: "History", element: <div /> }]}
        >
          <RouterProvider router={router} />
        </RouterItemContext.Provider>
      </AllProviders>,
    );

    const burger = screen.getByLabelText("Toggle navigation");

    await userEvent.click(burger);
    expect(burger).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("link", { name: "History" }));
    expect(burger).toHaveAttribute("aria-expanded", "false");
  });
});
