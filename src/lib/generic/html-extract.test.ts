import { describe, it, expect } from "vitest";
import { extractTextBySelector, extractWikipediaSection, extractClubWebsiteFromWikiPage, extractClubLeagueFromWikiPage } from "./html-extract.js";

describe("extractTextBySelector", () => {
  const html = `
    <table>
      <tbody>
        <tr><td><a href="/wiki/FC_Halifax_Town">FC Halifax Town</a></td></tr>
        <tr><td><a href="/wiki/Wrexham_AFC">Wrexham AFC</a></td></tr>
        <tr><td><a href="/wiki/Altrincham_FC">Altrincham FC</a></td></tr>
      </tbody>
    </table>
  `;

  it("returns text from all elements matching the selector", () => {
    const result = extractTextBySelector(html, "tbody tr td a");

    expect(result).toEqual(["FC Halifax Town", "Wrexham AFC", "Altrincham FC"]);
  });

  it("returns a single match when selector targets one element", () => {
    const result = extractTextBySelector(html, "tbody tr:first-child td a");

    expect(result).toEqual(["FC Halifax Town"]);
  });

  it("returns an empty array when no elements match", () => {
    const result = extractTextBySelector(html, "tbody tr td span");

    expect(result).toEqual([]);
  });

  it("trims whitespace from extracted text", () => {
    const spacedHtml = "<div>  padded text  </div>";

    const result = extractTextBySelector(spacedHtml, "div");

    expect(result).toEqual(["padded text"]);
  });

  it("excludes elements with no text content", () => {
    const mixedHtml = `
      <ul>
        <li><a>Solihull Moors</a></li>
        <li><a></a></li>
        <li><a>Eastleigh FC</a></li>
      </ul>
    `;

    const result = extractTextBySelector(mixedHtml, "li a");

    expect(result).toEqual(["Solihull Moors", "Eastleigh FC"]);
  });

  it("handles nth-child selectors", () => {
    const result = extractTextBySelector(html, "tbody tr:nth-child(n+2) td a");

    expect(result).toEqual(["Wrexham AFC", "Altrincham FC"]);
  });
});

// ── extractWikipediaSection ───────────────────────────────────────────────────

const flatSectionHtml = `
  <html><body>
    <h2 id="Clubs">Clubs</h2>
    <table><tbody>
      <tr><td><a href="/wiki/FC_Halifax_Town">FC Halifax Town</a></td><td>Halifax</td></tr>
      <tr><td><a href="/wiki/Wrexham_AFC">Wrexham AFC</a></td><td>Wrexham</td></tr>
    </tbody></table>
    <p>Two clubs compete.</p>
    <h2 id="History">History</h2>
    <p>Founded in 1890.</p>
  </body></html>
`;

const mwHeadingHtml = `
  <html><body>
    <div class="mw-heading mw-heading2"><h2 id="Clubs">Clubs</h2></div>
    <table><tbody>
      <tr><td><a href="/wiki/FC_Halifax_Town">FC Halifax Town</a></td></tr>
    </tbody></table>
    <div class="mw-heading mw-heading2"><h2 id="History">History</h2></div>
    <p>Should not appear.</p>
  </body></html>
`;

const sectionWrappedHtml = `
  <html><body>
    <section>
      <h2 id="Clubs">Clubs</h2>
      <table><tbody>
        <tr><td><a href="/wiki/FC_Halifax_Town">FC Halifax Town</a></td></tr>
      </tbody></table>
    </section>
    <section>
      <h2 id="History">History</h2>
      <p>Should not appear.</p>
    </section>
  </body></html>
`;

