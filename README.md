# Brugtbil Browser

A website for browsing used cars on [Bilbasen](https://www.bilbasen.dk):
https://oliverlaursen.github.io/brugtbil-browser/

Instead of every listing, it shows **one card per car model** with a photo, the **price range**,
the number of cars, and their year, mileage, fuel and electric-range spans. Opening a card lists
the matching cars, cheapest first, with links to each listing on Bilbasen.

## Features
- Filters: brand, model, year, km, price, fuel (petrol, diesel, electric, hybrid, plug-in),
  gearbox, minimum electric range, region and distance to the seller. Filters apply instantly
  and are kept in the URL, so a search can be shared.
- Distance to seller: from your postal code (positioned from the sellers in the data) or your
  browser's location (never put in the URL). Straight-line distance; cards show the nearest
  seller and each car its distance.
- Sorting: most cars, lowest/highest price, newest year, fewest km, longest range, nearest
  seller, name.
- Models are merged across generations and engine variants (Golf VII/VIII, Mercedes EQB250/
  EQB300, BMW 320d/330e), with names taken from Bilbasen's titles.
- Favourite models and cars (stored in the browser).
- "Ny" marks for cars listed in the last 3 days and "Nedsat" for reduced prices, with filters.

## How it works
A web page can't read Bilbasen directly (browsers block cross-site reads, and Bilbasen has a
JavaScript bot check), so the site works from a **snapshot**. Refreshes run by hand from the Actions tab
(the twice-daily schedule is paused; see `.github/workflows/pages.yml`).

- `scraper/scrape.mjs` passes Bilbasen's bot check once in a headless Chromium (Playwright),
  then downloads result pages as plain HTML with the browser's cookie and reads the listings
  from the structured data each page embeds (`__NEXT_DATA__`): price, earlier price, year, km,
  range, fuel, gearbox, location and photos.
  - A search returns 30 listings per page (no page size can be chosen) and stops at about
    100 pages (~3,000 listings). So the search is split per brand, using Bilbasen's own brand
    filter. Most brands have an address (`/brugt/bil/vw`, `/brugt/bil/land_rover`); a few
    spellings are tried, and an unknown address (which shows all cars) is detected. Brands
    without one, such as Citroën, are read through the brand filter (`?make=Citroën`). Brands of up to 6,000 cars are read twice, sorted by price both
    ways; bigger ones are also split per model.
  - Three browser sessions, each with its own cookie, read different brands at the same time;
    within a session pages are read one at a time (parallel requests in one session returned
    mixed-up pages).
  - It logs how many of Bilbasen's total it reached, and flags brands it could not fully read.
  - It carries over first-seen dates and earlier prices from the previously published data,
    so the site can mark new cars and price drops.
- `site/` is the static website: `index.html`, `app.mjs` (UI) and `core.mjs` (parsing,
  model grouping and filtering, shared with the scraper). It loads `data/listings.json` and
  does all filtering and grouping in the browser.
- `.github/workflows/pages.yml` runs the tests and publishes the site to GitHub Pages. A push
  reuses the published car data (live in ~2 minutes); manual runs ("Run workflow" in the
  Actions tab) also run the scraper. The twice-daily schedule is paused. If a scrape fails, the previous data is kept.
- `scraper/discover.mjs` and `discover2.mjs` (workflow `discover.yml`, run by hand) are the
  investigations behind these choices: how Bilbasen serves its data, page limits, sorting.

## Run locally
```
cd scraper
npm install
npx playwright install chromium
npm test                       # unit tests for site/core.mjs
MAX_SLICES=3 npm run scrape    # a few brands only; writes site/data/listings.json
```
Then serve `site/` with any static web server, e.g. `npx http-server site`.

## Limitations
- The data is up to about 12 hours old.
- Scraping depends on Bilbasen's page structure and may need adjusting if it changes.
  Automated access and republishing listing data may conflict with Bilbasen's terms of use,
  and Bilbasen could block GitHub's servers.
- Listings whose fuel type or gearbox can't be read are left out when that filter is on.
