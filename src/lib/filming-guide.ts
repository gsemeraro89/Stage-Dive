// "How to film a concert on your phone" (owner, 13 Dec 2026): a written guide for concert-goers. Fixed, sourced
// text (checked 13 Dec 2026), no database. The page, its Markdown copy for AI assistants and its structured data
// all read from here, so they always say the same thing. Pure.
// Owner copy rules apply (CLAUDE.md): never "free", "archive", "upload", "full-length"; the video platform is not
// named (it may appear only next to a view count). One outside link in the text: the AI clip makers guide of the
// sister site aitooltech.net, where it helps the reader; never in the footer or sitewide.
import { abs } from "./seo";
import { SITE_NAME } from "./site";

export const FILMING_PATH = "/guides/film-a-concert-on-your-phone";
export const FILMING_TITLE = "How to film a concert on your phone";
export const FILMING_SEARCH_TITLE = "How to Film a Concert on Your Phone · Settings, Rules and AI Editing";
export const FILMING_DESCRIPTION =
  "Film a concert on your phone: check the phone policy, lock focus and exposure, keep the crowd in the sound, then cut, caption and reframe clips with AI.";
/** The day the facts were last checked against the sources below. */
export const FILMING_CHECKED = new Date("2026-12-13T00:00:00Z");
/** The one outside link in the text (tests/filming-guide.test.ts). */
export const CLIP_MAKERS_LINK = "https://aitooltech.net/best-ai-clip-makers/";

/** One piece of a paragraph: plain text, or a link (internal paths start with "/"). */
export type Bit = string | { text: string; href: string };
export type Part = { id: string; title: string; paragraphs: Bit[][] };

export const FILMING_LEAD =
  "To film a concert well on a phone, check the show's phone policy first, lock focus and exposure on the stage, keep the crowd and the room in the sound, and film a few moments rather than the whole show. AI editors can then cut, caption and reframe the clips in minutes.";

export const FILMING_PARTS: Part[] = [
  {
    id: "filming-rules",
    title: "Check the phone policy first",
    paragraphs: [
      [
        "More artists now ask for no-phone shows. At those concerts your phone is locked in a Yondr pouch at the door and opened again on the way out, so there is nothing to film. Bob Dylan has used the pouches for years and banned phones across his 2024 UK and European tour, Jack White has long played no-phone shows, Ghost's singer Tobias Forge called the band's ban a \"life-changer\", and Phoebe Bridgers took her no-phone tour, The Lost Tour, to Europe in late 2026.",
      ],
      [
        "The ticket and the venue's page say whether phones are allowed. Where they are, the people behind you came to see the band, not your screen: hold the phone low and film a minute, not the whole set.",
      ],
    ],
  },
  {
    id: "filming-settings",
    title: "Phone settings for a concert",
    paragraphs: [
      [
        "Stage lights change every second, and phones keep refocusing and re-exposing to follow them. On an iPhone, touch and hold the singer or the stage until \"AE/AF Lock\" appears: focus and exposure stay put. Then drag the exposure control beside the focus box down a little, so the spotlights and the faces in them do not burn to white.",
      ],
      [
        "Sound matters as much as the picture. On recent iPhones, Audio Zoom mutes the sounds around the subject when you zoom in, which strips out the crowd and the sound of the room. For a concert, turn it off in Settings > Camera > Record Sound (iOS 26.4 or later). Film horizontally if you want to watch the clip on a television later; vertical only suits phones.",
      ],
    ],
  },
  {
    id: "filming-edit",
    title: "Editing the clips with AI",
    paragraphs: [
      [
        "A night of phone footage is mostly shaky crowd shots with a few good minutes in between. AI clip makers find those minutes for you: they cut a long recording into short clips, reframe a horizontal shot to vertical by following the singer, and add captions. ",
        { text: "This comparison of AI clip makers", href: CLIP_MAKERS_LINK },
        " on AI Tool Tech tests the main ones, OpusClip, Vizard and Submagic among them, on price and on what each does best.",
      ],
      [
        "Keep the original files. An AI edit throws away most of the footage, and the moment you want next year may be the one it left out.",
      ],
    ],
  },
  {
    id: "filming-posting",
    title: "Posting a concert clip",
    paragraphs: [
      [
        "The music in your clip belongs to the band, its label and its songwriters, even if you filmed it. Video platforms recognise it automatically: the biggest one, with its Content ID system, made about 2.5 billion claims in 2025, and in more than 90% of them the rights holders chose to earn from the video rather than block it. A short clip usually stays online, with the ad money going to the rights holders; some block it, in some countries or everywhere.",
      ],
    ],
  },
  {
    id: "filming-watch",
    title: "Watch the whole show instead",
    paragraphs: [
      [
        "A phone clip keeps a memory; it rarely does justice to the band. ",
        SITE_NAME,
        " gathers complete concerts filmed by the festivals and broadcasters themselves, with several cameras and the sound from the desk: browse ",
        { text: "every concert", href: "/concerts" },
        ", the ",
        { text: "concerts in HD", href: "/hd" },
        ", or the ",
        { text: "most watched shows", href: "/best" },
        ".",
      ],
    ],
  },
];

