// Unit tests for site/core.mjs (run: node --test scraper/)
import test from "node:test";
import assert from "node:assert/strict";
import { parsePage, group, baseModel, parseRange, parseKm, parsePrice } from "../site/core.mjs";

const card = (id, model, text, images = ["https://img/a.jpg", "https://img/b.jpg"]) =>
  ({ href: `https://www.bilbasen.dk/brugt/bil/vw/${model}/x/${id}`, title: "VW", text, images });

test("reads a real Bilbasen card", () => {
  const [l] = parsePage({ cards: [card("7048024", "id4",
    "VW ID.4\n77 1ST Max 5d\n204.900 kr.\n6/2021\n133.000 km\n490 km rækkevidde\nEl")] });
  assert.deepEqual([l.price, l.year, l.km, l.range, l.fuel, l.gear], [204900, 2021, 133000, 490, "electric", "auto"]);
});

test("monthly payments, range and fuel economy are not prices or mileage", () => {
  assert.equal(parsePrice("3.499 kr./md.\n129.900 kr."), 129900);
  assert.equal(parseKm("18,5 km/l\n450 km rækkevidde\n45.000 km"), 45000);
  assert.equal(parseRange("Rækkevidde: 420 km"), 420);
});

test("JSON-LD photo list wins and generations merge", () => {
  const ld = JSON.stringify({ "@type": "ItemList", itemListElement: [{ "@type": "Product",
    image: ["https://img/ld1.jpg", "https://img/ld2.jpg"], url: "https://www.bilbasen.dk/brugt/bil/vw/golf-viii/x/7000001",
    offers: { price: 199000 } }] });
  const ls = parsePage({ cards: [card("7000001", "golf-viii", "2021\n50.000 km\nBenzin", ["https://img/logo.jpg"]),
                                 card("7000002", "golf-vii", "189.000 kr.\n2017\n90.000 km\nDiesel")], jsonld: [ld] });
  assert.equal(ls.find((l) => l.id === "7000001").img, "https://img/ld1.jpg");
  assert.equal(baseModel("golf-viii"), "golf");
  const [g] = group(ls);
  assert.equal(g.name, "VW Golf");
  assert.deepEqual([g.count, g.minPrice, g.maxPrice], [2, 189000, 199000]);
});

test("filters and photo fallback", () => {
  const ls = [
    { id: "1", make: "vw", model: "id4", price: 200000, year: 2021, km: 50000, range: 490, fuel: "electric", gear: "auto", img: "https://img/1.jpg", imgCount: 9 },
    { id: "2", make: "vw", model: "id3", price: 150000, year: 2020, km: 80000, range: 350, fuel: "electric", gear: "auto", img: "https://x/missing.svg", imgCount: 1 },
    { id: "3", make: "vw", model: "golf", price: 90000, year: 2015, km: 150000, range: null, fuel: "petrol", gear: "manual", img: "https://img/3.jpg", imgCount: 1 },
  ];
  assert.deepEqual(group(ls, { rangeFrom: 400 }).map((g) => g.model), ["id4"]);
  assert.deepEqual(group(ls, { gear: "manual", kmTo: 200000 }).map((g) => g.model), ["golf"]);
  assert.deepEqual(group(ls, { fuels: ["electric"], priceTo: 160000 }).map((g) => g.model), ["id3"]);
  const id3 = group(ls, {}, { "vw/id3": "https://img/real.jpg" }).find((g) => g.model === "id3");
  assert.equal(id3.img, "https://img/real.jpg");
});

import { modelKey, modelNames, withHistory, toRow, fromRows, listingUrl, isNew, isDrop } from "../site/core.mjs";

test("engine variants merge, real model letters don't", () => {
  assert.equal(modelKey("mercedes", "eqb250"), "eqb");
  assert.equal(modelKey("mercedes", "c220d"), "c");
  assert.equal(modelKey("bmw", "330e"), "3-serie");
  assert.equal(modelKey("bmw", "ix3"), "ix3");
  assert.equal(modelKey("tesla", "model-x"), "model-x");
  assert.equal(modelKey("citron", "-c4-x"), "-c4-x");
  assert.equal(modelKey("vw", "golf-viii"), "golf");
});

