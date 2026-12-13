import { group, matches, distanceKm, zipPositions, positionForZip, brandName, modelKey, modelLabel, listingUrl, fromRows, isNew, isDrop, FUELS, GEARS } from "./core.mjs";

const PAGE = 60; // model rows rendered at a time
const nf = new Intl.NumberFormat("da-DK");
const kr = (n) => nf.format(n) + " kr.";
const km = (n) => nf.format(n) + " km";
const span = (a, b, f) => (a == null ? null : a === b ? f(a) : `${f(a)} – ${f(b)}`);
const $ = (s) => document.querySelector(s);
const form = $("#filters");

let listings = [];
let modelPhotos = {};
let names = {};
let shown = PAGE;
const today = new Date().toISOString().slice(0, 10);

// ---- Distance to seller ------------------------------------------------------------

let zips = new Map();      // postal code -> position (from the sellers in the data)
let origin = null;         // { lat, lon, label } the distances are measured from
const hint = (t) => { $("#distHint").textContent = t; };
const distText = (d) => (d < 1 ? "under 1 km" : `${nf.format(Math.round(d))} km`);

/** Sets where distances are measured from and gives every listing its distance (l.dist). */
function setOrigin(o) {
  origin = o;
  for (const l of listings) l.dist = o && l.lat != null && l.lon != null ? distanceKm(o, l) : null;
  hint(o ? `Afstand i luftlinje fra ${o.label}.` : "");
}

function originFromZip(value) {
  const zip = String(value || "").replace(/\D/g, "");
  if (zip.length !== 4) { if (origin?.fromZip) setOrigin(null); return; }
  const p = positionForZip(zips, zip);
  if (!p) return;
  setOrigin({ lat: p.lat, lon: p.lon, fromZip: true,
    label: p.exact ? `${zip} ${p.city ?? ""}`.trim() : `${zip} (nærmeste kendte postnummer: ${p.zip} ${p.city ?? ""})`.trim() });
}

$("#locate").addEventListener("click", () => {
  if (!navigator.geolocation) { hint("Din browser kan ikke give din placering."); return; }
  hint("Finder din placering…");
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      form.zip.value = "";
      setOrigin({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: "din placering" });
      if (!form.maxDist.value) form.maxDist.value = "50";
      shown = PAGE; render();
    },
    () => hint("Kunne ikke få din placering. Skriv dit postnummer i stedet."),
    { maximumAge: 600000, timeout: 15000 },
  );
});
const expanded = new Map(); // model key -> number of cars shown in its open list
const CARS = 10; // cars shown when a model is opened

// ---- Favourites (kept in this browser) -------------------------------------------

const favs = (() => {
  let s = { cars: [], models: [] };
  try { s = { ...s, ...JSON.parse(localStorage.getItem("favs") || "{}") }; } catch {}
  const cars = new Set(s.cars), models = new Set(s.models);
  const save = () => { try { localStorage.setItem("favs", JSON.stringify({ cars: [...cars], models: [...models] })); } catch {} };
  return {
    car: (id) => cars.has(id), model: (key) => models.has(key),
    toggleCar: (id) => { cars.has(id) ? cars.delete(id) : cars.add(id); save(); },
    toggleModel: (key) => { models.has(key) ? models.delete(key) : models.add(key); save(); },
  };
})();

// ---- Sorting ----------------------------------------------------------------------------

// Models missing the sorted value (e.g. range for petrol cars) go last.
const by = (get, dir) => (a, b) => {
  const x = get(a), y = get(b);
  if (x == null || y == null) return (x == null) - (y == null);
  return dir * (x - y);
};
const SORTS = {
  "count": null, // group() already returns most listings first
  "price-asc": by((g) => g.minPrice, 1),
  "price-desc": by((g) => g.maxPrice, -1),
  "year-desc": by((g) => g.maxYear, -1),
  "km-asc": by((g) => g.minKm, 1),
  "range-desc": by((g) => g.maxRange, -1),
  "dist-asc": by((g) => g.minDist, 1),
  "name": (a, b) => a.name.localeCompare(b.name, "da"),
};
const sortSelect = $("#sort");

