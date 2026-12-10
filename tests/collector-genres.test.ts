// The genres saved with a new concert: the site's genres only, each once (10 Dec 2026 run failure).
import { describe, expect, it } from "vitest";
import { siteGenreNames } from "../src/lib/collector/store";

describe("siteGenreNames", () => {
  it("keeps each site genre once, in the classifier's order", () => {
    expect(siteGenreNames(["metal", "stoner", "metal"])).toEqual(["metal", "stoner"]);
  });
  it("drops genres the site does not list", () => {
    expect(siteGenreNames(["metal", "polka"])).toEqual(["metal"]);
  });
  it("returns nothing for no genres", () => {
    expect(siteGenreNames([])).toEqual([]);
  });
});