test("names, location and variant come from the card", () => {
  const ls = parsePage({ cards: [
    { href: "https://www.bilbasen.dk/brugt/bil/mercedes/eqb250/progressive-5d/7000011", title: "Mercedes EQB250+",
      text: "Mercedes EQB250+\nProgressive Advance 5d\n299.800 kr.\n2025\n7.700 km\nEl\nKøbenhavn S, København" },
    { href: "https://www.bilbasen.dk/brugt/bil/mercedes/eqb300/p-5d/7000012", title: "Mercedes EQB300",
      text: "Mercedes EQB300\nProgressive 4Matic 5d\n314.800 kr.\n2024\n13.900 km\nEl\nRisskov, Østjylland" },
    { href: "https://www.bilbasen.dk/brugt/bil/vw/golf-viii/x-5d/7000013", title: "VW Golf VIII",
      text: "VW Golf VIII\n1,5 eTSi Life 5d\n199.000 kr.\n2021\n50.000 km\nBenzin\nNæstved, Syd- og Vestsjælland" },
  ] });
  assert.deepEqual(modelNames(ls), { "mercedes/eqb": "Mercedes-Benz EQB", "vw/golf": "VW Golf" });
  const [l] = ls;
  assert.deepEqual([l.variant, l.city, l.region], ["Progressive Advance 5d", "København S", "København"]);
  assert.equal(listingUrl(l), "https://www.bilbasen.dk/brugt/bil/mercedes/eqb250/progressive-5d/7000011");
  assert.equal(group(ls, { regions: ["Østjylland"] })[0].count, 1);
});

test("history: new listings and price drops carry over between runs", () => {
  const car = (id, price) => ({ id, make: "vw", model: "id4", price, img: "https://billeder.bilbasen.dk/bilinfo/abc.jpeg?class=S640X640" });
  const first = withHistory([car("1", 200000)], null, "2026-11-01");
  assert.equal(first[0].firstSeen, null); // nothing counts as new without a previous run
  const second = withHistory([car("1", 190000), car("2", 150000)], first, "2026-11-02");
  assert.deepEqual([second[0].prevPrice, second[0].priceDropped, second[1].firstSeen], [200000, "2026-11-02", "2026-11-02"]);
  const third = withHistory([car("1", 190000), car("2", 150000)], second, "2026-11-03");
  assert.deepEqual([third[0].prevPrice, third[0].priceDropped, third[1].firstSeen], [200000, "2026-11-02", "2026-11-02"]);
  assert.ok(isNew(third[1], "2026-11-04") && !isNew(third[1], "2026-11-06"));
  assert.ok(isDrop(third[0], "2026-11-05") && !isDrop(third[0], "2026-11-10"));
  const data = { version: 2, rows: third.map(toRow) };
  assert.ok(JSON.stringify(data.rows).includes('"@abc.jpeg'));
  assert.equal(fromRows(data)[0].img, third[0].img);
});

import { searchDataFromHtml, fromNextListing } from "../site/core.mjs";

