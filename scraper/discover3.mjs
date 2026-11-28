// Third investigation (run by discover.yml): how to reach brands without a plain address
// (Citroën, Lynk & Co), and whether price filters in the URL narrow a search.
import { chromium } from "playwright";
import { searchDataFromHtml } from "../site/core.mjs";

const BASE = "https://www.bilbasen.dk";
const QS = "includeengroscvr=true&includeleasing=false";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, locale: "da-DK" });
const page = await context.newPage();
await page.goto(`${BASE}/brugt/bil?${QS}`, { waitUntil: "domcontentloaded" });
for (let i = 0; i < 60; i++) { await sleep(500); if (await page.$("#__NEXT_DATA__").catch(() => null)) break; }

async function probe(label, url) {
  try {
    const res = await context.request.get(url);
    const d = searchDataFromHtml(await res.text());
    const makes = d ? [...new Set(d.listings.map((l) => l.make))].slice(0, 4).join("/") : "";
    console.log(`${label}: ${res.status()} ${d ? `hits ${d.hits}, makes ${makes}` : "no data"}  ${url}`);
  } catch (e) { console.log(`${label}: ${e.message.split("\n")[0]}`); }
  await sleep(700);
}

console.log("=== Citroën ===");
for (const p of ["citro%C3%ABn", "citroën", "Citro%C3%ABn", "citroen", "citron"]) await probe(`path ${p}`, `${BASE}/brugt/bil/${p}?${QS}`);
for (const q of ["make=Citro%C3%ABn", "makes=Citro%C3%ABn", "Make=Citro%C3%ABn", "brand=Citro%C3%ABn", "make=citroen", "fabrikat=Citro%C3%ABn"])
  await probe(`query ${q}`, `${BASE}/brugt/bil?${QS}&${q}`);
for (const m of ["c3", "c4", "berlingo"]) await probe(`model citron/${m}`, `${BASE}/brugt/bil/citron/${m}?${QS}`);

console.log("\n=== Lynk & Co ===");
for (const p of ["lynk%20%26%20co", "lynk-%26-co", "lynk_%26_co", "lynk%26co"]) await probe(`path ${p}`, `${BASE}/brugt/bil/${p}?${QS}`);

console.log("\n=== Price filters on the all-cars search ===");
for (const q of ["pricefrom=100000&priceto=110000", "pricemin=100000&pricemax=110000", "PriceFrom=100000&PriceTo=110000",
  "price=100000-110000", "minprice=100000&maxprice=110000"]) await probe(q, `${BASE}/brugt/bil?${QS}&${q}`);

// How does the site link a Citroën search? Look for any href containing "citro".
const html = await (await context.request.get(`${BASE}/brugt/bil?${QS}`)).text();
console.log("\nlinks with 'citro':", [...new Set([...html.matchAll(/href="([^"]*citro[^"]*)"/gi)].map((m) => m[1]))].slice(0, 10));
console.log("links with 'lynk':", [...new Set([...html.matchAll(/href="([^"]*lynk[^"]*)"/gi)].map((m) => m[1]))].slice(0, 10));
await browser.close();
