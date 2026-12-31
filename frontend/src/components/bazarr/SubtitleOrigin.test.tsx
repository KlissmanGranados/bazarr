import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { customRender, screen } from "@/tests";
import SubtitleOrigin from "./SubtitleOrigin";

const origin = (values: Partial<Subtitle.Origin>): Subtitle.Origin => ({
  kind: "unknown",
  provider: null,
  score: null,
  translator: null,
  sourceLanguage: null,
  engine: null,
  ...values,
});

describe("SubtitleOrigin", () => {
  it.each([
    ["downloaded", "Downloaded"],
    ["translated", "Translated"],
    ["generated", "Generated from audio"],
    ["embedded", "In the video file"],
    ["uploaded", "Uploaded"],
    ["extracted", "Extracted"],
    ["unknown", "Unknown origin"],
  ] as const)("names a %s subtitle", (kind, label) => {
    customRender(<SubtitleOrigin origin={origin({ kind })} />);

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each([
    [
      { kind: "downloaded", provider: "opensubtitlescom", score: 90 },
      "OpenSubtitles.com, 90% match",
    ],
    [
      {
        kind: "translated",
        translator: "openai_compatible",
        sourceLanguage: "English",
      },
      "OpenAI Compatible, from English",
    ],
    [{ kind: "translated", translator: "antigravity" }, "Antigravity"],
    [{ kind: "generated", engine: "whisperai" }, "Whisper"],
  ] as const)("details %o in a tooltip", async (values, detail) => {
    customRender(<SubtitleOrigin origin={origin(values)} />);

    await userEvent.hover(screen.getByText(/Downloaded|Translated|Generated/));

    expect(await screen.findByText(detail)).toBeInTheDocument();
  });

  it("renders nothing without an origin", () => {
    customRender(<SubtitleOrigin origin={undefined} />);

    expect(
      screen.queryByText(/origin|Downloaded|video file/),
    ).not.toBeInTheDocument();
  });
});
