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
//  - Pages are downloaded CONCURRENCY at a time (default 3).
//  - If OUT already holds the previously published data, it carries over when each listing
//    was first seen and earlier prices (for "new" and "price drop" marks on the site).
//
// Env: OUT (default site/data/listings.json), PAUSE_MS (pause between requests, default 300),
//      MAX_SLICES (limit for tests), BILBASEN_BASE (default https://www.bilbasen.dk).
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchDataFromHtml, fromNextListing, makeSlug, group, hasRealPhoto, modelKey,
  fromRows, toRow, withHistory, modelNames, DATA_VERSION } from "../site/core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BILBASEN_BASE || "https://www.bilbasen.dk";
const OUT = process.env.OUT || path.join(here, "..", "site", "data", "listings.json");
const PAUSE_MS = parseInt(process.env.PAUSE_MS || "300", 10);
const MAX_SLICES = parseInt(process.env.MAX_SLICES || "100000", 10);
const MAX_PHOTO_LOOKUPS = parseInt(process.env.MAX_PHOTO_LOOKUPS || "60", 10);
const CONCURRENCY = parseInt(process.env.CONCURRENCY || "3", 10);
const PER_PAGE = 30;
const MAX_PAGES = parseInt(process.env.MAX_PAGES || "100", 10); // Bilbasen repeats the last page after this
const QS = "includeengroscvr=true&includeleasing=false";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SORTS = { asc: "&sortby=price&sortorder=asc", desc: "&sortby=price&sortorder=desc" };
const searchUrl = (p, page = 1, sort = "") =>
  `${BASE}/brugt/bil${p ? "/" + p : ""}?${QS}${sort ? SORTS[sort] : ""}${page > 1 ? `&page=${page}` : ""}`;
const started = Date.now();
const mins = () => ((Date.now() - started) / 60000).toFixed(1);

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: "da-DK", timezoneId: "Europe/Copenhagen",
});
await context.route(/\.(png|jpe?g|webp|gif|svg|woff2?|mp4)(\?.*)?$/i, (r) => r.abort());
const page = await context.newPage();

/** Opens the search page in the browser so the bot check runs and sets its cookie. */
async function passBotCheck() {
  await page.goto(searchUrl(""), { waitUntil: "domcontentloaded", timeout: 60_000 });
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    // The bot check reloads the page while it runs, which can interrupt this check.
    if (await page.$("#__NEXT_DATA__").catch(() => null)) return;
  }
  throw new Error("Bilbasen's bot check did not let the browser through");
}

let requests = 0;
/** Downloads one results page and returns its search data, refreshing the cookie if needed. */
async function fetchSearch(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    requests++;
    try {
      const res = await context.request.get(url, { timeout: 30_000 });
      const data = res.ok() ? searchDataFromHtml(await res.text()) : null;
      if (data) { await sleep(PAUSE_MS); return data; }
      console.log(`  ${res.status()} without listings for ${url} (attempt ${attempt}), renewing cookie`);
    } catch (e) {
      console.log(`  ${e.message.split("\n")[0]} for ${url} (attempt ${attempt})`);
    }
    await sleep(2000 * attempt);
    await passBotCheck().catch((e) => console.log("  " + e.message));
  }
  return null;
}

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
async function readSlice(slice, first, sort = "") {
  const pages = Math.min(MAX_PAGES, Math.ceil((first.hits ?? 0) / PER_PAGE));
  let added = add(first);
  let last = first.listings.map((l) => l.externalId).join();
  for (let n = 2; n <= pages; n += CONCURRENCY) {
    const batch = [];
    for (let k = n; k < n + CONCURRENCY && k <= pages; k++) batch.push(k);
    const results = await Promise.all(batch.map((k) => fetchSearch(searchUrl(slice, k, sort))));
    for (const data of results) {
      if (!data || !data.listings.length) return added;
      const ids = data.listings.map((l) => l.externalId).join();
      if (ids === last) return added; // Bilbasen repeats the last page past the end
      last = ids;
      added += add(data);
    }
  }
  return added;
}

