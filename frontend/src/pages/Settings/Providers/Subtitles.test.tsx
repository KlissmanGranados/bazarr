import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Mock, vi, vitest } from "vitest";
import { useSettingsMutation, useSystemSettings } from "@/apis/hooks/system";
import { changeLanguage } from "@/i18n";
import { Layout } from "@/pages/Settings/components";
import { customRender, screen } from "@/tests";
import { ProviderList } from "./list";
import EnabledProvidersSection from "./Subtitles";

vi.mock("@/apis/hooks/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks/system")>();
  return {
    ...actual,
    useSystemSettings: vitest.fn(),
    useSettingsMutation: vitest.fn(),
  };
});

const mockedUseSystemSettings = useSystemSettings as Mock;
const mockedUseSettingsMutation = useSettingsMutation as Mock;

const baseSettings = {
  general: {
    theme: "auto",
    instance_name: "Bazarr",
    enabled_providers: [] as string[],
    enabled_integrations: [] as string[],
  },
};

const setupMocks = (overrides?: Partial<typeof baseSettings>) => {
  mockedUseSystemSettings.mockReturnValue({
    data: {
      ...baseSettings,
      ...overrides,
    } as unknown as Settings,
    isLoading: false,
    isRefetching: false,
  });
  mockedUseSettingsMutation.mockReturnValue({
    mutate: vitest.fn(),
    isPending: false,
  });
};

const renderPage = (overrides?: Partial<typeof baseSettings>) => {
  setupMocks(overrides);
  return customRender(
    <Layout name="Providers">
      <EnabledProvidersSection />
    </Layout>,
  );
};

describe("EnabledProvidersSection", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  afterEach(async () => {
    await changeLanguage("en");
  });

  it("shows the section and provider cards in Spanish", async () => {
    await changeLanguage("es");
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["subtis"],
      },
    });

    expect(
      screen.getByRole("heading", { name: "Proveedores activados" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Proveedor de subtítulos en español para películas"),
    ).toBeInTheDocument();
    expect(screen.getByText("Subtis")).toBeInTheDocument();
  });

  it("should render the enabled providers section", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Enabled providers" }),
    ).toBeInTheDocument();
  });

  it("should render enabled provider cards", () => {
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["addic7ed"],
      },
    });

    expect(screen.getByText("Addic7ed")).toBeInTheDocument();
  });

  const getEnabledProviderAddButton = () =>
    screen.getAllByRole("button", { name: "Add" })[0];

  it("should open the provider modal for an enabled provider", async () => {
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["addic7ed"],
      },
    });

    await userEvent.click(screen.getByRole("button", { name: /Addic7ed/i }));

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    expect(
      modalScope.getByRole("textbox", { name: "Username" }),
    ).toBeInTheDocument();
    expect(modalScope.getByLabelText("Password")).toBeInTheDocument();
    expect(modalScope.getByRole("switch", { name: "VIP" })).toBeInTheDocument();
  });

  it("should add a new provider from the modal", async () => {
    renderPage();

    await userEvent.click(getEnabledProviderAddButton());

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    const providerSelect = modalScope.getByPlaceholderText(
      "Click to Select a Provider",
    );

    await userEvent.click(providerSelect);

    const option = screen.getByRole("option", {
      hidden: true,
      name: /TVSubtitles/i,
    });

    fireEvent.click(option);

    await userEvent.click(modalScope.getByRole("button", { name: "Enable" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    expect(
      screen.getByRole("button", { name: /TVSubtitles/i }),
    ).toBeInTheDocument();
  });

  it("should not show the Disable button when adding a new provider", async () => {
    renderPage();

    await userEvent.click(getEnabledProviderAddButton());

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    expect(
      modalScope.queryByRole("button", { name: "Disable" }),
    ).not.toBeInTheDocument();
  });

  it("should disable an existing provider from the modal", async () => {
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["addic7ed"],
      },
    });

    await userEvent.click(screen.getByRole("button", { name: /Addic7ed/i }));

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    await userEvent.click(modalScope.getByRole("button", { name: "Disable" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    expect(
      screen.queryByRole("button", { name: /Addic7ed/i }),
    ).not.toBeInTheDocument();
  });

  it("should warn when a provider's required integration is not enabled", async () => {
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["animetosho"],
        enabled_integrations: [],
      },
    });

    await userEvent.click(screen.getByRole("button", { name: /Anime Tosho/i }));

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    expect(
      modalScope.getByText(/AniDB integration required/i),
    ).toBeInTheDocument();
    expect(modalScope.getByText(/is not enabled yet/i)).toBeInTheDocument();
  });

  it("should warn when the required integration is enabled but missing credentials", async () => {
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["animetosho"],
        enabled_integrations: ["anidb"],
      },
    });

    await userEvent.click(screen.getByRole("button", { name: /Anime Tosho/i }));

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    expect(
      modalScope.getByText(/AniDB integration required/i),
    ).toBeInTheDocument();
    expect(modalScope.getByText(/missing its API Client/i)).toBeInTheDocument();
  });

  it("should confirm when the required integration is enabled and configured", async () => {
    renderPage({
      general: {
        ...baseSettings.general,
        enabled_providers: ["animetosho"],
        enabled_integrations: ["anidb"],
      },
      anidb: {
        api_client: "my-client",
        api_client_ver: 1,
      },
    } as unknown as Partial<typeof baseSettings>);

    await userEvent.click(screen.getByRole("button", { name: /Anime Tosho/i }));

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    expect(
      modalScope.getByText(/is enabled and configured/i),
    ).toBeInTheDocument();
  });

  it("should not offer Whisper as a provider", async () => {
    renderPage();

    await userEvent.click(getEnabledProviderAddButton());

    const modal = await screen.findByRole("dialog");
    const modalScope = within(modal);

    await userEvent.click(
      modalScope.getByPlaceholderText("Click to Select a Provider"),
    );

    expect(
      screen.getAllByRole("option", { hidden: true }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("option", { hidden: true, name: /Whisper/i }),
    ).not.toBeInTheDocument();
  });

  it("should point to Subtitle flow for Whisper", () => {
    renderPage();

    expect(screen.getByText(/Whisper is not a search provider/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: /Subtitle flow → Generate from audio/ }),
    ).toHaveAttribute("href", "/settings/subtitle-flow?step=audio");
  });

  it("names the current setting in the Embedded Subtitles help", () => {
    const help = ProviderList.find(
      (provider) => provider.key === "embeddedsubtitles",
    )?.description;

    expect(help).toContain(
      "'Count embedded subtitles' in Subtitle flow → Existing subtitles",
    );
  });
});
