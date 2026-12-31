import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startLanguage } from "./i18n";
import { AllProviders } from "./providers";
import { Router } from "./Router";

const container = document.getElementById("root");

if (container === null) {
  Error("Cannot initialize app, root not found");
} else {
  const root = createRoot(container);
  // Wait for the catalog so the first paint is already in the right language.
  void startLanguage().finally(() => {
    root.render(
      <StrictMode>
        <AllProviders>
          <Router />
        </AllProviders>
      </StrictMode>,
    );
  });
}