function sortGroups(groups) {
  const cmp = SORTS[sortSelect.value];
  // Ties keep the "most listings first" order (Array.sort is stable).
  return cmp ? groups.slice().sort(cmp) : groups;
}

// ---- Filter form <-> state <-> URL ----------------------------------------------------

const NUMBERS = ["yearFrom", "yearTo", "kmFrom", "kmTo", "priceFrom", "priceTo", "rangeFrom"];
// Shown with thousands separators (100.000); years are left as typed.
const GROUPED = new Set(["kmFrom", "kmTo", "priceFrom", "priceTo", "rangeFrom"]);

function formatDigits(s) {
  const d = String(s).replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 8);
  return d ? nf.format(parseInt(d, 10)) : "";
}

/** Reformats a number field in place, keeping the cursor after the same digit. */
function regroup(input) {
  const caret = input.selectionStart ?? input.value.length;
  const digitsBefore = input.value.slice(0, caret).replace(/\D/g, "").length;
  const next = formatDigits(input.value);
  if (next === input.value) return;
  input.value = next;
  let pos = 0;
  for (let seen = 0; pos < next.length && seen < digitsBefore; pos++) if (/\d/.test(next[pos])) seen++;
  input.setSelectionRange(pos, pos);
}

function chip(container, type, name, value, label) {
  const l = document.createElement("label");
  l.className = "chip";
  l.innerHTML = `<input type="${type}" name="${name}" value="${value}"><span></span>`;
  l.querySelector("span").textContent = label;
  container.append(l);
}
Object.entries(FUELS).forEach(([v, label]) => chip($("#fuels"), "checkbox", "fuel", v, label));
const ONLY = { fav: "★ Favoritter", new: "Nye (3 dage)", drop: "Nedsat pris" };
Object.entries(ONLY).forEach(([v, label]) => chip($("#only"), "checkbox", "only", v, label));
chip($("#gears"), "radio", "gear", "", "Alle");
Object.entries(GEARS).forEach(([v, label]) => chip($("#gears"), "radio", "gear", v, label));

function readForm() {
  const f = { brand: form.brand.value, model: form.model.value,
              fuels: [...form.querySelectorAll("[name=fuel]:checked")].map((i) => i.value),
              gear: form.querySelector("[name=gear]:checked")?.value || "",
              regions: [...form.querySelectorAll("[name=region]:checked")].map((i) => i.value),
              only: [...form.querySelectorAll("[name=only]:checked")].map((i) => i.value),
              zip: form.zip.value.replace(/\D/g, ""),
              // Only filters once there is somewhere to measure from.
              maxDist: origin && form.maxDist.value ? parseInt(form.maxDist.value, 10) : null };
  for (const k of NUMBERS) {
    const v = parseInt(form[k].value.replace(/\D/g, ""), 10);
    f[k] = Number.isFinite(v) ? v : null;
  }
  return f;
}

function writeUrl(f) {
  const q = new URLSearchParams();
  if (f.brand) q.set("maerke", f.brand);
  if (f.model) q.set("model", f.model);
  for (const k of NUMBERS) if (f[k] != null) q.set(k, f[k]);
  if (f.fuels.length) q.set("fuel", f.fuels.join(","));
  if (f.gear) q.set("gear", f.gear);
  if (f.regions.length) q.set("omraade", f.regions.join("|"));
  if (f.only.length) q.set("vis", f.only.join(","));
  if (f.zip) q.set("postnr", f.zip);
  if (form.maxDist.value) q.set("afstand", form.maxDist.value);
  if (sortSelect.value !== "count") q.set("sort", sortSelect.value);
  history.replaceState(null, "", q.toString() ? "?" + q : location.pathname);
}

