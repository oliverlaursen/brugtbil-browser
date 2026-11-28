// Second investigation (run by discover.yml): brand list, sort parameters, parallel requests.
import { chromium } from "playwright";
import { searchDataFromHtml } from "../site/core.mjs";

const BASE = "https://www.bilbasen.dk";
const QS = "includeengroscvr=true&includeleasing=false";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, locale: "da-DK" });
const page = await context.newPage();
await page.goto(`${BASE}/brugt/bil?${QS}`, { waitUntil: "domcontentloaded" });
for (let i = 0; i < 60; i++) { await sleep(500); if (await page.$("#__NEXT_DATA__").catch(() => null)) break; }

const raw = async (url) => {
  const res = await context.request.get(url);
  const html = await res.text();
  const m = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  return m ? JSON.parse(m[1]).props.pageProps : null;
};

// 1. Filter options: where are the brands (and their counts)?
log("=== 1. filterOptions ===");
const props = await raw(`${BASE}/brugt/bil?${QS}`);
const data = props.dehydratedState.queries[0].state.data;
const walk = (x, p, d) => {
  if (d > 6 || x == null || typeof x !== "object") return;
  if (Array.isArray(x)) {
    if (x.length && typeof x[0] === "object") log(`${p} [${x.length}] keys: ${Object.keys(x[0]).join(",")} | first: ${JSON.stringify(x[0]).slice(0, 300)}`);
    x.slice(0, 3).forEach((y, i) => walk(y, `${p}[${i}]`, d + 1));
  } else for (const [k, y] of Object.entries(x)) walk(y, `${p}.${k}`, d + 1);
};
walk(data.filterOptions, "filterOptions", 0);
const text = JSON.stringify(data.filterOptions);
for (const word of ["Citroën", "Land Rover", "Alfa Romeo", "citroen", "land-rover"]) {
  const i = text.indexOf(word);
  log(`"${word}":`, i < 0 ? "not found" : text.slice(Math.max(0, i - 300), i + 200));
}
log("sortOptions:", JSON.stringify(data.sortOptions).slice(0, 1500));

// 2. Sort parameters: does page 1 change, and does page 100 differ from the unsorted page 100?
log("\n=== 2. Sorting ===");
const ids = (pp) => pp?.dehydratedState?.queries?.[0]?.state?.data?.listings?.map((l) => `${l.externalId}:${l.price?.price}`).slice(0, 4).join(" ") ?? "none";
log("default p1:", ids(await raw(`${BASE}/brugt/bil/mercedes?${QS}`)));
for (const q of ["sortby=price&sortorder=asc", "sortby=price&sortorder=desc", "sortBy=price&sortOrder=asc",
  "sortBy=price&sortOrder=desc", "sort=price&order=asc", "sortby=price&sortdirection=asc", "sortby=price-asc"]) {
  log(`${q}: ${ids(await raw(`${BASE}/brugt/bil/mercedes?${QS}&${q}`))}`);
  await sleep(500);
}

// 3. Three requests at once: all answered with data?
log("\n=== 3. Parallel requests ===");
const t0 = Date.now();
const results = await Promise.all([2, 3, 4, 5, 6, 7].map((n) => raw(`${BASE}/brugt/bil/vw?${QS}&page=${n}`).then((p) => !!p).catch(() => false)));
log(`6 pages in parallel: ${results.filter(Boolean).length}/6 with data in ${Date.now() - t0} ms`);
const t1 = Date.now();
let ok = 0;
for (let r = 0; r < 4; r++) {
  const batch = await Promise.all([8, 9, 10].map((n) => raw(`${BASE}/brugt/bil/vw?${QS}&page=${n + r * 3}`).then((p) => !!p).catch(() => false)));
  ok += batch.filter(Boolean).length;
}
log(`12 pages, 3 at a time: ${ok}/12 with data in ${Date.now() - t1} ms`);
await browser.close();
