import { changeLanguage } from "@/i18n";
import { customRender, screen } from "@/tests";
import CriticalError from "./CriticalError";
import NotFound from "./NotFound";
import UIError from "./UIError";

describe("Not found page", () => {
  it("should display message", () => {
    customRender(<NotFound />);
  });
});

describe("Critical error page", () => {
  it("should disable error", () => {
    customRender(<CriticalError message="Test error"></CriticalError>);
  });

  it("should render message text with danger color", () => {
    customRender(<CriticalError message="Test error"></CriticalError>);
    const textElement = screen.getByText("Test error");

    expect(textElement).toBeInTheDocument();
    expect(textElement.tagName).toBe("P");
  });
});

describe("UI error page", () => {
  it("should disable error", () => {
    customRender(<UIError error={new Error("Test error")}></UIError>);
  });
});

describe("Error pages in Spanish", () => {
  afterEach(() => changeLanguage("en"));

  it("shows the interface text in Spanish", async () => {
    await changeLanguage("es");
    customRender(<NotFound />);

    expect(
      screen.getByText("No se encontró la URL solicitada"),
    ).toBeInTheDocument();
  });
});
