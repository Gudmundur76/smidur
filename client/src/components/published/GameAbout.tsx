import type { GameListing } from "@shared/gameListing";

/**
 * Phase 80 — visible English game info below a published game (About, features, controls, FAQ).
 * Mirrors the crawler HTML in server/publishedPages.ts so search engines and players see the same facts.
 */
export function GameAbout({ name, listing }: { name: string; listing: GameListing }) {
  const paragraphs = listing.about ? listing.about.split(/\n\n+/) : [];
  return (
    <section className="game-about" lang="en" aria-labelledby="game-about-title">
      <div className="game-about-intro">
        <p className="game-about-kicker">{listing.genres.length ? listing.genres.join(" · ") : listing.dimension === "2d" ? "2D browser game" : "3D browser game"} · Free · Desktop &amp; mobile</p>
        <h1 id="game-about-title">{name}</h1>
        {listing.tagline && <p className="game-about-tagline">{listing.tagline}</p>}
        <p>{listing.description}</p>
      </div>
      {paragraphs.length > 0 && (
        <div className="game-about-block">
          <h2>About {name}</h2>
          {paragraphs.map((text, index) => <p key={index}>{text}</p>)}
        </div>
      )}
      <div className="game-about-grid">
        {listing.features.length > 0 && (
          <div className="game-about-block">
            <h2>Features</h2>
            <ul>{listing.features.map(item => <li key={item}>{item}</li>)}</ul>
          </div>
        )}
        {listing.controls.length > 0 && (
          <div className="game-about-block">
            <h2>Controls</h2>
            <table>
              <tbody>
                {listing.controls.map(item => (
                  <tr key={`${item.input}-${item.action}`}><th scope="row">{item.input}</th><td>{item.action}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {listing.faq.length > 0 && (
        <div className="game-about-block">
          <h2>Frequently asked questions</h2>
          {listing.faq.map(item => (
            <details key={item.q} open>
              <summary><h3>{item.q}</h3></summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
