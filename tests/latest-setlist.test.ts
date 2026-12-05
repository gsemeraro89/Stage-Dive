import { describe, expect, it } from "vitest";
import { bandAnswers } from "../src/lib/answers";
import {
  bandSetlistDescription,
  bandSetlistTitle,
  bandTitleMetadata,
  eventPlace,
  latestSetlistFrom,
  latestSetlistQuestion,
  latestSetlistSentence,
  pickLatestSetlistConcert,
  TITLE_MAX,
  type LatestSetlist,
} from "../src/lib/latest-setlist";
import { bandMarkdown } from "../src/lib/llms";

const BANNED = /\b(free|archive|upload(ed)?|full-length)\b|youtube/i;

const track = (title: string, time: number | null = null) => ({ title, time, unidentified: false });

function latest(over: Partial<LatestSetlist> = {}): LatestSetlist {
  return {
    slug: "green-lung-desertfest-london-2024",
    event: "Desertfest London 2024",
    year: 2024,
    date: "2024-05-04",
    songs: [
      { title: "Old Gods", time: 0 },
      { title: "Woodland Rites", time: 300 },
      { title: "Let the Devil In", time: 640 },
      { title: "Lady Lucifer", time: 2900 },
    ],
    others: 1,
    ...over,
  };
}

describe("picking the latest setlist", () => {
  const c = (id: number, year: number | null, bootleg: unknown = null, venue = true, on: string | null = null) => ({
    id,
    slug: `c${id}`,
    bootleg,
    performedYear: year,
    performedOn: on,
    venue: venue ? { name: `Place ${id}` } : null,
  });
  const songs = new Map([
    [1, 12],
    [2, 15],
    [3, 2],
    [4, 20],
    [5, 10],
    [6, 10],
  ]);

  it("takes the newest official concert with at least three songs, a place and a year", () => {
    const concerts = [c(1, 2010), c(2, 2019), c(3, 2024), c(4, 2023, { channel: "fan" }), c(5, 2022, null, false)];
    expect(pickLatestSetlistConcert(concerts, songs)?.id).toBe(2);
  });

  it("falls back to a bootleg when no official concert has a setlist", () => {
    expect(pickLatestSetlistConcert([c(3, 2024), c(4, 2023, { channel: "fan" })], songs)?.id).toBe(4);
  });

  it("orders the same year by day", () => {
    expect(pickLatestSetlistConcert([c(5, 2022, null, true, "2022-06-01"), c(6, 2022, null, true, "2022-08-01")], songs)?.id).toBe(6);
  });

  it("skips a place whose name would put YouTube in the title", () => {
    const yt = { ...c(4, 2024), venue: { name: "YouTube Theater" } };
    expect(pickLatestSetlistConcert([yt, c(2, 2019)], songs)?.id).toBe(2);
  });

  it("names the event by the place before the comma", () => {
    expect(eventPlace("Bloodstock Open Air, Ronnie James Dio Stage")).toBe("Bloodstock Open Air");
    expect(eventPlace("Rock am Ring")).toBe("Rock am Ring");
  });

  it("returns null without a usable setlist", () => {
    expect(pickLatestSetlistConcert([c(3, 2024), c(7, 2024)], songs)).toBeNull();
  });

  it("builds the setlist from the concert's lines, songs only", () => {
    const l = latestSetlistFrom(
      { id: 1, slug: "x", bootleg: null, performedYear: 1997, performedOn: new Date("1997-06-28"), venue: { name: "Glastonbury" } },
      [track("Intro", 0), track("Lucky", 60), { title: "ID", time: 300, unidentified: true }, track("Creep", 400), track("Karma Police / Exit Music", 700)],
      5,
    );
    expect(l?.event).toBe("Glastonbury 1997");
    expect(l?.date).toBe("1997-06-28");
    expect(l?.others).toBe(4);
    expect(l?.songs.map((s) => s.title)).toContain("Creep");
    expect(l?.songs.some((s) => s.title === "ID")).toBe(false);
  });
});