/**
 * Reads a slice completely if it can: one pass up to 3,000 cars, two price-sorted passes up
 * to 6,000. Returns false if the slice is bigger and has to be split further.
 */
async function readWhole(slice, first) {
  const limit = MAX_PAGES * PER_PAGE;
  if ((first.hits ?? 0) <= limit) { await readSlice(slice, first); return true; }
  if (first.hits > 2 * limit) return false;
  for (const sort of ["asc", "desc"]) {
    const f = await fetchSearch(searchUrl(slice, 1, sort));
    if (f) await readSlice(slice, f, sort);
  }
  return true;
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
  await passBotCheck();
  const root = await fetchSearch(searchUrl(""));
  if (!root) throw new Error("could not read Bilbasen's search page");
  total = root.hits;
  // Brands: Bilbasen's own "Mærke" filter, plus any brand linked from the page.
  const makes = [...new Set([
    ...root.makes.map(makeSlug),
    ...root.links.map(pathOf).filter((p) => /^[a-z0-9-]+$/.test(p)),
  ].filter(Boolean))];
  console.log(`Bilbasen lists ${total} cars; ${makes.length} brands (${root.makes.length} in its brand filter)`);

  let slices = 0;
  for (const make of makes) {
    if (++slices > MAX_SLICES) break;
    const before = all.size;
    const first = await fetchSearch(searchUrl(make));
    if (!first) { console.log(`${make}: no search page`); continue; }
    if (!first.hits) continue;
    let how = "";
    if (await readWhole(make, first)) how = first.hits > MAX_PAGES * PER_PAGE ? " (price-sorted both ways)" : "";
    else {
      // More than 6,000: per model, then the brand price-sorted for models without a link.
      const models = [...new Set(first.links.map(pathOf).filter((p) => p.startsWith(make + "/") && p.split("/").length === 2))];
      for (const m of models) {
        const f = await fetchSearch(searchUrl(m));
        if (f && f.hits && !(await readWhole(m, f))) console.log(`  ${m}: ${f.hits} cars, more than one search can reach`);
      }
      for (const sort of ["asc", "desc"]) {
        const f = await fetchSearch(searchUrl(make, 1, sort));
        if (f) await readSlice(make, f, sort);
      }
      how = ` (${models.length} models)`;
    }
    const got = all.size - before;
    const flag = got < first.hits * 0.97 ? "  <-- incomplete" : "";
    console.log(`${make}: ${first.hits} cars, ${got} new${how} (${all.size} total, ${mins()} min)${flag}`);
  }
  // Anything not reached through a brand (brands missing from the links).
  // (the all-cars search, newest and price-sorted, picks up the odd car filed under no brand)
  let rest = 0;
  for (const sort of ["", "asc", "desc"]) {
    const f = sort ? await fetchSearch(searchUrl("", 1, sort)) : root;
    if (f) rest += await readSlice("", f, sort);
  }
  console.log(`all-cars search: ${rest} new`);
  console.log(`read ${all.size} of ${total} listings (${(100 * all.size / (total || 1)).toFixed(1)}%) `
    + `with ${requests} requests in ${mins()} min`);

  // Photos for models where no listing has a real one.
  const listings = [...all.values()];
  const modelPhotos = {};
  const missing = group(listings).filter((g) => !g.items.some(hasRealPhoto)).slice(0, MAX_PHOTO_LOOKUPS);
  for (const g of missing) {
    const data = await fetchSearch(searchUrl(`${g.make}/${g.items[0].model}`));
    const photo = data?.listings.map(fromNextListing)
      .find((l) => l && modelKey(l.make, l.model) === g.model && hasRealPhoto(l))?.img;
    if (photo) modelPhotos[g.key] = photo;
  }
  console.log(`photos looked up for ${Object.keys(modelPhotos).length} of ${missing.length} models without one`);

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
