// Shared logic for the web version: turns what the scraper read from a Bilbasen
// search page into listings (used by scraper/scrape.mjs in Node) and groups
// listings into one row per car model (used by the website in the browser).

// ---- Catalog ----------------------------------------------------------------------

export const BRANDS = [
  ["Alfa Romeo", "alfa-romeo", ["Giulia", "Giulietta", "Stelvio", "Tonale"]],
  ["Audi", "audi", ["A1", "A3", "A4", "A5", "A6", "Q2", "Q3", "Q4 e-tron", "Q5", "e-tron"]],
  ["BMW", "bmw", ["1-serie", "2-serie", "3-serie", "4-serie", "5-serie", "X1", "X3", "X5", "i3", "i4", "iX", "iX3"]],
  ["BYD", "byd", ["Atto 3", "Dolphin", "Seal"]],
  ["Citroën", "citron", ["C1", "C3", "C4", "C5 Aircross", "Berlingo"]],
  ["Cupra", "cupra", ["Born", "Formentor", "Leon"]],
  ["Dacia", "dacia", ["Sandero", "Duster", "Jogger", "Spring"]],
  ["Fiat", "fiat", ["500", "500e", "Panda", "Tipo"]],
  ["Ford", "ford", ["Fiesta", "Focus", "Kuga", "Puma", "Mondeo", "Mustang Mach-E", "Transit Custom"]],
  ["Honda", "honda", ["Civic", "CR-V", "Jazz", "HR-V"]],
  ["Hyundai", "hyundai", ["i10", "i20", "i30", "Kona", "Tucson", "Ioniq 5", "Ioniq 6"]],
  ["Kia", "kia", ["Picanto", "Rio", "Ceed", "Niro", "Sportage", "EV6", "EV9"]],
  ["Land Rover", "land-rover", ["Range Rover", "Range Rover Evoque", "Range Rover Sport", "Discovery", "Defender"]],
  ["Lexus", "lexus", ["NX", "RX", "UX"]],
  ["Mazda", "mazda", ["2", "3", "6", "CX-3", "CX-30", "CX-5", "MX-5"]],
  ["Mercedes-Benz", "mercedes", ["A-Klasse", "B-Klasse", "C-Klasse", "E-Klasse", "GLA", "GLC", "EQA", "EQB", "EQC"]],
  ["MG", "mg", ["MG4", "ZS", "Marvel R"]],
  ["Mini", "mini", ["Cooper", "Cooper SE", "Countryman", "Clubman"]],
  ["Mitsubishi", "mitsubishi", ["Space Star", "Outlander", "ASX", "Eclipse Cross"]],
  ["Nissan", "nissan", ["Micra", "Juke", "Qashqai", "Leaf", "X-Trail", "Ariya"]],
  ["Opel", "opel", ["Corsa", "Astra", "Mokka", "Insignia", "Grandland"]],
  ["Peugeot", "peugeot", ["108", "208", "2008", "308", "3008", "5008", "e-208"]],
  ["Polestar", "polestar", ["2", "3"]],
  ["Porsche", "porsche", ["911", "Cayenne", "Macan", "Taycan"]],
  ["Renault", "renault", ["Clio", "Captur", "Megane", "Zoe", "Kadjar"]],
  ["Seat", "seat", ["Ibiza", "Leon", "Arona", "Ateca", "Mii"]],
  ["Skoda", "skoda", ["Citigo", "Fabia", "Octavia", "Superb", "Kamiq", "Karoq", "Kodiaq", "Enyaq"]],
  ["Suzuki", "suzuki", ["Swift", "Vitara", "S-Cross", "Ignis"]],
  ["Tesla", "tesla", ["Model 3", "Model Y", "Model S", "Model X"]],
  ["Toyota", "toyota", ["Aygo", "Aygo X", "Yaris", "Yaris Cross", "Corolla", "C-HR", "RAV4", "bZ4X"]],
  ["VW", "vw", ["up!", "Polo", "Golf", "T-Roc", "Tiguan", "Passat", "Touran", "ID.3", "ID.4", "ID.5", "ID. Buzz"]],
  ["Volvo", "volvo", ["V40", "V60", "V90", "XC40", "XC60", "XC90", "EX30"]],
];