describe("extractWikipediaSection — section ID mode", () => {
  it("returns clubs from a table in a flat-structure section", () => {
    const { clubs } = extractWikipediaSection(flatSectionHtml, "Clubs");

    expect(clubs).toHaveLength(2);
    expect(clubs[0]).toEqual({ name: "FC Halifax Town", url: "https://en.wikipedia.org/wiki/FC_Halifax_Town" });
    expect(clubs[1]).toEqual({ name: "Wrexham AFC", url: "https://en.wikipedia.org/wiki/Wrexham_AFC" });
  });

  it("resolves relative wiki hrefs to absolute URLs", () => {
    const { clubs } = extractWikipediaSection(flatSectionHtml, "Clubs");

    expect(clubs[0].url).toMatch(/^https:\/\/en\.wikipedia\.org/);
  });

  it("returns empty result when section ID is not found", () => {
    const result = extractWikipediaSection(flatSectionHtml, "Nonexistent_Section");

    expect(result.clubs).toHaveLength(0);
    expect(result.paragraphs).toHaveLength(0);
  });

  it("accepts section IDs with underscores as used in Wikipedia heading ids", () => {
    const html = `<html><body><h2 id="Current_clubs">Current clubs</h2><table><tbody><tr><td><a href="/wiki/FC_Halifax_Town">FC Halifax Town</a></td></tr></tbody></table></body></html>`;
    const { clubs } = extractWikipediaSection(html, "Current_clubs");

    expect(clubs).toHaveLength(1);
  });

  it("resolves every Parsoid href form to a single-base absolute URL", () => {
    // The four anchor forms Wikipedia HTML serves: absolute, root-relative,
    // protocol-relative (the double-base bug), and Parsoid page-relative
    const html = `
      <html><body>
        <h2 id="Clubs">Clubs</h2>
        <table><tbody>
          <tr><td><a href="https://en.wikipedia.org/wiki/Absolute_FC">Absolute FC</a></td></tr>
          <tr><td><a href="/wiki/Root_Relative_FC">Root Relative FC</a></td></tr>
          <tr><td><a href="//en.wikipedia.org/wiki/AFC_Fylde">AFC Fylde</a></td></tr>
          <tr><td><a href="./Page_Relative_FC">Page Relative FC</a></td></tr>
        </tbody></table>
      </body></html>
    `;
    const { clubs } = extractWikipediaSection(html, "Clubs");

    expect(clubs.map((c) => c.url)).toEqual([
      "https://en.wikipedia.org/wiki/Absolute_FC",
      "https://en.wikipedia.org/wiki/Root_Relative_FC",
      "https://en.wikipedia.org/wiki/AFC_Fylde",
      "https://en.wikipedia.org/wiki/Page_Relative_FC",
    ]);
  });

  it("does not produce a double base for protocol-relative hrefs", () => {
    const html = `<html><body><h2 id="Clubs">Clubs</h2><table><tbody><tr><td><a href="//en.wikipedia.org/wiki/AFC_Fylde">AFC Fylde</a></td></tr></tbody></table></body></html>`;
    const { clubs } = extractWikipediaSection(html, "Clubs");

    expect(clubs[0].url).not.toContain("en.wikipedia.org//en.wikipedia.org");
    expect(clubs[0].url).toBe("https://en.wikipedia.org/wiki/AFC_Fylde");
  });

  it("stops collecting nodes at the next same-level heading", () => {
    const { paragraphs } = extractWikipediaSection(flatSectionHtml, "Clubs");

    expect(paragraphs).toContain("Two clubs compete.");
    expect(paragraphs).not.toContain("Founded in 1890.");
  });

  it("extracts clubs when heading is wrapped in a mw-heading div", () => {
    const { clubs } = extractWikipediaSection(mwHeadingHtml, "Clubs");

    expect(clubs).toHaveLength(1);
    expect(clubs[0].name).toBe("FC Halifax Town");
  });

  it("stops at next mw-heading div of the same level", () => {
    const { paragraphs } = extractWikipediaSection(mwHeadingHtml, "Clubs");

    expect(paragraphs).not.toContain("Should not appear.");
  });

  it("extracts clubs from a section-wrapped Wikipedia structure", () => {
    const { clubs } = extractWikipediaSection(sectionWrappedHtml, "Clubs");

    expect(clubs).toHaveLength(1);
    expect(clubs[0].name).toBe("FC Halifax Town");
  });

  it("extracts paragraphs from p elements in the section", () => {
    const { paragraphs } = extractWikipediaSection(flatSectionHtml, "Clubs");

    expect(paragraphs).toContain("Two clubs compete.");
  });

  it("extracts tableRows with all cell text", () => {
    const { tableRows } = extractWikipediaSection(flatSectionHtml, "Clubs");

    expect(tableRows[0]).toContain("Halifax");
  });
});