/** Questions and answers: only in the Markdown copy (no visible Q&A on this page, so no FAQPage data). */
export const FILMING_QUESTIONS: { question: string; answer: string }[] = [
  {
    question: "How do I film a concert on my iPhone?",
    answer:
      "Touch and hold the stage until AE/AF Lock appears, drag the exposure down a little so the lights do not burn out, turn off Audio Zoom in Settings > Camera > Record Sound so the crowd stays in the sound, and film short moments rather than whole songs.",
  },
  {
    question: "Why do some concerts ban phones?",
    answer:
      "Artists such as Bob Dylan, Jack White, Ghost and Phoebe Bridgers want the audience watching the show, not their screens. Phones are locked in Yondr pouches at the door and opened on the way out.",
  },
  {
    question: "Can I post a concert video online?",
    answer:
      "You can, but the music belongs to the band, its label and its songwriters. Automatic music matching usually lets the clip stay online with the ad money going to the rights holders; some rights holders block it.",
  },
  {
    question: "Which AI tools edit concert footage?",
    answer:
      "AI clip makers such as OpusClip, Vizard and Submagic cut long recordings into short clips, reframe them to vertical by following the singer, and add captions.",
  },
];

export const FILMING_SOURCES: { name: string; url: string }[] = [
  { name: "Euronews: no phones allowed, Phoebe Bridgers takes The Lost Tour to Europe (9 Jun 2026)", url: "https://euronews.com/culture/2026/06/09/no-phones-allowed-phoebe-bridgers-takes-the-lost-tour-to-europe" },
  { name: "Apple iPhone User Guide: use iPhone camera tools to set up your shot (AE/AF Lock, exposure)", url: "https://support.apple.com/en-asia/guide/iphone/iph3dc593597/15.0/ios" },
  { name: "Tom's Guide: turn off Audio Zoom on iPhone for better concert sound (21 May 2026)", url: "https://tomsguide.com/phones/iphones/your-iphone-is-secretly-ruining-your-video-audio-heres-the-fix" },
  { name: "TorrentFreak: 2.5 billion Content ID claims in 2025 (6 Jun 2026)", url: "https://torrentfreak.com/youtube-processed-2.5-billion-content-id-copyright-claims-in-2025/" },
];

const plain = (p: Bit[]) => p.map((b) => (typeof b === "string" ? b : b.text)).join("");
const md = (p: Bit[]) => p.map((b) => (typeof b === "string" ? b : `[${b.text}](${abs(b.href)})`)).join("");

/** The guide as plain text, for tests and word counts. */
export function filmingText(): string {
  return [FILMING_LEAD, ...FILMING_PARTS.flatMap((p) => [p.title, ...p.paragraphs.map(plain)])].join("\n\n");
}

/** /guides/film-a-concert-on-your-phone.md for AI assistants: the same text and links as the page, plus Q&A. */
export function filmingMarkdown(): string {
  return [
    `# ${FILMING_TITLE}`,
    "",
    `Checked ${FILMING_CHECKED.toISOString().slice(0, 10)}. Source: ${abs(FILMING_PATH)}`,
    "",
    FILMING_LEAD,
    "",
    ...FILMING_PARTS.flatMap((p) => [`## ${p.title}`, "", ...p.paragraphs.flatMap((x) => [md(x), ""])]),
    "## Questions and answers",
    "",
    ...FILMING_QUESTIONS.flatMap((q) => [`### ${q.question}`, "", q.answer, ""]),
    "## Sources",
    "",
    ...FILMING_SOURCES.map((s) => `- [${s.name}](${s.url})`),
    "",
  ].join("\n");
}

/** schema.org Article for the page (only what the page shows). */
export function filmingArticleJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: FILMING_TITLE,
    description: FILMING_LEAD,
    url: abs(FILMING_PATH),
    mainEntityOfPage: abs(FILMING_PATH),
    dateModified: FILMING_CHECKED.toISOString().slice(0, 10),
    inLanguage: "en",
    publisher: { "@type": "Organization", name: SITE_NAME, url: abs("/") },
    about: ["Concert", "Smartphone video", "Video editing", "No-phone concerts"],
  };
}
