// Collects every Bilbasen used-car listing into site/data/listings.json for the website.
// Runs in GitHub Actions on a schedule (.github/workflows/pages.yml).
//
// How (worked out with scraper/discover.mjs):
//  - Bilbasen's pages sit behind a JavaScript bot check, so a real browser (Playwright's
//    Chromium) opens the search page once. After that, result pages are downloaded as plain
//    HTML with the browser's cookies, without rendering them, and the listings are read from
//    the structured data the page embeds (__NEXT_DATA__): price, year, km, range, fuel,
//    gearbox, location and photos (marked Picture or DealerLogo).
//  - A search shows 30 listings per page and no page size can be chosen. A search also stops
//    at about 100 pages (~3,000 listings): deeper pages repeat the last one. So the search is
//    split into slices: one per brand (brands from Bilbasen's own "Mærke" filter and links).
//    A slice of up to 6,000 cars is read twice, sorted by price cheapest-first and dearest-
//    first, so the two 3,000-car halves meet. Bigger brands are split per model as well.
//  - SESSIONS browser sessions (default 3), each with its own cookie, read different brands at
//    the same time; within a session pages are read one at a time (Bilbasen keeps a search's
//    state per session, and parallel requests in one session returned mixed-up pages).
//  - If OUT already holds the previously published data, it carries over when each listing
//    was first seen and earlier prices (for "new" and "price drop" marks on the site).
//
// Env: OUT (default site/data/listings.json), PAUSE_MS (pause between requests, default 300),
//      MAX_SLICES (limit for tests), BILBASEN_BASE (default https://www.bilbasen.dk).
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchDataFromHtml, fromNextListing, makeSlugCandidates,
  fromRows, toRow, withHistory, modelNames, DATA_VERSION } from "../site/core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BILBASEN_BASE || "https://www.bilbasen.dk";
const OUT = process.env.OUT || path.join(here, "..", "site", "data", "listings.json");
const PAUSE_MS = parseInt(process.env.PAUSE_MS || "300", 10);
const MAX_SLICES = parseInt(process.env.MAX_SLICES || "100000", 10);
const SESSIONS = parseInt(process.env.SESSIONS || "3", 10);
const PER_PAGE = 30;
const MAX_PAGES = parseInt(process.env.MAX_PAGES || "100", 10); // Bilbasen repeats the last page after this
const QS = "includeengroscvr=true&includeleasing=false";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SORTS = { asc: "&sortby=price&sortorder=asc", desc: "&sortby=price&sortorder=desc" };
// A slice is a path ("vw", "vw/golf") or, for brands without an address of their own, a
// brand filter ("?make=Citroën").
const searchUrl = (p, page = 1, sort = "") => {
  const [path, filter] = p.startsWith("?") ? ["", "&" + p.slice(1)] : [p, ""];
  return `${BASE}/brugt/bil${path ? "/" + path : ""}?${QS}${filter}${sort ? SORTS[sort] : ""}${page > 1 ? `&page=${page}` : ""}`;
};
const started = Date.now();
const mins = () => ((Date.now() - started) / 60000).toFixed(1);

const browser = await chromium.launch();

/**
 * One browser session with its own cookies. Bilbasen keeps the state of a search per session,
 * so a session reads one page at a time; several sessions read different brands in parallel
 * (requests in parallel within one session returned mixed-up pages).
 */