describe("extractWikipediaSection — division-style tables (position number in first column)", () => {
  const divisionTableHtml = `
    <html><body>
      <h2 id="Premier_Division_North">Premier Division North</h2>
      <table><tbody>
        <tr><th>#</th><th>Club</th><th>Town</th></tr>
        <tr><td>1</td><td><a href="/wiki/Club_A">Club A</a></td><td>Town A</td></tr>
        <tr><td>2</td><td><a href="/wiki/Club_B">Club B</a></td><td>Town B</td></tr>
        <tr><td>3</td><td><a href="/wiki/Club_C">Club C</a></td><td>Town C</td></tr>
      </tbody></table>
    </body></html>
  `;

  const noLinkRowHtml = `
    <html><body>
      <h2 id="Clubs">Clubs</h2>
      <table><tbody>
        <tr><td>Notes row with no link</td></tr>
        <tr><td><a href="/wiki/Club_A">Club A</a></td></tr>
      </tbody></table>
    </body></html>
  `;

  it("returns club names from the linked column, not the position-number column", () => {
    const { clubs } = extractWikipediaSection(divisionTableHtml, "Premier_Division_North");

    expect(clubs[0].name).toBe("Club A");
    expect(clubs[0].url).toBe("https://en.wikipedia.org/wiki/Club_A");
  });

  it("counts only rows that have a linked cell", () => {
    const { clubs } = extractWikipediaSection(divisionTableHtml, "Premier_Division_North");

    expect(clubs).toHaveLength(3);
  });

  it("returns club name from a th[scope=row] cell (Wikipedia standings table pattern)", () => {
    const standingsHtml = `
      <html><body>
        <h2 id="Premier_Division_North">Premier Division North</h2>
        <table><tbody>
          <tr><th>Pos</th><th>Club</th><th>P</th></tr>
          <tr><td>1</td><th scope="row"><a href="/wiki/Club_A">Club A</a></th><td>38</td></tr>
          <tr><td>2</td><th scope="row"><a href="/wiki/Club_B">Club B</a></th><td>35</td></tr>
        </tbody></table>
      </body></html>
    `;
    const { clubs } = extractWikipediaSection(standingsHtml, "Premier_Division_North");

    expect(clubs).toHaveLength(2);
    expect(clubs[0].name).toBe("Club A");
  });

  it("skips rows with no linked cell", () => {
    const { clubs } = extractWikipediaSection(noLinkRowHtml, "Clubs");

    expect(clubs).toHaveLength(1);
    expect(clubs[0].name).toBe("Club A");
  });
});