export const loose = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Roman generation numbers. "i" and "x" are left out: they are real model names
// (Tesla Model X, Citroën ë-C4 X, BMW iX).
const GENERATION = /^(ii|iii|iv|v|vi|vii|viii|ix|xi|mk\d+)$/;

/** "golf-viii", "golf-vii" and "golf" all become "golf". At least one token is kept. */
export function baseModel(slug) {
  const parts = String(slug).toLowerCase().split("-");
  while (parts.length > 1 && GENERATION.test(parts[parts.length - 1])) parts.pop();
  return parts.join("-");
}

/**
 * The model a listing is grouped under. Besides merging generations (golf-vii/golf-viii)
 * it merges engine variants that Bilbasen files as separate models:
 * Mercedes "eqb250"/"eqb300" -> "eqb", "c220d" -> "c"; BMW "330e"/"320d" -> "3-serie".
 */
export function modelKey(make, model) {
  const m = baseModel(model);
  if (make === "mercedes" || make === "mercedes-benz") {
    const x = /^([a-z]+)\d{2,3}[a-z]*\+?$/.exec(m);
    if (x) return x[1];
  }
  if (make === "bmw") {
    const x = /^(\d)\d{2}[a-z]*$/.exec(m);
    if (x) return x[1] + "-serie";
  }
  return m;
}

/** Display name for a model key when the data file has none (see scraper names). */
export function modelLabel(make, key) {
  if (make === "mercedes" || make === "mercedes-benz") {
    if (/^[a-z]$/.test(key)) return key.toUpperCase() + "-Klasse";
    if (/^[a-z]{2,4}$/.test(key)) return key.toUpperCase();
  }
  return modelName(make, key);
}

export function prettify(slug) {
  return String(slug).split("-").filter(Boolean)
    .map((p) => (p.length <= 3 && /\d/.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))
    .join(" ");
}

const brandBySlug = (slug) => BRANDS.find((b) => loose(b[1]) === loose(slug));
export const brandName = (slug) => brandBySlug(slug)?.[0] ?? prettify(slug);
export function modelName(make, model) {
  return brandBySlug(make)?.[2].find((m) => loose(m) === loose(model)) ?? prettify(model);
}

// ---- Parsing (scraper side) -------------------------------------------------------

