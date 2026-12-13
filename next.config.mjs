// Plain JavaScript, not next.config.ts: a TypeScript config makes `next start` load the SWC compiler
// (about 24 MB of native code) on the 512 MB Render server just to read this file (3 Dec 2026).
/** @type {import("next").NextConfig} */
const nextConfig = {
  images: {
    // YouTube thumbnails.
    remotePatterns: [{ protocol: "https", hostname: "i.ytimg.com" }],
  },
  // The Render server has 512 MB: rendered pages are kept on disk, not in memory (lesson from OpenDecks).
  cacheMaxMemorySize: 0,
  // Render's edge (Cloudflare) compresses every response with Brotli on the way out, so gzip here only
  // costs memory and CPU on the 512 MB server (3 Dec 2026).
  compress: false,
  // Markdown copies of concert, band and song pages for AI assistants (src/lib/llms.ts).
  async rewrites() {
    return [
      { source: "/concerts/:slug([a-z0-9-]+)\\.md", destination: "/md/concerts/:slug" },
      { source: "/artists/:slug([a-z0-9-]+)\\.md", destination: "/md/artists/:slug" },
      // Festival and venue years (src/lib/venue-years.ts).
      { source: "/venues/:slug([a-z0-9-]+)/:year(\\d{4})\\.md", destination: "/md/venues/:slug/:year" },
      // "Best of" rankings (src/lib/best.ts).
      { source: "/best/:slug([a-z0-9-]+)\\.md", destination: "/md/best/:slug" },
      // Full concerts in HD (src/lib/hd.ts).
      { source: "/hd.md", destination: "/md/hd" },
      // "STAGEDIVE in numbers" (src/lib/stats.ts).
      { source: "/stats.md", destination: "/md/stats" },
      // Guides (src/lib/filming-guide.ts).
      { source: "/guides/film-a-concert-on-your-phone.md", destination: "/md/guides/film-a-concert-on-your-phone" },
      // Songs played live (src/lib/songs.ts): a band's songs and one song.
      { source: "/songs/:band([a-z0-9-]+)\\.md", destination: "/md/songs/:band" },
      { source: "/songs/:band([a-z0-9-]+)/:song([a-z0-9-]+)\\.md", destination: "/md/songs/:band/:song" },
      // News topic pages (src/lib/news/hubs.ts), before the articles.
      { source: "/news/:hub(tours|festivals|live-albums|new-music|reunions)\\.md", destination: "/md/news-hubs/:hub" },
      // News articles (src/lib/news/seo.ts).
      { source: "/news/:slug([a-z0-9-]+)\\.md", destination: "/md/news/:slug" },
    ];
  },
};

export default nextConfig;