describe("extractWikipediaSection — non-club tables in scope (season infobox, Col-begin layout)", () => {
  it("skips the season infobox's prev/next-season nav row and returns the real club", () => {
    // Mirrors the {{Infobox football league season}} output: a table.infobox
    // whose last row is a prev/next-season nav (link-bearing cells, no
    // wikitable class), rendered before the real standings table.
    const html = `
      <html><body>
        <h2 id="Premier_Division">Premier Division</h2>
        <table class="infobox"><tbody>
          <tr><th>Season</th><td>2026–27</td></tr>
          <tr><td colspan="2">← <a href="/wiki/2025–26_League#Premier_Division">2025–26</a> <a href="/wiki/2027–28_League#Premier_Division">2027–28</a> →</td></tr>
        </tbody></table>
        <table class="wikitable"><tbody>
          <tr><th>Pos</th><th>Team</th></tr>
          <tr><td>1</td><td><a href="/wiki/Bradford_Town_F.C.">Bradford Town</a></td></tr>
        </tbody></table>
      </body></html>
    `;
    const { clubs } = extractWikipediaSection(html, "Premier_Division");

    expect(clubs).toHaveLength(1);
    expect(clubs[0].name).toBe("Bradford Town");
  });

  it("skips a Col-begin layout table containing a locmap style block and pin-label divs", () => {
    // Mirrors the "Stadia and locations" Col-begin/location-map output: a
    // role="presentation" table whose cell holds an inline <style> block plus
    // absolutely-positioned pin-label divs — no wikitable class either.
    const html = `
      <html><body>
        <h2 id="Premier_Division">Premier Division</h2>
        <table class="wikitable"><tbody>
          <tr><th>Pos</th><th>Team</th></tr>
          <tr><td>1</td><td><a href="/wiki/Burscough_F.C.">Burscough</a></td></tr>
        </tbody></table>
        <table class=" col-begin " role="presentation"><tbody>
          <tr><td>
            <div class="locmap">
              <style>.mw-parser-output .locmap .od{position:absolute}.mw-parser-output .locmap .id{position:absolute;line-height:0}</style>
              <div class="od"><div class="pv"><a href="/wiki/Burscough_F.C.">Burscough</a></div></div>
              <div class="od"><div class="pv"><a href="/wiki/AFC_Fylde">AFC Fylde</a></div></div>
              <div class="thumbcaption">Locations of the 2026–27 League Premier Division teams</div>
            </div>
          </td></tr>
        </tbody></table>
      </body></html>
    `;
    const { clubs } = extractWikipediaSection(html, "Premier_Division");

    expect(clubs).toHaveLength(1);
    expect(clubs[0].name).toBe("Burscough");
    expect(clubs.every((c) => !c.name.includes("mw-parser-output"))).toBe(true);
    expect(clubs.every((c) => !c.name.includes("position:absolute"))).toBe(true);
  });

  it("prefers the {{Sports table}}-anchored table over a head-to-head results grid in the same section", () => {
    // Mirrors the Southern Counties East / South West Peninsula pattern: a
    // Results table subsection renders every club as both a row header and a
    // column header (class="wikitable plainrowheaders"), which would double
    // (or more) count clubs already listed in the real standings table. The
    // real table is marked with a <span class="anchor" id="sports-table-{id}">
    // immediately before it.
    const html = `
      <html><body>
        <h2 id="Premier_Division">Premier Division</h2>
        <p><span class="anchor" id="sports-table-Premier_Division"></span></p>
        <table class="wikitable"><tbody>
          <tr><th>Pos</th><th>Team</th></tr>
          <tr><td>1</td><td><a href="/wiki/Bearsted_F.C.">Bearsted</a></td></tr>
          <tr><td>2</td><td><a href="/wiki/Fisher_F.C.">Fisher</a></td></tr>
        </tbody></table>
        <h3 id="Results_Table">Results Table</h3>
        <table class="wikitable plainrowheaders"><tbody>
          <tr><th></th><th><a href="/wiki/Bearsted_F.C.">BEA</a></th><th><a href="/wiki/Fisher_F.C.">FIS</a></th></tr>
          <tr><th scope="row"><a href="/wiki/Bearsted_F.C.">Bearsted</a></th><td></td><td>2–1</td></tr>
          <tr><th scope="row"><a href="/wiki/Fisher_F.C.">Fisher</a></th><td>0–0</td><td></td></tr>
        </tbody></table>
      </body></html>
    `;
    const { clubs } = extractWikipediaSection(html, "Premier_Division");

    expect(clubs.map((c) => c.name)).toEqual(["Bearsted", "Fisher"]);
  });

  it("falls back to excluding plainrowheaders tables when no sports-table anchor is present", () => {
    // Mirrors the South West Peninsula League article, whose real standings
    // table has no {{Sports table}} anchor at all — the plainrowheaders
    // results grid is the only other signal available to exclude it.
    const html = `
      <html><body>
        <h2 id="Premier_Division_East">Premier Division East</h2>
        <h3 id="League_table">League table</h3>
        <table class="wikitable"><tbody>
          <tr><th>Pos</th><th>Team</th></tr>
          <tr><td>1</td><td><a href="/wiki/Ilminster_Town_F.C.">Ilminster Town</a></td></tr>
        </tbody></table>
        <h3 id="Results_table">Results table</h3>
        <table class="wikitable plainrowheaders"><tbody>
          <tr><th scope="row"><a href="/wiki/Ilminster_Town_F.C.">Ilminster Town</a></th><td></td></tr>
        </tbody></table>
      </body></html>
    `;
    const { clubs } = extractWikipediaSection(html, "Premier_Division_East");

    expect(clubs).toHaveLength(1);
    expect(clubs[0].name).toBe("Ilminster Town");
  });
});

