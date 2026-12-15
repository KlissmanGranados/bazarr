import { UseMutationResult } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vitest } from "vitest";
import { useLanguages } from "@/apis/hooks";
import { useModals } from "@/modules/modals";
import { customRender, screen } from "@/tests";
import AudioLanguageForm from "./AudioLanguageForm";

vitest.mock("@/apis/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/apis/hooks")>();
  return { ...actual, useLanguages: vitest.fn() };
});

vitest.mock("@/modules/modals", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/modals")>();
  return { ...actual, useModals: vitest.fn() };
});

const episode = {
  sonarrEpisodeId: 11,
  sonarrSeriesId: 7,
  title: "Pilot",
  audioLanguage: [{ code2: "en", name: "English" }],
  audioLanguageOverride: null,
} as unknown as Item.Episode;

const renderForm = (item: Item.Episode = episode) => {
  vitest.mocked(useModals).mockReturnValue({
    closeSelf: vitest.fn(),
  } as unknown as ReturnType<typeof useModals>);
  vitest.mocked(useLanguages).mockReturnValue({
    data: [
      { code2: "en", code3: "eng", name: "English", enabled: true },
      { code2: "zh", code3: "zho", name: "Chinese", enabled: true },
    ],
  } as unknown as ReturnType<typeof useLanguages>);
  const mutateAsync = vitest.fn().mockResolvedValue(undefined);
  const mutation = {
    mutateAsync,
    isPending: false,
  } as unknown as UseMutationResult<
    void,
    unknown,
    { episodeId: number; language: string },
    unknown
  >;
  customRender(<AudioLanguageForm mutation={mutation} episode={item} />);
  return { mutateAsync };
};

describe("AudioLanguageForm", () => {
  it("posts the episode id and the selected language", async () => {
    const { mutateAsync } = renderForm();
    const user = userEvent.setup();

    await user.click(screen.getByPlaceholderText("Use Sonarr's (English)"));
    await user.click(await screen.findByText("Chinese"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledWith({ episodeId: 11, language: "zh" });
  });

  it("posts an empty language when the override is cleared", async () => {
    const { mutateAsync } = renderForm({
      ...episode,
      audioLanguageOverride: "zh",
    } as Item.Episode);
    const user = userEvent.setup();

    await user.click(screen.getByLabelText("Clear audio language"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledWith({ episodeId: 11, language: "" });
  });
});
