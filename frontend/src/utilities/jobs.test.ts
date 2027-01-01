import { describe, expect, it } from "vitest";
import { jobAction } from "./jobs";

const episode: System.JobMedia = {
  type: "episode",
  series_id: 7,
  media_id: 42,
  title: "Show",
  year: "2020",
  season: 2,
  episode: 3,
  episode_title: "Pilot",
};
const movie: System.JobMedia = {
  ...episode,
  type: "movie",
  title: "Film (Uncut)",
  year: "2019",
};

describe("jobAction", () => {
  it.each([
    ["Syncing /tv/a.srt", episode, { action: "Syncing" }],
    ["Sync failed /tv/a.srt", episode, { action: "Sync failed" }],
    ["Extracted /tv/b.srt", episode, { action: "Extracted /tv/b.srt" }],
    ["[Sync] Show S02E03", episode, { action: "Sync" }],
    [
      "[Translate] Show S02E03 (en->es)",
      episode,
      { action: "Translate", detail: "(en->es)" },
    ],
    [
      "[Search] Upgrade Show S02E03 (es)",
      episode,
      { action: "Search", detail: "Upgrade (es)" },
    ],
    ["[Whisper] Film (Uncut)", movie, { action: "Whisper" }],
    [
      "Show 2:3 en->es (Google)",
      episode,
      { action: "Translate", detail: "en->es (Google)" },
    ],
    [
      "Film (Uncut) en->es (Google)",
      movie,
      { action: "Translate", detail: "en->es (Google)" },
    ],
    [
      "Manually downloading Subtitles for Show - S02E03 - Pilot",
      episode,
      { action: "Manually downloading Subtitles" },
    ],
    [
      "Downloading missing subtitles for Show",
      episode,
      { action: "Downloading missing subtitles" },
    ],
    [
      "Extracting embedded subtitles for Film (Uncut) (2019)",
      movie,
      { action: "Extracting embedded subtitles" },
    ],
    ["Uploading Show.srt", episode, { action: "Uploading Show.srt" }],
    ["Show", episode, { action: "Show" }],
  ])("splits %s", (name, media, expected) => {
    expect(
      jobAction({ job_name: name, media, paths: ["/tv/a.srt"] } as System.Jobs),
    ).toEqual({ detail: "", ...expected });
  });

  it("keeps the name of a job without media", () => {
    expect(
      jobAction({ job_name: "Syncing series with Sonarr" } as System.Jobs),
    ).toEqual({ action: "Syncing series with Sonarr", detail: "" });
  });
});