describe("extractWikipediaSection — CSS selector mode", () => {
  const selectorHtml = `
    <html><body>
      <ul>
        <li><a href="/wiki/FC_Halifax_Town">FC Halifax Town</a></li>
        <li><a href="/wiki/Wrexham_AFC">Wrexham AFC</a></li>
        <li>No link club</li>
      </ul>
    </body></html>
  `;

  it("detects a CSS selector and returns matching anchors", () => {
    const { clubs } = extractWikipediaSection(selectorHtml, "ul li a");

    expect(clubs).toHaveLength(2);
    expect(clubs[0].name).toBe("FC Halifax Town");
  });

  it("widens a trailing '> a' to capture entries without links", () => {
    const { clubs } = extractWikipediaSection(selectorHtml, "ul li > a");

    // All three li items are captured via the widened selector
    expect(clubs.some((c) => c.name === "No link club")).toBe(true);
  });

  it("returns empty clubs for a non-matching selector", () => {
    const { clubs } = extractWikipediaSection(selectorHtml, "ul li span");

    expect(clubs).toHaveLength(0);
  });
});

// ── extractClubWebsiteFromWikiPage ────────────────────────────────────────────

describe("extractClubWebsiteFromWikiPage", () => {
  it("returns the website URL from the infobox Website row", () => {
    const html = `
      <table class="infobox"><tbody>
        <tr><th>Founded</th><td>1919</td></tr>
        <tr><th>Website</th><td><a href="https://www.fchalifaxtown.com">www.fchalifaxtown.com</a></td></tr>
      </tbody></table>
    `;

    expect(extractClubWebsiteFromWikiPage(html)).toBe("https://www.fchalifaxtown.com");
  });

  it("falls back to the official website link in the External links section", () => {
    const html = `
      <html><body>
        <h2 id="External_links">External links</h2>
        <ul><li><a href="https://www.fchalifaxtown.com">Official website</a></li></ul>
      </body></html>
    `;

    expect(extractClubWebsiteFromWikiPage(html)).toBe("https://www.fchalifaxtown.com");
  });

  it("returns null when no website is found", () => {
    const html = `<table class="infobox"><tbody><tr><th>Founded</th><td>1919</td></tr></tbody></table>`;

    expect(extractClubWebsiteFromWikiPage(html)).toBeNull();
  });

  it("ignores infobox website links that are not absolute URLs", () => {
    const html = `
      <table class="infobox"><tbody>
        <tr><th>Website</th><td><a href="/relative/path">site</a></td></tr>
      </tbody></table>
    `;

    expect(extractClubWebsiteFromWikiPage(html)).toBeNull();
  });
});

// ── extractClubLeagueFromWikiPage ─────────────────────────────────────────────

describe("extractClubLeagueFromWikiPage", () => {
  it("returns the league name and URL from the infobox League row", () => {
    const html = `
      <table class="infobox"><tbody>
        <tr><th>League</th><td><a href="/wiki/National_League_(England)">National League</a></td></tr>
      </tbody></table>
    `;

    const result = extractClubLeagueFromWikiPage(html);

    expect(result).toEqual({
      name: "National League",
      url: "https://en.wikipedia.org/wiki/National_League_(England)",
    });
  });

  it("returns null when no League row is present", () => {
    const html = `
      <table class="infobox"><tbody>
        <tr><th>Founded</th><td>1919</td></tr>
      </tbody></table>
    `;

    expect(extractClubLeagueFromWikiPage(html)).toBeNull();
  });

  it("returns null when League row has no anchor", () => {
    const html = `
      <table class="infobox"><tbody>
        <tr><th>League</th><td>National League</td></tr>
      </tbody></table>
    `;

    expect(extractClubLeagueFromWikiPage(html)).toBeNull();
  });
});
