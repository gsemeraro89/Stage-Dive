// The sister sites, typed as the last line of the footer on every page (owner, 4 Dec 2026).
// Plain followed links, no tracking parameters. They open in a new tab so the gig keeps playing here.
const SISTERS = [
  { name: "FullDJSet", href: "https://fulldjset.com", what: "DJ sets, start to finish" },
  { name: "TheFullMovies", href: "https://thefullmovies.art", what: "films, the whole reel" },
] as const;

export function SisterSites() {
  return (
    <p className="zn-foot-sisters" data-od="footer-sisters">
      <span className="zn-foot-sisters-label">Sister sites ///</span>
      {SISTERS.map((site) => (
        <span key={site.href} className="zn-foot-sister">
          <a href={site.href} target="_blank" rel="noopener">
            {site.name}
          </a>
          : {site.what}
        </span>
      ))}
    </p>
  );
}