const LISTING = /\/brugt\/bil\/([^/?#]+)\/([^/?#]+)\/(?:([^?#]*)\/)?(\d{5,})\/?(?:[?#].*)?$/;

export function parseListingUrl(url) {
  const m = LISTING.exec(url || "");
  return m ? { make: m[1].toLowerCase(), model: m[2].toLowerCase(), variantSlug: m[3] || "", id: m[4] } : null;
}

export const listingUrl = (l) =>
  `https://www.bilbasen.dk/brugt/bil/${l.make}/${l.model}/${l.variantSlug ? l.variantSlug + "/" : ""}${l.id}`;

const NUM = String.raw`\d{1,3}(?:[.\s]\d{3})+|\d+`;
const priceRe = new RegExp(String.raw`(${NUM})\s*kr(?!\.?\s*(?:\/\s*md|pr\.?\s*md|\/\s*måned|om måneden))`, "gi");
const kmRe = new RegExp(String.raw`(?<![\d,])(${NUM})\s*km\b(?!\s*\/)(?!\s*rækkevidde)(?!\s*\(WLTP)`, "gi");
const monthYearRe = /(?<![\d.])(?:0?[1-9]|1[0-2])[/-]((?:19|20)\d{2})(?!\d)/;
const yearRe = /(?<![\d.,/])((?:19[5-9]|20[0-4])\d)(?![\d.,])/g;
const rangeRes = [
  /(?<![\d,.])(\d{2,4})\s*km\s*(?:\(WLTP\)\s*)?rækkevidde/i,
  /rækkevidde\D{0,20}?(\d{2,4})\s*km/i,
  /(?<![\d,.])(\d{2,4})\s*km\s*\(WLTP/i,
];
const toInt = (s) => { const d = String(s).replace(/\D/g, ""); return d ? parseInt(d, 10) : null; };

export function parsePrice(t) {
  for (const m of t.matchAll(priceRe)) { const v = toInt(m[1]); if (v >= 1000) return v; }
  return null;
}
export function parseKm(t) { const m = [...t.matchAll(kmRe)][0]; return m ? toInt(m[1]) : null; }
export function parseYear(t) {
  const my = monthYearRe.exec(t);
  if (my) return parseInt(my[1], 10);
  const cleaned = t.replace(priceRe, " ").replace(kmRe, " ");
  for (const m of cleaned.matchAll(yearRe)) { const y = parseInt(m[1], 10); if (y >= 1950 && y <= 2035) return y; }
  return null;
}
export function parseRange(t) {
  for (const re of rangeRes) {
    const m = re.exec(t);
    if (m) { const v = parseInt(m[1], 10); return v >= 10 && v <= 1500 ? v : null; }
  }
  return null;
}

export const FUELS = { petrol: "Benzin", diesel: "Diesel", electric: "El", hybrid: "Hybrid", plugin: "Plug-in hybrid" };
export const GEARS = { auto: "Automatisk", manual: "Manuel" };

// \b in JS regexes only knows ASCII letters, which is fine for these words.
export function parseFuel(t) {
  if (/\b(plug-?in|phev|e-hybrid|recharge)\b/i.test(t)) return "plugin";
  if (/\b(hybrid|hev|mhev)\b/i.test(t)) return "hybrid";
  if (/\b(el|electric|elbil|kwh|e-tron|bev)\b/i.test(t)) return "electric";
  if (/\b(diesel|tdi|crdi|dci|hdi|bluehdi|cdi|multijet|ecoblue)\b/i.test(t)) return "diesel";
  if (/\b(benzin|tsi|tfsi|t-gdi|gdi|puretech|ecoboost|tce|vti)\b/i.test(t)) return "petrol";
  return null;
}
export function parseGear(t) {
  if (/\b(manuel|manuelt)\b/i.test(t)) return "manual";
  if (/\b(automatisk|automatgear|automat|aut|dsg|s[- ]tronic|steptronic|cvt|e-cvt|eat\d|edc|tiptronic|powershift)\b/i.test(t)) return "auto";
  if (parseFuel(t) === "electric") return "auto";
  return null;
}

const isSvg = (u) => /\.svg$/i.test(String(u).split("?")[0]);

/** One listing from a card's visible text (see scraper/extract.js). */
export function fromCard(card) {
  const u = parseListingUrl(card.href);
  if (!u) return null;
  const text = String(card.text || "").replace(/ /g, " ");
  const all = (card.title || "") + "\n" + text;
  const images = card.images || [];
  const title = String(card.title || "").split("\n").map((s) => s.trim()).find(Boolean) || "";
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  // Line 2 is the variant ("77 Pro Performance 5d") unless the card repeats the title there.
  const variant = lines[1] && lines[1] !== title && !/\d\s*kr\b/i.test(lines[1]) ? lines[1] : "";
  // The location is the last "City, Region" line.
  const loc = [...lines].reverse().map((x) => /^([^,\d][^,]{1,40}), ([^,\d][^,]{2,40})$/.exec(x)).find(Boolean);
  return {
    id: u.id, make: u.make, model: u.model, variantSlug: u.variantSlug, variant,
    city: loc ? loc[1] : null, region: loc ? loc[2] : null,
    title,
    price: parsePrice(text), year: parseYear(text), km: parseKm(text), range: parseRange(text),
    fuel: parseFuel(all), gear: parseGear(all),
    img: images.find((x) => /^http/.test(x) && !isSvg(x)) || null,
    imgCount: images.length,
  };
}

/** Listings named in the page's schema.org JSON-LD (photo list, price, name, URL). */
export function fromJsonLd(block) {
  let root;
  try { root = JSON.parse(block); } catch { return []; }
  const out = [];
  const walk = (e) => {
    if (Array.isArray(e)) return e.forEach(walk);
    if (!e || typeof e !== "object") return;
    const types = [].concat(e["@type"] || []);
    const url = e.url || e.offers?.url;
    const u = types.some((t) => ["Car", "Vehicle", "Product", "Offer"].includes(t)) && parseListingUrl(url);
    if (u) {
      const offers = Array.isArray(e.offers) ? e.offers[0] : e.offers;
      const imgs = Array.isArray(e.image) ? e.image : e.image ? [e.image] : [];
      const first = imgs.map((i) => (typeof i === "string" ? i : i?.url)).find(Boolean);
      const price = offers?.price ?? e.price;
      out.push({
        id: u.id, make: u.make, model: u.model, variantSlug: u.variantSlug, variant: "",
        city: null, region: null, title: e.name || "",
        price: price != null ? toInt(String(price).split(",")[0]) : null,
        year: null, km: null, range: null,
        fuel: e.fuelType ? parseFuel(e.fuelType) : null,
        gear: e.vehicleTransmission ? parseGear(e.vehicleTransmission) : null,
        img: first && /^http/.test(first) ? first : null, imgCount: imgs.length,
      });
    }
    for (const k of ["itemListElement", "item", "@graph", "mainEntity"]) if (e[k]) walk(e[k]);
  };
  walk(root);
  return out;
}

/** Combines a page's cards (year/km/fuel) with its JSON-LD (photos, price). */
export function parsePage(page) {
  const byId = new Map();
  for (const c of page.cards || []) { const l = fromCard(c); if (l) byId.set(l.id, l); }
  for (const block of page.jsonld || []) {
    for (const l of fromJsonLd(block)) {
      const e = byId.get(l.id);
      byId.set(l.id, !e ? l : {
        ...e,
        price: l.price ?? e.price,
        fuel: e.fuel ?? l.fuel, gear: e.gear ?? l.gear,
        img: l.img ?? e.img, imgCount: Math.max(l.imgCount, e.imgCount),
        title: e.title || l.title,
      });
    }
  }
  return [...byId.values()];
}

export const expectedListings = (page) => (page.jsonld || []).reduce((n, b) => n + fromJsonLd(b).length, 0);

// ---- Grouping (website side) ------------------------------------------------------

/** A single "photo" is usually a dealer placeholder; Bilbasen's missing-photo icon is an svg. */
export const hasRealPhoto = (l) => !!l.img && l.imgCount >= 2 && !isSvg(l.img);

/** Straight-line distance in km between two { lat, lon } points. */
export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Postal code -> position, from the sellers in the data (average of each code's sellers).
 * Bilbasen's own data, so no external lookup is needed.
 */
export function zipPositions(listings) {
  const acc = new Map();
  for (const l of listings) {
    if (l.zip == null || l.lat == null || l.lon == null) continue;
    const a = acc.get(l.zip) || { lat: 0, lon: 0, n: 0, city: l.city };
    a.lat += l.lat; a.lon += l.lon; a.n++;
    acc.set(l.zip, a);
  }
  const out = new Map();
  for (const [zip, a] of acc) out.set(Number(zip), { lat: a.lat / a.n, lon: a.lon / a.n, city: a.city });
  return out;
}

/** Position for a postal code: exact, or the nearest code in the data (Danish codes are grouped by area). */
export function positionForZip(zips, zip) {
  const z = Number(zip);
  if (!Number.isFinite(z) || !zips.size) return null;
  if (zips.has(z)) return { ...zips.get(z), zip: z, exact: true };
  let best = null;
  for (const k of zips.keys()) if (best == null || Math.abs(k - z) < Math.abs(best - z)) best = k;
  return { ...zips.get(best), zip: best, exact: false };
}

export function matches(l, f) {
  if (f.brand && loose(l.make) !== loose(f.brand)) return false;
  if (f.model && modelKey(l.make, l.model) !== f.model) return false;
  if (f.regions?.length && !f.regions.includes(l.region)) return false;
  const lo = (v, min) => min == null || (v != null && v >= min);
  const hi = (v, max) => max == null || (v != null && v <= max);
  if (!lo(l.year, f.yearFrom) || !hi(l.year, f.yearTo)) return false;
  if (!lo(l.km, f.kmFrom) || !hi(l.km, f.kmTo)) return false;
  if (!lo(l.price, f.priceFrom) || !hi(l.price, f.priceTo)) return false;
  if (!lo(l.range, f.rangeFrom)) return false;
  if (f.maxDist != null && (l.dist == null || l.dist > f.maxDist)) return false; // l.dist: set by the page
  if (f.fuels?.length && !f.fuels.includes(l.fuel)) return false;
  if (f.gear && l.gear !== f.gear) return false;
  return true;
}

const minMax = (xs) => (xs.length ? [Math.min(...xs), Math.max(...xs)] : [null, null]);

/** One row per make + model (generations merged), most listings first. */
export function group(listings, f = {}, modelPhotos = {}, names = {}) {
  const groups = new Map();
  for (const l of listings) {
    if (l.price == null || !matches(l, f)) continue;
    const key = l.make + "/" + modelKey(l.make, l.model);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }
  return [...groups.entries()].map(([key, items]) => {
    const [make, model] = key.split("/");
    const good = items.find(hasRealPhoto)?.img;
    const [minPrice, maxPrice] = minMax(items.map((l) => l.price));
    const [minYear, maxYear] = minMax(items.map((l) => l.year).filter((v) => v != null));
    const [minKm, maxKm] = minMax(items.map((l) => l.km).filter((v) => v != null));
    const [minRange, maxRange] = minMax(items.map((l) => l.range).filter((v) => v != null));
    const [minDist] = minMax(items.map((l) => l.dist).filter((v) => v != null));
    return {
      key, make, model, name: names[key] ?? brandName(make) + " " + modelLabel(make, model),
      items: items.slice().sort((a, b) => a.price - b.price),
      count: items.length, minPrice, maxPrice, minYear, maxYear, minKm, maxKm, minRange, maxRange, minDist,
      img: good ?? modelPhotos[key] ?? items.map((l) => l.img).find((u) => u && !isSvg(u)) ?? null,
      fuels: [...new Set(items.map((l) => l.fuel).filter(Boolean))].sort(),
      url: "https://www.bilbasen.dk/brugt/bil/" + make + "/" + items[0].model,
    };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "da"));
}

// ---- Data file (written by the scraper, read by the website) -----------------------

const IMG_PREFIX = "https://billeder.bilbasen.dk/bilinfo/";
const packImg = (u) => (u && u.startsWith(IMG_PREFIX) ? "@" + u.slice(IMG_PREFIX.length) : u);
const unpackImg = (u) => (u && u[0] === "@" ? IMG_PREFIX + u.slice(1) : u);

// Column order of a row in data/listings.json (version 2; lat/lon/zip added later, null in older files).
export const COLUMNS = ["id", "make", "model", "variantSlug", "variant", "price", "year", "km", "range",
  "fuel", "gear", "img", "imgCount", "city", "region", "firstSeen", "prevPrice", "priceDropped",
  "lat", "lon", "zip"];

export function toRow(l) {
  return COLUMNS.map((c) => (c === "img" ? packImg(l.img) : l[c] ?? null));
}

/** Version 3 = same rows as 2, from a scrape that covers all of Bilbasen (history is usable). */
export const DATA_VERSION = 3;

export function fromRows(data) {
  if (!(data.version >= 2)) { // version 1: [id, make, model, price, year, km, range, fuel, gear, img, imgCount]
    return data.rows.map(([id, make, model, price, year, km, range, fuel, gear, img, imgCount]) =>
      ({ id, make, model, variantSlug: "", variant: "", price, year, km, range, fuel, gear, img, imgCount,
         city: null, region: null, firstSeen: null, prevPrice: null, priceDropped: null }));
  }
  return data.rows.map((r) => {
    const l = {};
    COLUMNS.forEach((c, i) => (l[c] = r[i] ?? null));
    l.img = unpackImg(l.img);
    return l;
  });
}

/**
 * Carries history over from the previous data file: when a listing was first seen,
 * and its last higher price if the price has dropped. [today] is "YYYY-MM-DD".
 * Without a previous file nothing counts as new (it would all be "new" on day one).
 */
export function withHistory(listings, previous, today) {
  const prev = new Map((previous || []).map((l) => [l.id, l]));
  const first = !previous?.length;
  return listings.map((l) => {
    const p = prev.get(l.id);
    // Earlier price: Bilbasen's own "original price", or a higher price we saw last time.
    const sawDrop = p && p.price != null && l.price != null && l.price < p.price;
    const prevPrice = l.originalPrice ?? (sawDrop ? p.price : l.price === p?.price ? p?.prevPrice ?? null : null);
    // When it dropped: kept from last time if it is the same drop; today if new; unknown on the first run.
    const priceDropped = prevPrice == null ? null
      : p && p.prevPrice === prevPrice ? p.priceDropped ?? null
      : first ? null : today;
    const { originalPrice, ...rest } = l;
    return { ...rest, firstSeen: p ? p.firstSeen ?? null : first ? null : today, prevPrice, priceDropped };
  });
}

/**
 * Display names per model key, from the listing titles Bilbasen shows ("VW ID.4",
 * "Citroën ë-C4 X"). Merged models (Mercedes EQB250/EQB300, BMW 320d/330e) and titles
 * with a generation ("VW Golf VIII") get a name without the variant.
 */
export function modelNames(listings) {
  const titles = new Map();
  const merged = new Set(); // keys that merge different engine variants
  for (const l of listings) {
    const k = modelKey(l.make, l.model);
    if (k !== baseModel(l.model)) merged.add(l.make + "/" + k);
    if (!l.title) continue;
    const key = l.make + "/" + k;
    if (!titles.has(key)) titles.set(key, new Map());
    const t = titles.get(key);
    t.set(l.title, (t.get(l.title) || 0) + 1);
  }
  const names = {};
  for (const [key, t] of titles) {
    const [make, model] = key.split("/");
    if (merged.has(key)) { names[key] = brandName(make) + " " + modelLabel(make, model); continue; }
    const best = [...t].sort((a, b) => b[1] - a[1])[0][0];
    names[key] = best.split(" ").filter((w, i, a) => !(i === a.length - 1 && a.length > 2 && GENERATION.test(w.toLowerCase()))).join(" ");
  }
  return names;
}

export const isNew = (l, today, days = 3) =>
  !!l.firstSeen && (Date.parse(today) - Date.parse(l.firstSeen)) / 864e5 < days;
/** Reduced price: Bilbasen's own "was" price (date unknown) or a drop we saw in the last [days]. */
export const isDrop = (l, today, days = 7) =>
  l.prevPrice != null && (!l.priceDropped || (Date.parse(today) - Date.parse(l.priceDropped)) / 864e5 < days);

// ---- Bilbasen's own page data (__NEXT_DATA__) -------------------------------------------

/** The search result inside a results page's HTML: { listings, hits, links } or null. */
export function searchDataFromHtml(html) {
  const m = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  let props;
  try { props = JSON.parse(m[1]).props.pageProps; } catch { return null; }
  const data = props?.dehydratedState?.queries?.find((q) => q.queryKey?.[0] === "search")?.state?.data
    ?? props?.dehydratedState?.queries?.[0]?.state?.data;
  if (!data?.listings) return null;
  const links = (props.seoContent?.seoSiloParagraphs || []).flatMap((p) => p.links || []).map((l) => l.absoluteUrl);
  // Brand names from the "Mærke" filter (key "Make") anywhere in the filter tree.
  const makes = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== "object") return;
    if (x.key === "Make" && Array.isArray(x.optionValues)) makes.push(...x.optionValues.map((o) => o.name || o.value).filter(Boolean));
    if (x.filterOptions) walk(x.filterOptions);
  };
  walk(data.filterOptions);
  return { listings: data.listings, hits: data.hits ?? null, links, makes };
}

/** A URL slug for a brand name: "Land Rover" -> "land-rover", "Citroën" -> "citron". */
export const makeSlug = (name) =>
  String(name).toLowerCase().trim().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");

/**
 * Spellings Bilbasen may use for a brand's address, most likely first. Seen so far:
 * "land_rover", "aston_martin" (underscores), "vw". Accents are folded ("Citroën" ->
 * "citroen") and "&" is tried both written out and dropped.
 */
export function makeSlugCandidates(name) {
  const base = String(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const out = [];
  for (const amp of [" ", " og ", " and "]) {
    const words = base.replace(/&/g, amp).split(/[^a-z0-9]+/).filter(Boolean);
    out.push(words.join("_"), words.join("-"), words.join(""));
  }
  out.push(makeSlug(name));
  return [...new Set(out.filter(Boolean))];
}

const num = (s) => { const d = String(s ?? "").replace(/\D/g, ""); return d ? parseInt(d, 10) : null; };
const prop = (l, k) => l.properties?.[k]?.displayTextLong ?? l.properties?.[k]?.displayTextShort ?? null;

/** One listing from Bilbasen's structured data (see searchDataFromHtml). */
export function fromNextListing(n) {
  const u = parseListingUrl(n.uri);
  if (!u) return null;
  const pictures = (n.media || []).filter((m) => m.mediaType === "Picture" && m.url).map((m) => m.url);
  const reg = prop(n, "firstregistrationdate") || "";
  const ym = /(?:^|\D)((?:19|20)\d{2})\b/.exec(reg);
  const detailText = (n.details || []).map((d) => d.displayText).join("\n");
  const fuelText = prop(n, "fueltype") || detailText;
  const price = n.price?.price ?? null;
  const original = n.price?.originalPrice ?? null;
  return {
    id: String(n.externalId ?? u.id), make: u.make, model: u.model, variantSlug: u.variantSlug,
    variant: n.variant || "", title: [n.make, n.model].filter(Boolean).join(" "),
    price, year: ym ? parseInt(ym[1], 10) : parseYear(detailText),
    km: num(prop(n, "mileage")) ?? parseKm(detailText),
    range: num(prop(n, "electricmotorrange")) ?? parseRange(detailText),
    fuel: parseFuel(fuelText) ?? parseFuel(detailText),
    gear: parseGear(prop(n, "geartype") || "") ?? parseGear(detailText + "\n" + (n.variant || "")),
    img: pictures.find((x) => !isSvg(x)) ?? null, imgCount: pictures.length,
    city: n.location?.city ?? null, region: n.location?.region ?? null,
    // Seller position, rounded to ~100 m, for the distance filter.
    lat: typeof n.location?.lat === "number" ? Math.round(n.location.lat * 1000) / 1000 : null,
    lon: typeof n.location?.lon === "number" ? Math.round(n.location.lon * 1000) / 1000 : null,
    zip: n.location?.zipCode ?? null,
    // Bilbasen shows the earlier price of a reduced car; history fills in when it dropped.
    originalPrice: original != null && price != null && original > price ? original : null,
  };
}