class Session {
  constructor(n) { this.n = n; }
  async open() {
    this.context = await browser.newContext({
      viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: "da-DK", timezoneId: "Europe/Copenhagen",
    });
    await this.context.route(/\.(png|jpe?g|webp|gif|svg|woff2?|mp4)(\?.*)?$/i, (r) => r.abort());
    this.page = await this.context.newPage();
    await this.passBotCheck();
    return this;
  }
  /** Opens the search page so the bot check runs and sets this session's cookie. */
  async passBotCheck() {
    await this.page.goto(searchUrl(""), { waitUntil: "domcontentloaded", timeout: 60_000 });
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      // The bot check reloads the page while it runs, which can interrupt this check.
      if (await this.page.$("#__NEXT_DATA__").catch(() => null)) return;
    }
    throw new Error("Bilbasen's bot check did not let the browser through");
  }
  /** Downloads one results page and returns its search data, renewing the cookie if needed. */
  async fetch(url) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      requests++;
      try {
        const res = await this.context.request.get(url, { timeout: 30_000 });
        const data = res.ok() ? searchDataFromHtml(await res.text()) : null;
        if (data) { await sleep(PAUSE_MS); return data; }
        console.log(`  [${this.n}] ${res.status()} without listings for ${url} (attempt ${attempt}), renewing cookie`);
      } catch (e) {
        console.log(`  [${this.n}] ${e.message.split("\n")[0]} for ${url} (attempt ${attempt})`);
      }
      await sleep(2000 * attempt);
      await this.passBotCheck().catch((e) => console.log("  " + e.message));
    }
    return null;
  }
}

let requests = 0;
const all = new Map();
const add = (data) => {
  let added = 0;
  for (const n of data.listings) {
    const l = fromNextListing(n);
    if (l && !all.has(l.id)) { all.set(l.id, l); added++; }
  }
  return added;
};

/** Reads every page of one search slice ("" = all cars, "vw", "vw/golf"), optionally price-sorted. */
async function readSlice(s, slice, first, sort = "") {
  const pages = Math.min(MAX_PAGES, Math.ceil((first.hits ?? 0) / PER_PAGE));
  let added = add(first);
  let last = first.listings.map((l) => l.externalId).join();
  for (let n = 2; n <= pages; n++) {
    const data = await s.fetch(searchUrl(slice, n, sort));
    if (!data || !data.listings.length) break;
    const ids = data.listings.map((l) => l.externalId).join();
    if (ids === last) break; // Bilbasen repeats the last page past the end
    last = ids;
    added += add(data);
  }
  return added;
}

/**
 * Reads a slice completely if it can: one pass up to 3,000 cars, two price-sorted passes up
 * to 6,000. Returns the number of new listings, or null if the slice has to be split further.
 */
async function readWhole(s, slice, first) {
  const limit = MAX_PAGES * PER_PAGE;
  if ((first.hits ?? 0) <= limit) return readSlice(s, slice, first);
  if (first.hits > 2 * limit) return null;
  let added = 0;
  for (const sort of ["asc", "desc"]) {
    const f = await s.fetch(searchUrl(slice, 1, sort));
    if (f) added += await readSlice(s, slice, f, sort);
  }
  return added;
}

/**
 * The search page of a brand. An address Bilbasen doesn't know shows all cars instead, so a
 * brand showing (nearly) the total is a wrong address; a few spellings are tried.
 */
async function brandSearch(s, candidates, total) {
  for (const slug of candidates) {
    const first = await s.fetch(searchUrl(slug));
    if (first && first.hits < total * 0.95) return { slug, first };
  }
  return null;
}

async function readBrand(s, make, total) {
  // Addresses first (they also list the brand's models); Bilbasen's brand filter as a fallback.
  const found = await brandSearch(s, [...make.candidates, `?make=${encodeURIComponent(make.name)}`], total);
  if (!found) {
    console.log(`${make.name}: no page of its own on Bilbasen, tried ${make.candidates.join(", ")} (left to the all-cars search)`);
    return;
  }
  const { slug, first } = found;
  if (!first.hits) return;
  let added = await readWhole(s, slug, first);
  let how = first.hits > MAX_PAGES * PER_PAGE ? " (price-sorted both ways)" : "";
  if (added == null) {
    // More than 6,000: per model, then the brand price-sorted for models without a link.
    added = 0;
    const models = slug.startsWith("?") ? []
      : [...new Set(first.links.map(pathOf).filter((p) => p.startsWith(slug + "/") && p.split("/").length === 2))];
    for (const m of models) {
      const f = await s.fetch(searchUrl(m));
      if (!f || !f.hits) continue;
      const a = await readWhole(s, m, f);
      if (a == null) console.log(`  ${m}: ${f.hits} cars, more than one search can reach`);
      else added += a;
    }
    for (const sort of ["asc", "desc"]) {
      const f = await s.fetch(searchUrl(slug, 1, sort));
      if (f) added += await readSlice(s, slug, f, sort);
    }
    how = ` (${models.length} models)`;
  }
  const flag = added < first.hits * 0.97 ? "  <-- incomplete" : "";
  console.log(`${slug}: ${first.hits} cars, ${added} read${how} [session ${s.n}, ${all.size} total, ${mins()} min]${flag}`);
}

