import { describe, expect, it, vitest } from "vitest";
import {
  useEpisodeSubtitleModification,
  useLanguages,
  useSubtitleAction,
} from "@/apis/hooks";
import { useModals } from "@/modules/modals";
import { customRender, screen } from "@/tests";
import { AudioCell, Subtitle } from "./components";

vitest.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useSubtitleAction: vitest.fn(),
    useEpisodeSubtitleModification: vitest.fn(),
    useLanguages: vitest.fn(),
  };
});

vitest.mock("@/modules/modals", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/modals")>();
  return { ...actual, useModals: vitest.fn() };
});

const mockUseSubtitleAction = vitest.mocked(useSubtitleAction);
const mockUseEpisodeSubtitleModification = vitest.mocked(
  useEpisodeSubtitleModification,
);
const mockUseModals = vitest.mocked(useModals);

const externalSubtitle = {
  code2: "en",
  name: "English",
  hi: false,
  forced: false,
  path: "/subtitles/sub.srt",
  embeddedTrackId: null,
  fileSize: 0,
  id: 1,
} as Subtitle;

const embeddedSubtitle = {
  code2: "en",
  name: "English",
  hi: false,
  forced: false,
  path: null,
  embeddedTrackId: 1,
  fileSize: 0,
  id: 2,
} as Subtitle;

const renderSubtitle = (
  props?: Partial<React.ComponentProps<typeof Subtitle>>,
) => {
  mockUseSubtitleAction.mockReturnValue({
    mutateAsync: vitest.fn(),
  } as unknown as ReturnType<typeof useSubtitleAction>);
  mockUseEpisodeSubtitleModification.mockReturnValue({
    download: { mutateAsync: vitest.fn() },
    remove: { mutateAsync: vitest.fn() },
  } as unknown as ReturnType<typeof useEpisodeSubtitleModification>);
  mockUseModals.mockReturnValue({
    openContextModal: vitest.fn(),
    openConfirmModal: vitest.fn(),
    closeSelf: vitest.fn(),
    closeModal: vitest.fn(),
    openModal: vitest.fn(),
    closeAll: vitest.fn(),
  } as unknown as ReturnType<typeof useModals>);

  customRender(
    <Subtitle
      seriesId={1}
      episodeId={2}
      mediaTitle="Episode Title"
      subtitle={externalSubtitle}
      {...props}
    />,
  );
};

describe("Subtitle", () => {
  it("renders an external subtitle", () => {
    renderSubtitle();
    expect(screen.getByText("en")).toBeInTheDocument();
    expect(screen.queryByText(/missing/)).not.toBeInTheDocument();
  });

  it("renders an embedded subtitle", () => {
    renderSubtitle({ subtitle: embeddedSubtitle });
    expect(screen.getByText("en")).toBeInTheDocument();
  });

  it("says in words where the subtitle came from", () => {
    renderSubtitle({
      subtitle: {
        ...externalSubtitle,
        origin: {
          kind: "downloaded",
          provider: "subdl",
          score: 90,
          translator: null,
          sourceLanguage: null,
          engine: null,
        },
      },
    });

    expect(screen.getByText("Downloaded")).toBeInTheDocument();
  });

  it("renders a missing subtitle", () => {
    renderSubtitle({ missing: true, subtitle: embeddedSubtitle });
    expect(screen.getByText("en").parentElement).toHaveTextContent(
      "en missing",
    );
  });
});

describe("AudioCell", () => {
  const sonarr = [{ code2: "en", name: "English" }] as Language.Info[];

  const renderCell = (
    props: Partial<React.ComponentProps<typeof AudioCell>>,
  ) => {
    vitest.mocked(useLanguages).mockReturnValue({
      data: [
        { code2: "en", code3: "eng", name: "English", enabled: true },
        { code2: "zh", code3: "zho", name: "Chinese", enabled: true },
      ],
    } as unknown as ReturnType<typeof useLanguages>);
    customRender(<AudioCell audios={sonarr} {...props} />);
  };

  it("shows the Sonarr language without a marker when nothing is overridden", () => {
    renderCell({});

    expect(screen.getByText("English")).toBeInTheDocument();
    expect(screen.queryByText("edited")).not.toBeInTheDocument();
  });

  it("shows the episode override with a marker, winning over the series one", () => {
    renderCell({ episodeOverride: "zh", seriesOverride: "en" });

    expect(screen.getByText("Chinese")).toBeInTheDocument();
    expect(screen.getByText("edited")).toBeInTheDocument();
    expect(screen.queryByText("English")).not.toBeInTheDocument();
  });

  it("falls back to the series override", () => {
    renderCell({ episodeOverride: null, seriesOverride: "zh" });

    expect(screen.getByText("Chinese")).toBeInTheDocument();
    expect(screen.getByText("edited")).toBeInTheDocument();
  });
});
