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
//    split into slices of fewer than 3,000: one per brand, and per model for big brands. The
//    brand and model links come from the links Bilbasen puts on its own pages.
//  - If OUT already holds the previously published data, it carries over when each listing
//    was first seen and earlier prices (for "new" and "price drop" marks on the site).
//
// Env: OUT (default site/data/listings.json), PAUSE_MS (pause between requests, default 300),
//      MAX_SLICES (limit for tests), BILBASEN_BASE (default https://www.bilbasen.dk).
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchDataFromHtml, fromNextListing, group, hasRealPhoto, modelKey,
  fromRows, toRow, withHistory, modelNames, DATA_VERSION } from "../site/core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BILBASEN_BASE || "https://www.bilbasen.dk";
const OUT = process.env.OUT || path.join(here, "..", "site", "data", "listings.json");
const PAUSE_MS = parseInt(process.env.PAUSE_MS || "300", 10);
const MAX_SLICES = parseInt(process.env.MAX_SLICES || "100000", 10);
const MAX_PHOTO_LOOKUPS = parseInt(process.env.MAX_PHOTO_LOOKUPS || "60", 10);
const PER_PAGE = 30;
const MAX_PAGES = 100; // Bilbasen repeats the last page after this
const QS = "includeengroscvr=true&includeleasing=false";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const searchUrl = (p, page = 1) => `${BASE}/brugt/bil${p ? "/" + p : ""}?${QS}${page > 1 ? `&page=${page}` : ""}`;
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

/** Reads every page of one search slice ("" = all cars, "vw", "vw/golf"). */
async function readSlice(slice, first) {
  const pages = Math.min(MAX_PAGES, Math.ceil((first.hits ?? 0) / PER_PAGE));
  let added = add(first);
  let last = first.listings.map((l) => l.externalId).join();
  for (let n = 2; n <= pages; n++) {
    const data = await fetchSearch(searchUrl(slice, n));
    if (!data || !data.listings.length) break;
    const ids = data.listings.map((l) => l.externalId).join();
    if (ids === last) break; // Bilbasen repeats the last page past the end
    last = ids;
    added += add(data);
  }
  return added;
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
  const makes = [...new Set(root.links.map(pathOf).filter((p) => /^[a-z0-9-]+$/.test(p)))];
  console.log(`Bilbasen lists ${total} cars; ${makes.length} brands linked from the search page`);

  let slices = 0;
  for (const make of makes) {
    if (++slices > MAX_SLICES) break;
    const first = await fetchSearch(searchUrl(make));
    if (!first) continue;
    if ((first.hits ?? 0) <= MAX_PAGES * PER_PAGE) {
      const added = await readSlice(make, first);
      console.log(`${make}: ${first.hits} cars, ${added} new (${all.size} total, ${mins()} min)`);
      continue;
    }
    // Too many for one search: read each model, then the brand's own pages for the rest.
    const models = [...new Set(first.links.map(pathOf).filter((p) => p.startsWith(make + "/") && p.split("/").length === 2))];
    let added = 0;
    for (const m of models) {
      const f = await fetchSearch(searchUrl(m));
      if (f) added += await readSlice(m, f);
    }
    added += await readSlice(make, first);
    console.log(`${make}: ${first.hits} cars over ${models.length} models, ${added} new (${all.size} total, ${mins()} min)`);
  }
  // Anything not reached through a brand (brands missing from the links).
  const rest = await readSlice("", root);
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