describe("setlist titles and descriptions", () => {
  it("names the show and promises the video", () => {
    expect(bandSetlistTitle("Green Lung", latest({ event: "Desertfest 2024" }))).toBe("Green Lung Setlist Live: Desertfest 2024 + Full Concert Video");
  });

  it("shortens long titles step by step to about 60 characters", () => {
    for (const [name, event] of [
      ["Radiohead", "Glastonbury Festival 1997"],
      ["Metallica", "Rock am Ring 2023"],
      ["Queens of the Stone Age", "Lowlands 2023"],
      ["The Jon Spencer Blues Explosion", "Haldern Pop Festival 2011"],
    ]) {
      const t = bandSetlistTitle(name, latest({ event }));
      expect(t.startsWith(`${name} Setlist`)).toBe(true);
      if (`${name} Setlist + Full Concert Video`.length <= TITLE_MAX) expect(t.length).toBeLessThanOrEqual(TITLE_MAX);
    }
    expect(bandSetlistTitle("Metallica", latest({ event: "Glastonbury Festival 2014" }))).toBe("Metallica Setlist Live: Glastonbury Festival 2014 · Full Concert");
  });

  it("drops the site name only when it would not fit", () => {
    expect(bandTitleMetadata("Short Setlist: X 2020")).toBe("Short Setlist: X 2020");
    expect(bandTitleMetadata("Green Lung Setlist Live: Desertfest 2024 + Full Concert Video")).toEqual({
      absolute: "Green Lung Setlist Live: Desertfest 2024 + Full Concert Video",
    });
  });

  it("describes the songs, the opener and the closer", () => {
    const d = bandSetlistDescription("Green Lung", latest());
    expect(d).toBe("The 4 songs Green Lung played at Desertfest London 2024, opening with “Old Gods” and closing with “Lady Lucifer”. Watch the full show + 1 more concert.");
    expect(d.length).toBeLessThanOrEqual(160);
    expect(bandSetlistDescription("Green Lung", latest({ others: 0 }))).toMatch(/Watch the full show\.$/);
  });

  it("skips a recorded intro or outro when naming the opener and closer", () => {
    const withIntro = latest({ songs: [{ title: "Prologue", time: 0 }, { title: "Old Gods", time: 60 }, { title: "Lady Lucifer", time: 300 }, { title: "Outro", time: 600 }] });
    expect(bandSetlistDescription("Green Lung", withIntro)).toContain("opening with “Old Gods” and closing with “Lady Lucifer”");
  });

  it("drops the opener and closer when the description gets too long", () => {
    const long = latest({ songs: [{ title: "A".repeat(60), time: null }, { title: "B", time: null }, { title: "C".repeat(60), time: null }] });
    const d = bandSetlistDescription("Green Lung", long);
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d).not.toContain("opening with");
  });

  it("never uses the banned words", () => {
    const l = latest();
    for (const text of [bandSetlistTitle("Green Lung", l), bandSetlistDescription("Green Lung", l), latestSetlistSentence("Green Lung", l)]) {
      expect(text).not.toMatch(BANNED);
    }
  });
});

describe("answers and Markdown", () => {
  const concert = {
    id: 1,
    slug: "green-lung-desertfest-london-2024",
    title: "Green Lung at Desertfest",
    credits: "Green Lung",
    artists: [],
    bootleg: null,
    durationSeconds: 3600,
    viewCount: 1000,
    performedYear: 2024,
    performedOn: new Date("2024-05-04"),
    hasSetlist: true,
    venue: { slug: "desertfest-london", name: "Desertfest London", city: "London", country: "United Kingdom" },
    venueKind: { slug: "festival", name: "Festival" },
    genres: [{ slug: "doom", name: "Doom" }],
    tour: null,
    city: "London",
    youtubeId: "abc",
  };

  it("opens the band lead with the latest setlist and asks what was played", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = bandAnswers({ name: "Green Lung", origin: "London" }, [concert as any], [["Old Gods"]], [], latest());
    expect(a.lead.startsWith(latestSetlistSentence("Green Lung", latest()))).toBe(true);
    expect(a.questions.map((q) => q.question)).toContain(latestSetlistQuestion("Green Lung", latest()).question);
  });

  it("keeps today's lead without a setlist", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = bandAnswers({ name: "Green Lung", origin: null }, [concert as any]);
    expect(a.lead.startsWith("STAGEDIVE has")).toBe(true);
  });

  it("lists the latest setlist in the band's Markdown copy, timed songs linked", () => {
    const md = bandMarkdown(
      { name: "Green Lung", slug: "green-lung", bio: null, origin: null, bornYear: null, label: null, aka: null },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      [concert as any],
      [],
      [],
      undefined,
      latest(),
    );
    expect(md).toContain("## Latest setlist: Desertfest London 2024");
    expect(md).toContain("2. [Woodland Rites](");
    expect(md).toContain("?t=300)");
    expect(md).not.toMatch(BANNED);
  });
});
