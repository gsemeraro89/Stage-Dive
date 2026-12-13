// "How to film a concert on your phone" (owner, 13 Dec 2026): a written guide for concert-goers. The words and
// sources live in src/lib/filming-guide.ts (shared with the Markdown copy and the structured data). It reuses the
// page head and the prose of the privacy page (.pg, .pg-prose in src/styles/pages.css); no new styling.
import type { Metadata } from "next";
import { Fragment } from "react";
import Link from "@/components/nav/IntentLink";
import { PageHead } from "@/components/gig/PageHead";
import { JsonLd } from "@/components/seo/JsonLd";
import {
  type Bit,
  FILMING_CHECKED,
  FILMING_DESCRIPTION,
  FILMING_LEAD,
  FILMING_PARTS,
  FILMING_PATH,
  FILMING_SEARCH_TITLE,
  FILMING_SOURCES,
  FILMING_TITLE,
  filmingArticleJsonLd,
} from "@/lib/filming-guide";
import { robotsFor, shareImages } from "@/lib/seo";
import { breadcrumbs } from "@/lib/structured-data";

export const revalidate = 86400;

export const metadata: Metadata = {
  title: { absolute: FILMING_SEARCH_TITLE },
  description: FILMING_DESCRIPTION,
  alternates: { canonical: FILMING_PATH, types: { "text/markdown": `${FILMING_PATH}.md` } },
  robots: robotsFor(true),
  openGraph: { type: "article", title: FILMING_SEARCH_TITLE, description: FILMING_DESCRIPTION, url: FILMING_PATH, images: shareImages(undefined) },
};

function Text({ bits }: { bits: Bit[] }) {
  return (
    <>
      {bits.map((b, i) =>
        typeof b === "string" ? (
          <Fragment key={i}>{b}</Fragment>
        ) : b.href.startsWith("/") ? (
          <Link key={i} href={b.href}>
            {b.text}
          </Link>
        ) : (
          <a key={i} href={b.href}>
            {b.text}
          </a>
        ),
      )}
    </>
  );
}

const checked = FILMING_CHECKED.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default function FilmingGuidePage() {
  return (
    <main data-od="filming-guide" className="pg">
      <JsonLd
        data={[
          filmingArticleJsonLd(),
          breadcrumbs([
            ["Home", "/"],
            [FILMING_TITLE, FILMING_PATH],
          ]),
        ]}
      />
      <PageHead trail={[{ label: "Film a concert" }]} lines={["Film a concert", "on your phone"]}>
        <p className="pg-lead" data-od="filming-lead">
          {FILMING_LEAD}
        </p>
      </PageHead>
      <article className="pg-prose" data-od="filming-text">
        {FILMING_PARTS.map((p) => (
          <Fragment key={p.id}>
            <h2 id={p.id}>{p.title}</h2>
            {p.paragraphs.map((x, i) => (
              <p key={i}>
                <Text bits={x} />
              </p>
            ))}
          </Fragment>
        ))}
        <h2 id="filming-sources">Sources</h2>
        <ul data-od="guide-sources">
          {FILMING_SOURCES.map((s) => (
            <li key={s.url}>
              <a href={s.url} rel="noopener">
                {s.name}
              </a>
            </li>
          ))}
        </ul>
        <p>Facts checked on {checked}.</p>
      </article>
    </main>
  );
}
