// "How to film a concert on your phone" (owner, 13 Dec 2026): copy rules, links, SEO plumbing.
import { describe, expect, it } from "vitest";
import {
  CLIP_MAKERS_LINK,
  FILMING_DESCRIPTION,
  FILMING_LEAD,
  FILMING_PARTS,
  FILMING_PATH,
  FILMING_QUESTIONS,
  FILMING_SEARCH_TITLE,
  FILMING_SOURCES,
  filmingArticleJsonLd,
  filmingMarkdown,
  filmingText,
} from "../src/lib/filming-guide";
import { buildSitemap } from "../src/lib/sitemap";
import { llmsTxt } from "../src/lib/llms";
import { readFileSync } from "node:fs";

const BANNED = /\b(free|archive|upload(ed|s)?|full-length)\b|youtube/i;
const links = FILMING_PARTS.flatMap((p) => p.paragraphs.flat()).filter((b): b is { text: string; href: string } => typeof b !== "string");

describe("filming guide", () => {
  it("keeps the owner's copy rules in every visible word, title and description", () => {
    for (const t of [filmingText(), FILMING_SEARCH_TITLE, FILMING_DESCRIPTION, ...FILMING_QUESTIONS.flatMap((q) => [q.question, q.answer]), ...FILMING_SOURCES.map((s) => s.name)])
      expect(t).not.toMatch(BANNED);
  });

  it("answers first, is long enough, and has exactly one outside link in its text", () => {
    expect(FILMING_LEAD).toMatch(/^To film a concert well on a phone/);
    expect(FILMING_LEAD.length).toBeLessThan(400);
    expect(filmingText().split(/\s+/).length).toBeGreaterThan(500);
    expect(links.filter((l) => !l.href.startsWith("/")).map((l) => l.href)).toEqual([CLIP_MAKERS_LINK]);
    expect(links.filter((l) => l.href.startsWith("/")).map((l) => l.href)).toEqual(["/concerts", "/hd", "/best"]);
    expect(FILMING_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });

  it("Markdown copy: the text, absolute links, questions and sources", () => {
    const md = filmingMarkdown();
    expect(md.startsWith("# How to film a concert on your phone")).toBe(true);
    expect(md).toContain(`(${CLIP_MAKERS_LINK})`);
    expect(md).not.toContain("](/");
    for (const q of FILMING_QUESTIONS) expect(md).toContain(`### ${q.question}`);
    expect(md).toContain("## Sources");
    expect(md.match(/https:\/\/aitooltech\.net\//g)?.length).toBe(1);
  });

  it("is an Article, in the sitemap, in llms.txt and has its .md address", () => {
    expect(filmingArticleJsonLd()["@type"]).toBe("Article");
    expect(buildSitemap([], []).map((e) => e.path)).toContain(FILMING_PATH);
    expect(llmsTxt({ bands: [], venues: [], genres: [], decades: [], tours: [] } as unknown as Parameters<typeof llmsTxt>[0])).toContain(`${FILMING_PATH})`);
    expect(readFileSync("next.config.mjs", "utf8")).toContain(`{ source: "${FILMING_PATH}.md", destination: "/md${FILMING_PATH}" }`);
  });
});
