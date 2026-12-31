import { describe, expect, it, vitest } from "vitest";
import {
  useEpisodeAddBlacklist,
  useEpisodeHistory,
  useMovieAddBlacklist,
} from "@/apis/hooks";
import { customRender, screen } from "@/tests";
import { EpisodeHistoryModal, MovieHistoryModal } from "./HistoryModal";

vitest.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return {
    ...actual,
    useMovieHistory: vitest.fn(),
    useMovieAddBlacklist: vitest.fn(),
    useEpisodeHistory: vitest.fn(),
    useEpisodeAddBlacklist: vitest.fn(),
  };
});

const mockUseMovieHistory = vitest.mocked(
  (await import("@/apis/hooks")).useMovieHistory,
);
const mockUseMovieAddBlacklist = vitest.mocked(
  (await import("@/apis/hooks")).useMovieAddBlacklist,
);

const movie = { radarrId: 5, title: "Test Movie" } as Item.Movie;

const historyEntry = {
  action: 1,
  language: { code2: "en", name: "English" },
  provider: "OpenSubtitles",
  score: 100,
  matches: ["match1"],
  dontMatches: [],
  timestamp: "2024-01-01T00:00:00",
  parsedTimestamp: "January 1, 2024",
  blacklisted: false,
  radarrId: 5,
  subsId: 123,
  subtitlesPath: "/path/to/sub.srt",
} as unknown as History.Movie;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const context = {} as any;

describe("HistoryModal", () => {
  beforeEach(() => {
    vitest.clearAllMocks();
  });

  it("renders movie history with entries", async () => {
    mockUseMovieHistory.mockReturnValue({
      data: [historyEntry],
      isFetching: false,
      refetch: vitest.fn(),
    } as unknown as ReturnType<typeof mockUseMovieHistory>);
    mockUseMovieAddBlacklist.mockReturnValue({
      mutate: vitest.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof mockUseMovieAddBlacklist>);

    customRender(
      <MovieHistoryModal context={context} id="test" innerProps={{ movie }} />,
    );

    expect(await screen.findByText("OpenSubtitles")).toBeInTheDocument();
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.getByText("2024-01-01T00:00:00")).toBeInTheDocument();
  });

  it("shows blacklist button for entries with subsId", async () => {
    mockUseMovieHistory.mockReturnValue({
      data: [historyEntry],
      isFetching: false,
      refetch: vitest.fn(),
    } as unknown as ReturnType<typeof mockUseMovieHistory>);
    const addBlacklist = vitest.fn();
    mockUseMovieAddBlacklist.mockReturnValue({
      mutate: addBlacklist,
      isPending: false,
    } as unknown as ReturnType<typeof mockUseMovieAddBlacklist>);

    customRender(
      <MovieHistoryModal context={context} id="test" innerProps={{ movie }} />,
    );

    expect(
      await screen.findByRole("button", { name: "Add to Blacklist" }),
    ).toBeInTheDocument();
  });

  it("renders the empty state when there is no history", async () => {
    mockUseMovieHistory.mockReturnValue({
      data: undefined,
      isFetching: false,
      refetch: vitest.fn(),
    } as unknown as ReturnType<typeof mockUseMovieHistory>);
    mockUseMovieAddBlacklist.mockReturnValue({
      mutate: vitest.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof mockUseMovieAddBlacklist>);

    customRender(
      <MovieHistoryModal context={context} id="test" innerProps={{ movie }} />,
    );

    expect(await screen.findByText("No history found")).toBeInTheDocument();
  });

  it("renders history without language", async () => {
    const entryWithoutLang = { ...historyEntry, language: undefined };

    mockUseMovieHistory.mockReturnValue({
      data: [entryWithoutLang],
      isFetching: false,
      refetch: vitest.fn(),
    } as unknown as ReturnType<typeof mockUseMovieHistory>);
    mockUseMovieAddBlacklist.mockReturnValue({
      mutate: vitest.fn(),
      isPending: false,
    } as unknown as ReturnType<typeof mockUseMovieAddBlacklist>);

    customRender(
      <MovieHistoryModal context={context} id="test" innerProps={{ movie }} />,
    );

    expect(await screen.findByText("100")).toBeInTheDocument();
  });
});

describe("HistoryModal provider names", () => {
  const names = [
    ["opensubtitlescom", "OpenSubtitles.com"],
    ["someprovider", "someprovider"],
  ];

  const answer = (provider: string) =>
    ({
      data: [{ ...historyEntry, provider }],
      isFetching: false,
      refetch: vitest.fn(),
    }) as never;

  it.each(names)("names %s as %s for a movie", async (provider, name) => {
    mockUseMovieHistory.mockReturnValue(answer(provider));
    vitest
      .mocked(useMovieAddBlacklist)
      .mockReturnValue({ mutate: vitest.fn() } as never);

    customRender(
      <MovieHistoryModal context={context} id="test" innerProps={{ movie }} />,
    );

    expect(await screen.findByText(name)).toBeInTheDocument();
  });

  it.each(names)("names %s as %s for an episode", async (provider, name) => {
    vitest.mocked(useEpisodeHistory).mockReturnValue(answer(provider));
    vitest
      .mocked(useEpisodeAddBlacklist)
      .mockReturnValue({ mutate: vitest.fn() } as never);
    const episode = { sonarrEpisodeId: 1, title: "Pilot" } as Item.Episode;

    customRender(
      <EpisodeHistoryModal
        context={context}
        id="test"
        innerProps={{ episode }}
      />,
    );

    expect(await screen.findByText(name)).toBeInTheDocument();
  });
});
