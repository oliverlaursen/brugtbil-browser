# Brugtbil Browser

An Android app (Kotlin + Jetpack Compose) for browsing used cars on [Bilbasen](https://www.bilbasen.dk).
Instead of showing every listing, it shows **one row per car model** with a picture, the **price range**
and the count, year range, mileage range and fuel types of the listings that match your filters.
The picture is the first car photo of the first matching listing with several photos (the dealer's logo is skipped). If no listing of a model has real photos yet (Bilbasen shows a "missing" icon or a dealer placeholder), the app looks up a photo on that model's own Bilbasen page after the search.

## Filters
- Brand (Mærke) – dropdown with common brands, or free text
- Model – dropdown with that brand's common models, or free text
- Model year (Årgang) from / to
- Kilometers driven from / to
- Price from / to
- Fuel type (Drivmiddel): petrol, diesel, electric, hybrid, plug-in hybrid (pick several)
- Gearbox (Gearkasse): automatic / manual
- Electric range (Rækkevidde fra): minimum driving range in km; cards show the range span for EVs and plug-ins

Fuel type and gearbox are worked out from the listing text (e.g. "Benzin", "TDi", "kWh",
"DSG", "Manuel") and filtered on the phone only, so changing them re-groups the results
instantly without a new download.

Tapping a model opens the matching Bilbasen search in the browser.

## How the Bilbasen integration works
Bilbasen has no public API, and its pages are behind an AWS WAF JavaScript bot check,
so a plain HTTP client gets turned away. The app instead loads the search pages in a hidden
`WebView` on the phone, like a normal browser:

1. `BilbasenUrls` builds the search URL: brand/model in the path
   (`/brugt/bil/{brand}/{model}`), and `yearfrom`, `yearto`, `mileagefrom`, `mileageto`,
   `pricefrom`, `priceto` and `page` in the query.
2. `BilbasenClient` loads up to 10 result pages and runs `ExtractorScript` on each one.
3. `ListingParser` turns each listing card into price, year and km. It reads schema.org
   JSON-LD where it exists and otherwise parses the card text. It doesn't depend on CSS
   class names.
4. `Aggregator` applies every filter on the device too (so results stay correct even if
   Bilbasen ignores a query parameter) and groups the listings by make + model, taken from
   the listing URL.

## Build
```
./gradlew testDebugUnitTest assembleDebug
```
The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. CI (`.github/workflows/android.yml`)
builds it on every push and uploads it as an artifact.

## Known limitations
- Scraping depends on Bilbasen's page structure and URL parameters. It may need adjusting
  if they change, and automated access may conflict with Bilbasen's terms of use.
- Price ranges are based on the first ~10 result pages. Fuel/gearbox filters are applied to
  those pages only, so narrow searches on those may show fewer cars than Bilbasen has.
- Listings whose fuel type or gearbox can't be read are left out when that filter is on.

## Website

The app also runs as a website on GitHub Pages: https://oliverlaursen.github.io/brugtbil-browser/
(the Android download page is at `android.html`).

A web page can't read Bilbasen directly (browsers block cross-site reads and Bilbasen
has a JavaScript bot check), so the website works from a **snapshot**:

- `scraper/scrape.mjs` passes Bilbasen's bot check once in a headless Chromium (Playwright),
  then downloads result pages as plain HTML with the browser's cookie and reads the listings
  from the structured data each page embeds (`__NEXT_DATA__`): price, earlier price, year, km,
  range, fuel, gearbox, location and photos. A search returns 30 listings per page (no page
  size can be chosen) and stops at about 100 pages (~3,000 listings), so it is split per brand
  (from Bilbasen's own brand filter). Brands of up to 6,000 cars are read twice, sorted by
  price both ways; bigger ones per model too. Pages are fetched 3 at a time. It logs how many
  of Bilbasen's total it reached (first full run: 95.7% before these changes). It carries over first-seen dates and earlier prices from the previous
  data, so the site can mark new cars and price drops. `scraper/discover.mjs`
  (`discover.yml`, run by hand) is the investigation these choices came from.
- `site/` is a static page (`index.html`, `app.mjs`) that loads that file and filters and
  groups it instantly in the browser. `site/core.mjs` holds the parsing and grouping logic,
  shared by the scraper and the page (a port of the app's ListingParser/Aggregator).
- `.github/workflows/pages.yml` builds the APK and publishes everything on every push to the
  default branch (reusing the published car data) and twice a day, when it also runs the scraper. If a scrape fails, the previously
  published data is kept.

Site features: filters (incl. region), sorting, one card per model that opens to list its
cars with direct links, favourites (stored in the browser), and "new"/"price drop" marks.

Limitations: the data is up to about 12 hours old, and listings that change position while
the ~1 hour scrape runs can be missed. Bilbasen may block GitHub's servers.

Run locally: `cd scraper && npm install && npx playwright install chromium && MAX_PAGES=3 npm run scrape`,
then serve `site/` with any static server. Tests: `cd scraper && npm test`.

Builds are signed with the committed `app/debug.keystore` (Android's standard debug
passwords) and CI builds number themselves, so a new download installs over the old one.
