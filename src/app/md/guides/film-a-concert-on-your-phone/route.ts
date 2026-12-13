// /guides/film-a-concert-on-your-phone.md (rewritten here by next.config.mjs): the filming guide as Markdown for
// AI assistants, with its questions and answers. The HTML page stays the canonical one (Link header).
import { FILMING_PATH, filmingMarkdown } from "@/lib/filming-guide";
import { abs, siteIsIndexable } from "@/lib/seo";

export const revalidate = 86400;

export function GET() {
  return new Response(filmingMarkdown(), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${abs(FILMING_PATH)}>; rel="canonical"`,
      ...(siteIsIndexable() ? {} : { "X-Robots-Tag": "noindex, nofollow" }),
    },
  });
}