const pathOf = (url) => { try { return new URL(url).pathname.replace(/^\/brugt\/bil\/?/, "").replace(/\/$/, ""); } catch { return ""; } };

process.on("unhandledRejection", (e) => { console.error("unhandled:", e); });

let previous = null;
try {
  const prev = JSON.parse(fs.readFileSync(OUT, "utf8"));
  // Older files came from partial scrapes: comparing with them would mark most cars as new.
  if (prev.version >= DATA_VERSION) previous = fromRows(prev);
  console.log(`previous data: ${prev.rows.length} listings, version ${prev.version}${previous ? "" : " (not used for history)"}`);
} catch { console.log("no previous data"); }

let total = null;
try {
  const sessions = [];
  for (let i = 1; i <= SESSIONS; i++) sessions.push(await new Session(i).open());
  const root = await sessions[0].fetch(searchUrl(""));
  if (!root) throw new Error("could not read Bilbasen's search page");
  total = root.hits;
  // Brands: Bilbasen's own "Mærke" filter, plus any brand linked from the page. The biggest
  // brands go first so the sessions finish at about the same time.
  const BIG = ["vw", "mercedes", "bmw", "skoda", "audi", "ford", "peugeot", "kia", "hyundai"];
  const byFirst = new Map();
  for (const name of root.makes) { const c = makeSlugCandidates(name); byFirst.set(c[0], { name, candidates: c }); }
  for (const p of root.links.map(pathOf).filter((p) => /^[a-z0-9_-]+$/.test(p))) {
    if (![...byFirst.values()].some((m) => m.candidates.includes(p))) byFirst.set(p, { name: p, candidates: [p] });
  }
  const rank = (m) => { const i = BIG.findIndex((b) => m.candidates.includes(b)); return i < 0 ? BIG.length : i; };
  const makes = [...byFirst.values()].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_SLICES);
  console.log(`Bilbasen lists ${total} cars; ${makes.length} brands (${root.makes.length} in its brand filter); ${SESSIONS} sessions`);

  const queue = [...makes];
  await Promise.all(sessions.map(async (s) => {
    for (let make = queue.shift(); make; make = queue.shift()) await readBrand(s, make, total);
  }));
  // The all-cars search, newest first and price-sorted both ways, picks up cars under a brand
  // without a page of its own.
  const rest = await Promise.all(["", "asc", "desc"].map(async (sort, i) => {
    const s = sessions[i % sessions.length];
    const f = await s.fetch(searchUrl("", 1, sort));
    return f ? readSlice(s, "", f, sort) : 0;
  }));
  console.log(`all-cars search: ${rest.reduce((a, b) => a + b, 0)} new`);
  console.log(`read ${all.size} of ${total} listings (${(100 * all.size / (total || 1)).toFixed(1)}%) `
    + `with ${requests} requests in ${mins()} min`);

  const listings = [...all.values()];
  const modelPhotos = {};
  if (listings.length < 30) throw new Error(`only ${listings.length} listings, keeping the previous data`);
  const today = new Date().toISOString().slice(0, 10);
  const final = withHistory(listings, previous, today);
  console.log(`new since last run: ${final.filter((l) => l.firstSeen === today).length}, `
    + `price drops: ${final.filter((l) => l.prevPrice != null).length} (${final.filter((l) => l.priceDropped === today).length} new today)`);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ version: DATA_VERSION, updated: new Date().toISOString(), total, count: final.length,
    modelPhotos, names: modelNames(listings), rows: final.map(toRow) }));
  console.log(`wrote ${final.length} listings to ${OUT}`);
} finally {
  await browser.close();
}
