import { describe, expect, it } from "vitest";
import { framePlacement } from "../src/lib/player/placement";
import { adoptsStandby, shouldOffer, standbyShown } from "../src/lib/player/standby";

describe("concert page video ready before play (Search Console, 3 Dec 2026)", () => {
  it("cues the page's concert only when nothing else is current, and only once", () => {
    expect(shouldOffer(null, null, "a")).toBe(true);
    expect(shouldOffer(null, "a", "a")).toBe(false);
    expect(shouldOffer(null, "b", "a")).toBe(true); // another concert page
    expect(shouldOffer("b", null, "a")).toBe(false); // never one player over another concert
    expect(shouldOffer("a", null, "a")).toBe(false);
  });
  it("shows the cued player over its own page's slot only, once it is ready", () => {
    expect(standbyShown(null, { youtubeId: "a", ready: true }, "a")).toBe(true);
    expect(standbyShown(null, { youtubeId: "a", ready: false }, "a")).toBe(false); // the thumbnail stays until then
    expect(standbyShown(null, { youtubeId: "a", ready: true }, "b")).toBe(false);
    expect(standbyShown(null, { youtubeId: "a", ready: true }, null)).toBe(false);
    expect(standbyShown("a", { youtubeId: "a", ready: true }, "a")).toBe(false);
  });
  it("plays the cued video in place when its own concert is asked for", () => {
    expect(adoptsStandby(null, "a", "a", true)).toBe(true);
    expect(adoptsStandby(null, "a", "b", true)).toBe(false);
    expect(adoptsStandby(null, "a", "a", false)).toBe(false);
    expect(adoptsStandby("c", "a", "a", true)).toBe(false);
  });
  it("hides a cued player when its slot goes, instead of keeping it like a playing one", () => {
    expect(framePlacement(false, true, true)).toBe("place");
    expect(framePlacement(false, false, true)).toBe("hide");
    expect(framePlacement(true, false, true)).toBe("keep");
  });
});