function readUrl() {
  const q = new URLSearchParams(location.search);
  form.brand.value = q.get("maerke") || "";
  fillModels();
  form.model.value = q.get("model") || "";
  for (const k of NUMBERS) form[k].value = GROUPED.has(k) ? formatDigits(q.get(k) || "") : q.get(k) || "";
  const fuels = (q.get("fuel") || "").split(",");
  form.querySelectorAll("[name=fuel]").forEach((i) => (i.checked = fuels.includes(i.value)));
  sortSelect.value = q.get("sort") in SORTS ? q.get("sort") : "count";
  const regions = (q.get("omraade") || "").split("|");
  form.querySelectorAll("[name=region]").forEach((i) => (i.checked = regions.includes(i.value)));
  form.zip.value = (q.get("postnr") || "").replace(/\D/g, "").slice(0, 4);
  form.maxDist.value = [...form.maxDist.options].some((o) => o.value === q.get("afstand")) ? q.get("afstand") : "";
  originFromZip(form.zip.value);
  const only = (q.get("vis") || "").split(",");
  form.querySelectorAll("[name=only]").forEach((i) => (i.checked = only.includes(i.value)));
  const gear = q.get("gear") || "";
  form.querySelectorAll("[name=gear]").forEach((i) => (i.checked = i.value === gear));
}

// ---- Brand / model dropdowns from the data ----------------------------------------

function options(select, entries) {
  const keep = select.value;
  select.replaceChildren(new Option("Alle", ""), ...entries.map(([v, label]) => new Option(label, v)));
  select.value = entries.some(([v]) => v === keep) ? keep : "";
}

/**
 * Counts shown next to each brand, model and region, for the current filters. Each list is
 * counted with every filter except its own, so it shows what choosing another option would
 * give. Models are counted within the chosen brand.
 */
function counts(f) {
  const brands = new Map(), models = new Map(), regions = new Map();
  const rest = { ...f, brand: "", model: "", regions: [] };
  const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const l of onlyFilter(f.only)) {
    if (l.price == null || !matches(l, rest)) continue;
    const region = !f.regions.length || f.regions.includes(l.region);
    const brand = !f.brand || l.make === f.brand;
    const key = modelKey(l.make, l.model);
    const model = !f.model || key === f.model;
    if (region) inc(brands, l.make);
    if (region && brand) inc(models, key);
    if (brand && model && l.region) inc(regions, l.region);
  }
  return { brands, models, regions };
}

let allBrands = [];
let allRegions = [];

function fillBrands(c) {
  options(form.brand, allBrands.map((m) => [m, `${brandName(m)} (${nf.format(c?.brands.get(m) || 0)})`]));
}

function modelLabel2(make, m) {
  // The model part of the display name ("VW ID.4" -> "ID.4").
  const full = names[`${make}/${m}`];
  const parts = full?.split(" ");
  return parts && parts.length > 1 ? parts.slice(full.startsWith("Land Rover") || full.startsWith("Alfa Romeo") ? 2 : 1).join(" ") : modelLabel(make, m);
}

function fillModels(c) {
  const make = form.brand.value;
  form.model.disabled = !make;
  const keys = [...new Set(listings.filter((l) => l.make === make).map((l) => modelKey(l.make, l.model)))];
  options(form.model, keys.map((m) => [m, modelLabel2(make, m), c ? c.models.get(m) || 0 : null])
    .sort((a, b) => a[1].localeCompare(b[1], "da"))
    .map(([m, label, n]) => [m, n == null ? label : `${label} (${nf.format(n)})`]));
}

function fillRegions() {
  const box = $("#regions");
  box.replaceChildren();
  allRegions.forEach((r) => chip(box, "checkbox", "region", r, r));
  box.closest("fieldset").hidden = allRegions.length === 0;
}

/** Updates the numbers in the brand, model and region lists without losing what is chosen. */
function updateCounts(f) {
  const c = counts(f);
  fillBrands(c);
  fillModels(c);
  form.querySelectorAll("[name=region]").forEach((i) => {
    i.nextElementSibling.textContent = `${i.value} (${nf.format(c.regions.get(i.value) || 0)})`;
  });
}

// ---- Results ------------------------------------------------------------------------