test("reads Bilbasen's embedded page data", () => {
  const n = { externalId: 7030228, uri: "https://www.bilbasen.dk/brugt/bil/mg/hs/15-phev-comfort-5d/7030228",
    media: [{ mediaType: "Picture", url: "https://billeder.bilbasen.dk/bilinfo/a.jpeg?class=S640X640" },
            { mediaType: "DealerLogo", url: "https://billeder.bilbasen.dk/bilinfo/logo.jpeg?class=S400X400" }],
    price: { price: 239900, originalPrice: 249900 }, make: "MG", model: "HS", variant: "1,5 PHEV Comfort 5d",
    location: { city: "Valby", region: "København" },
    details: [{ displayText: "6/2026" }, { displayText: "6.500 km" }, { displayText: "100 km rækkevidde" }, { displayText: "Plug-in" }],
    properties: { firstregistrationdate: { displayTextLong: "6/2026" }, mileage: { displayTextLong: "6.500 km" },
      electricmotorrange: { displayTextLong: "Rækkevidde 100 km" }, geartype: { displayTextLong: "Automatisk gear" },
      fueltype: { displayTextLong: "Plug-in" } } };
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: {
    dehydratedState: { queries: [{ queryKey: ["search", { page: 1 }], state: { data: { listings: [n], hits: 44324 } } }] },
    seoContent: { seoSiloParagraphs: [{ links: [{ absoluteUrl: "https://www.bilbasen.dk/brugt/bil/vw" }] }] } } } })}</script>`;
  const d = searchDataFromHtml(html);
  assert.equal(d.hits, 44324);
  assert.deepEqual(d.links, ["https://www.bilbasen.dk/brugt/bil/vw"]);
  const l = fromNextListing(d.listings[0]);
  assert.deepEqual([l.id, l.make, l.model, l.price, l.year, l.km, l.range, l.fuel, l.gear, l.imgCount, l.city, l.region, l.originalPrice, l.title],
    ["7030228", "mg", "hs", 239900, 2026, 6500, 100, "plugin", "auto", 1, "Valby", "København", 249900, "MG HS"]);
  assert.equal(searchDataFromHtml("<html>bot check</html>"), null);
  // Bilbasen's own earlier price shows as a drop; its date is only known from the next run on.
  const [first] = withHistory([l], null, "2026-11-01");
  assert.deepEqual([first.prevPrice, first.priceDropped], [249900, null]);
  const [second] = withHistory([l], [first], "2026-11-02");
  assert.deepEqual([second.prevPrice, second.priceDropped], [249900, null]);
});

import { makeSlug } from "../site/core.mjs";

test("brand list from Bilbasen's filter, as URL slugs", () => {
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: {
    dehydratedState: { queries: [{ queryKey: ["search"], state: { data: { listings: [], hits: 1,
      filterOptions: [{ filterOptions: [{ key: "Category" }, { key: "Make", optionValues: [{ name: "Citroën" }, { name: "Land Rover" }] }] }] } } }] } } } })}</script>`;
  assert.deepEqual(searchDataFromHtml(html).makes.map(makeSlug), ["citron", "land-rover"]);
  assert.equal(makeSlug("Alfa Romeo"), "alfa-romeo");
});

import { makeSlugCandidates } from "../site/core.mjs";

test("brand address spellings", () => {
  assert.equal(makeSlugCandidates("Land Rover")[0], "land_rover");
  assert.ok(makeSlugCandidates("Citroën").includes("citroen"));
  assert.ok(makeSlugCandidates("Lynk & Co").includes("lynk_co"));
  assert.deepEqual(makeSlugCandidates("VW"), ["vw"]);
});

import { distanceKm, zipPositions, positionForZip, matches } from "../site/core.mjs";

test("distance to seller", () => {
  const cph = { lat: 55.676, lon: 12.568 }, aarhus = { lat: 56.157, lon: 10.211 };
  assert.ok(Math.abs(distanceKm(cph, aarhus) - 157) < 3); // ~157 km in a straight line
  const zips = zipPositions([
    { zip: 8000, lat: 56.15, lon: 10.2, city: "Aarhus C" }, { zip: 8000, lat: 56.16, lon: 10.22, city: "Aarhus C" },
    { zip: 5000, lat: 55.4, lon: 10.39, city: "Odense C" }, { zip: null, lat: 55, lon: 12 },
  ]);
  assert.equal(zips.size, 2);
  assert.ok(Math.abs(zips.get(8000).lat - 56.155) < 1e-9);
  assert.deepEqual([positionForZip(zips, "8000").exact, positionForZip(zips, "8210").zip], [true, 8000]);
  const l = { make: "vw", model: "golf", price: 1, dist: 30 };
  assert.ok(matches(l, { maxDist: 50 }) && !matches(l, { maxDist: 25 }) && !matches({ ...l, dist: null }, { maxDist: 50 }));
  const n = fromNextListing({ externalId: 1, uri: "https://www.bilbasen.dk/brugt/bil/vw/golf/x/7000001",
    location: { lat: 55.393906, lon: 10.356779, zipCode: 5200, city: "Odense V" } });
  assert.deepEqual([n.lat, n.lon, n.zip], [55.394, 10.357, 5200]);
});
