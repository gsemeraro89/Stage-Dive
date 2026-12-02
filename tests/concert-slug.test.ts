// A new concert's address: band, venue, year; the city when the venue is unknown; never the video title.
import { describe, expect, it } from "vitest";
import { concertSlugBase } from "../src/lib/collector/store";
import { bootlegSlug } from "../src/lib/collector/bootleg-publish";

describe("concert addresses", () => {
  it("uses band, venue and year", () => {
    expect(concertSlugBase("Metallica", "The Metro", "Chicago", 1983)).toBe("metallica-the-metro-1983");
  });
  it("falls back to the city, then to band and year", () => {
    expect(concertSlugBase("INXS", "", "Buenos Aires", 1991)).toBe("inxs-buenos-aires-1991");
    expect(bootlegSlug(concertSlugBase("INXS", "", "Buenos Aires", 1991))).toBe("inxs-buenos-aires-1991-bootleg");
    expect(concertSlugBase("Genesis", " ", null, 1992)).toBe("genesis-1992");
  });
});
