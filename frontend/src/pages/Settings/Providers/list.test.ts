import { describe, expect, it } from "vitest";
import { ProviderList, providerName } from "./list";

describe("providerName", () => {
  it.each([
    ["opensubtitlescom", "OpenSubtitles.com"],
    ["addic7ed", "Addic7ed"],
    ["someprovider", "someprovider"],
  ])("names %s as %s", (id, name) => {
    expect(providerName(id)).toBe(name);
  });

  it("has a display name for every listed provider", () => {
    expect(ProviderList.filter((provider) => !provider.name)).toEqual([]);
  });
});
