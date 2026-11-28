// One-off investigation (run by .github/workflows/discover.yml): how does Bilbasen's
// search page get its listings, and can one request return more than 30 of them?
//  1. Logs every XHR/fetch the search page makes, with a summary of JSON responses.
//  2. Tries page-size query parameters on the search page itself.
//  3. Replays JSON requests that returned a list of listings with a larger page size.
// Prints findings only; changes nothing.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expectedListings } from "../site/core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const EXTRACT = fs.readFileSync(path.join(here, "extract.js"), "utf8");
const BASE = "https://www.bilbasen.dk";
const SRP = `${BASE}/brugt/bil?includeengroscvr=true&includeleasing=false`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

/** Short description of a JSON value: keys, and the longest array found (where it is). */
function summarize(v) {
  let best = { path: "", len: 0 };
  const walk = (x, p, depth) => {
    if (depth > 6 || x == null) return;
    if (Array.isArray(x)) { if (x.length > best.len) best = { path: p, len: x.length }; x.slice(0, 3).forEach((y, i) => walk(y, `${p}[${i}]`, depth + 1)); }
    else if (typeof x === "object") for (const [k, y] of Object.entries(x)) walk(y, p ? `${p}.${k}` : k, depth + 1);
  };
  walk(v, "", 0);
  const keys = v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).slice(0, 15).join(",") : typeof v;
  return { keys, longestArray: best };
}

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, locale: "da-DK", timezoneId: "Europe/Copenhagen",
});
const page = await context.newPage();

// ---- 1. What does the search page request? ----------------------------------------
const seen = [];
page.on("response", async (res) => {
  const req = res.request();
  const type = req.resourceType();
  if (!["xhr", "fetch"].includes(type)) return;
  const url = res.url();
  if (/google|facebook|doubleclick|hotjar|cookie|consent|analytics|sentry|datadog|optimizely|criteo|adform|segment/i.test(url)) return;
  const ct = res.headers()["content-type"] || "";
  let summary = null, body = null;
  if (ct.includes("json")) {
    try { body = await res.json(); summary = summarize(body); } catch {}
  }
  seen.push({ method: req.method(), url, status: res.status(), ct, post: req.postData(), headers: req.headers(), summary });
});

await page.goto(SRP, { waitUntil: "domcontentloaded", timeout: 60_000 });
for (let i = 0; i < 40; i++) { // wait for the bot check and the listings
  await sleep(500);
  const raw = JSON.parse(await page.evaluate(EXTRACT).catch(() => "{}"));
  if (raw.cards?.length) break;
}
for (let i = 0; i < 8; i++) { await page.evaluate(() => window.scrollBy(0, window.innerHeight)); await sleep(700); }

log("\n=== 1. Requests made by the search page ===");
for (const s of seen) {
  log(`${s.method} ${s.status} ${s.url}`);
  log(`   content-type: ${s.ct}`);
  if (s.post) log(`   body: ${s.post.slice(0, 600)}`);
  if (s.summary) log(`   json keys: ${s.summary.keys} | longest array: ${s.summary.longestArray.path} (${s.summary.longestArray.len})`);
}

const html = await page.content();
log("\n=== Embedded data in the HTML ===");
log("__NEXT_DATA__:", html.includes("__NEXT_DATA__"), "| self.__next_f (RSC):", html.includes("self.__next_f"),
  "| JSON-LD listings:", expectedListings(JSON.parse(await page.evaluate(EXTRACT))));
const m = /"numberOfItems":(\d+)/.exec(html);
log("numberOfItems:", m?.[1]);

// ---- 2. Page-size parameters on the search page --------------------------------------
log("\n=== 2. Page-size parameters on the search page ===");
for (const p of ["pagesize", "pageSize", "PageSize", "size", "limit", "take", "rows", "perpage", "per_page", "count", "antal"]) {
  await page.goto(`${SRP}&${p}=100`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  let n = 0;
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const raw = JSON.parse(await page.evaluate(EXTRACT).catch(() => "{}"));
    n = raw.jsonld ? expectedListings(raw) : 0;
    if (n) break;
  }
  log(`${p}=100 -> ${n} listings in JSON-LD`);
  await sleep(1500);
}

// ---- 3. Replay listing requests with a bigger page size -----------------------------
log("\n=== 3. Replaying JSON requests with a larger page size ===");
const SIZE_KEYS = /^(page_?size|size|limit|take|rows|per_?page|count|pagesize|hits|max)$/i;
const candidates = seen.filter((s) => s.summary && s.summary.longestArray.len >= 10);
if (!candidates.length) log("No JSON response with a list of 10+ items was seen.");
for (const c of candidates.slice(0, 6)) {
  const tries = [];
  const u = new URL(c.url);
  for (const k of [...u.searchParams.keys()].filter((k) => SIZE_KEYS.test(k))) {
    for (const v of [100, 200, 500]) { const x = new URL(u); x.searchParams.set(k, v); tries.push({ url: x.href, body: c.post }); }
  }
  if (!tries.length) for (const k of ["pageSize", "size", "limit", "take"]) { const x = new URL(u); x.searchParams.set(k, 100); tries.push({ url: x.href, body: c.post }); }
  if (c.post) {
    try {
      const body = JSON.parse(c.post);
      const setSize = (o, v) => { let hit = false; const w = (x) => { if (x && typeof x === "object") for (const k of Object.keys(x)) { if (SIZE_KEYS.test(k) && typeof x[k] === "number") { x[k] = v; hit = true; } else w(x[k]); } }; w(o); return hit; };
      for (const v of [100, 200, 500]) { const b = structuredClone(body); if (setSize(b, v)) tries.push({ url: c.url, body: JSON.stringify(b) }); }
    } catch {}
  }
  log(`\n${c.method} ${c.url} (originally ${c.summary.longestArray.len} at ${c.summary.longestArray.path})`);
  const headers = Object.fromEntries(Object.entries(c.headers).filter(([k]) => !/^(cookie|content-length|host|:)/i.test(k)));
  for (const t of tries) {
    const r = await page.evaluate(async ({ method, url, body, headers }) => {
      const t0 = performance.now();
      try {
        const res = await fetch(url, { method, body: method === "GET" ? undefined : body, headers, credentials: "include" });
        const text = await res.text();
        return { status: res.status, bytes: text.length, ms: Math.round(performance.now() - t0), text: text.slice(0, 200000) };
      } catch (e) { return { error: String(e) }; }
    }, { method: c.method, url: t.url, body: t.body, headers });
    let len = "?";
    try { len = summarize(JSON.parse(r.text)).longestArray.len; } catch {}
    log(`  try ${t.url !== c.url ? t.url : "(same url)"}${t.body && t.body !== c.post ? " body " + t.body.slice(0, 200) : ""}`);
    log(`    -> ${r.error || `${r.status}, ${r.bytes} bytes, ${r.ms} ms, longest array ${len}`}`);
    await sleep(1500);
  }
}

await browser.close();