const PLACEHOLDER = "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 40 40"><path fill="#8a80a0" d="M18.9 6c-.2-.6-.8-1-1.4-1h-11c-.7 0-1.2.4-1.4 1L3 12v8c0 .6.4 1 1 1h1c.6 0 1-.4 1-1v-1h12v1c0 .6.4 1 1 1h1c.6 0 1-.4 1-1v-8l-2.1-6zM6.5 16c-.8 0-1.5-.7-1.5-1.5S5.7 13 6.5 13s1.5.7 1.5 1.5S7.3 16 6.5 16zm11 0c-.8 0-1.5-.7-1.5-1.5s.7-1.5 1.5-1.5 1.5.7 1.5 1.5-.7 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z"/></svg>`);

function photo(src, w, h) {
  const img = new Image(w, h);
  img.className = "photo";
  img.alt = "";
  img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.src = src || PLACEHOLDER;
  img.onerror = () => { img.onerror = null; img.src = PLACEHOLDER; };
  return img;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function starButton(on, label, onToggle) {
  const b = el("button", "star", on ? "★" : "☆");
  b.type = "button";
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", label);
  b.title = label;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onToggle();
    const now = b.getAttribute("aria-pressed") !== "true";
    b.setAttribute("aria-pressed", String(now));
    b.textContent = now ? "★" : "☆";
    if (readForm().only.includes("fav")) render();
  });
  return b;
}

function badges(nNew, nDrop, one) {
  const box = el("span", "badges");
  if (nNew) box.append(el("span", "badge new", one ? "Ny" : `${nNew} ${nNew === 1 ? "ny" : "nye"}`));
  if (nDrop) box.append(el("span", "badge drop", one ? "Nedsat" : `${nDrop} nedsat`));
  return nNew || nDrop ? box : null;
}

function carRow(l) {
  const li = el("li");
  const price = el("span", "p", kr(l.price));
  if (isDrop(l, today) && l.prevPrice) price.append(el("s", null, kr(l.prevPrice)));
  const info = el("span", "info", [
    l.year, l.km != null ? km(l.km) : null, l.variant || null,
    l.range ? km(l.range) + " rækkevidde" : null,
    l.city ? l.city + (l.dist != null ? ` (${distText(l.dist)})` : "") : null,
  ].filter(Boolean).join(" · "));
  const b = badges(isNew(l, today), isDrop(l, today), true);
  if (b) info.append(b);
  const a = el("a", null, "Se annonce ↗");
  a.href = listingUrl(l);
  a.target = "_blank";
  a.rel = "noopener";
  li.append(price, a, starButton(favs.car(l.id), "Gem bil som favorit", () => favs.toggleCar(l.id)), info);
  return li;
}

function card(g) {
  const art = el("article", "car");
  const head = el("div", "head");
  head.tabIndex = 0;
  head.setAttribute("role", "button");
  head.setAttribute("aria-expanded", String(expanded.has(g.key)));
  const body = el("div");
  body.append(
    el("h2", null, g.name),
    el("p", "price", span(g.minPrice, g.maxPrice, kr)),
    el("p", "details", [
      `${g.count} ${g.count === 1 ? "bil" : "biler"}`,
      span(g.minYear, g.maxYear, String),
      span(g.minKm, g.maxKm, km),
      g.fuels.map((f) => FUELS[f]).join("/") || null,
      g.minRange != null ? span(g.minRange, g.maxRange, km) + " rækkevidde" : null,
      g.minDist != null ? `nærmeste ${distText(g.minDist)} væk` : null,
    ].filter(Boolean).join(" · ")),
  );
  const b = badges(g.items.filter((l) => isNew(l, today)).length, g.items.filter((l) => isDrop(l, today)).length);
  if (b) body.append(b);
  head.append(photo(g.img, 128, 96), body,
    starButton(favs.model(g.key), "Gem model som favorit", () => favs.toggleModel(g.key)));
  const toggle = () => {
    if (expanded.has(g.key)) expanded.delete(g.key); else expanded.set(g.key, CARS);
    art.replaceWith(card(g));
  };
  head.addEventListener("click", toggle);
  head.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
  art.append(head);

  if (expanded.has(g.key)) {
    art.classList.add("open");
    const n = expanded.get(g.key);
    const list = el("ul", "cars");
    list.append(...g.items.slice(0, n).map(carRow));
    const foot = el("div", "carsfoot");
    if (g.items.length > n) {
      const more = el("button", null, `Vis alle ${g.items.length} biler`);
      more.type = "button";
      more.addEventListener("click", () => { expanded.set(g.key, Infinity); art.replaceWith(card(g)); });
      foot.append(more);
    } else foot.append(el("span"));
    const all = el("a", null, "Alle annoncer for modellen på Bilbasen ↗");
    all.href = g.url;
    all.target = "_blank";
    all.rel = "noopener";
    foot.append(all);
    art.append(list, foot);
  }
  return art;
}

/** "Vis kun" filters that need this browser's favourites or today's date. */
function onlyFilter(only) {
  if (!only.length) return listings;
  return listings.filter((l) =>
    (!only.includes("fav") || favs.car(l.id) || favs.model(`${l.make}/${modelKey(l.make, l.model)}`))
    && (!only.includes("new") || isNew(l, today))
    && (!only.includes("drop") || isDrop(l, today)));
}

function render() {
  const f = readForm();
  writeUrl(f);
  updateCounts(f);
  const groups = sortGroups(group(onlyFilter(f.only), f, modelPhotos, names));
  const matching = groups.reduce((n, g) => n + g.count, 0);
  $("#summary").textContent = `${nf.format(groups.length)} modeller · ${nf.format(matching)} af ${nf.format(listings.length)} annoncer matcher`;
  const list = $("#results");
  list.replaceChildren(...groups.slice(0, shown).map(card));
  if (!groups.length) {
    list.innerHTML = `<p class="empty"></p>`;
    list.firstChild.textContent = f.only.includes("fav")
      ? "Ingen favoritter matcher. Tryk på ☆ ved en model eller bil for at gemme den."
      : "Ingen biler matcher filtrene.";
  }
  $("#more").hidden = groups.length <= shown;
}

// ---- Wiring ---------------------------------------------------------------------------

let timer;
form.addEventListener("input", (e) => {
  if (e.target === form.brand) fillModels();
  if (e.target === form.zip) originFromZip(form.zip.value);
  if (e.target.name !== "only") expanded.clear();
  if (GROUPED.has(e.target.name)) regroup(e.target);
  shown = PAGE;
  clearTimeout(timer);
  timer = setTimeout(render, e.target.tagName === "INPUT" && e.target.type !== "checkbox" && e.target.type !== "radio" ? 200 : 0);
});
form.addEventListener("reset", () => setTimeout(() => { setOrigin(null); fillModels(); shown = PAGE; render(); }));
form.addEventListener("submit", (e) => e.preventDefault());
sortSelect.addEventListener("change", () => { shown = PAGE; render(); });
$("#more").addEventListener("click", () => { shown += PAGE; render(); });
function setCollapsed(collapsed) {
  form.classList.toggle("collapsed", collapsed);
  $("#toggle").textContent = collapsed ? "Vis filtre" : "Skjul filtre";
  $("#toggle").setAttribute("aria-expanded", String(!collapsed));
}
$("#toggle").addEventListener("click", () => setCollapsed(!form.classList.contains("collapsed")));
// On phones the filters fill the screen, so start with them folded away.
if (matchMedia("(max-width: 760px)").matches) setCollapsed(true);

try {
  const res = await fetch("data/listings.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(res.status);
  const data = await res.json();
  modelPhotos = data.modelPhotos || {};
  names = data.names || {};
  listings = fromRows(data);
  const when = new Date(data.updated).toLocaleString("da-DK", { dateStyle: "medium", timeStyle: "short" });
  $("#footer").textContent = `${nf.format(listings.length)} annoncer hentet fra bilbasen.dk ${when}. `
    + "Ikke tilknyttet Bilbasen. Tryk på en model for at se bilerne.";
  zips = zipPositions(listings);
  if (!zips.size) {
    // Data from before seller positions were collected.
    $("#distance").querySelectorAll("input, select, button").forEach((x) => (x.disabled = true));
    hint("Afstand kommer med næste dataopdatering.");
  }
  allBrands = [...new Set(listings.map((l) => l.make))].sort((a, b) => brandName(a).localeCompare(brandName(b), "da"));
  allRegions = [...new Set(listings.map((l) => l.region).filter(Boolean))].sort((a, b) => a.localeCompare(b, "da"));
  fillBrands();
  fillRegions();
  readUrl();
  render();
} catch (e) {
  $("#summary").textContent = "Kunne ikke hente bildata. Prøv igen om lidt.";
  console.error(e);
}
