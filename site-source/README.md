# Body shop site sources

Each body shop site in Website Studio is a set of pre-rendered pages (`sites/<slug>/pages`) plus its
files (`public/sites/<slug>/`). This folder holds what those are built from.

- `build/` – the builder (same one the Saginaw site was made with, now driven by a site's `site.json`).
- `<slug>/site.json` – the shop's name, phone, address, map link, socials, tag manager ID, brand list.
- `<slug>/design/` – the page and component designs (`.dc.html`) with that shop's content.

## Rebuild a site

```bash
cd site-source/build && npm install
mkdir -p /tmp/out && cp -r ../../public/sites/midland/img /tmp/out/img && cp ../../public/sites/midland/favicon.webp /tmp/out/
node build.js ../midland /tmp/out          # needs Google Chrome (set CHROME=/path/to/chrome if it isn't /usr/bin/google-chrome)
```

Then copy every `index.html` from the output into `sites/<slug>/pages/` and `img/ og/ fonts/ js/` into
`public/sites/<slug>/`. Pages already imported into the studio's database are not re-imported, so after
the first import make content changes in the studio editor instead.

## Add the next shop

1. Copy `midland/` to `<slug>/`, update `site.json`, and replace the content in `design/`.
2. Build as above, copy the output into `sites/<slug>/pages` and `public/sites/<slug>/`.
3. Make sure the shop is in `ROSTER` (lib/bodyshop.ts) and its domains are in lib/site-hosts.ts. It is imported the first time the studio runs after deploy.

## Shops without the Saginaw/Midland certifications

The builder's default descriptions and share images mention I-CAR Gold Class, a lifetime warranty and free
estimates. A shop that doesn't have those sets these in its `site.json` (see `bay-city/site.json`):

- `"credential": null` – leaves the I-CAR credential out of the page data and share images (`ogTag` is shown instead).
- `descriptions` – a search description for every page, replacing the defaults.
- `businessDescription`, `closes` (e.g. `"17:00"`), `estimateTitle` – the business summary, closing time and estimate share-image title.

## Shops outside Michigan, or with other hours or addresses

Set these in `site.json` (see `rf-collision/site.json`); the defaults are unchanged:

- `state`, `regionName` – the state and region named in the page data (default Michigan / Great Lakes Bay Region).
- `opens` – opening time (default `"07:30"`), alongside `closes`.
- `articleDate` – publish date of the 8 Things article in the page data (default 2025-07-18); the date shown on the page is in `WP-Article8Things.dc.html`.
- `aboutPath` – the About page address when the current site uses a different one (default `/about-garber-collision-center/`).

A brand name can contain a hyphen (`Mercedes-Benz`); its page file is `WP-Mercedes-Benz.dc.html` and its key in the brand template is `'mercedes-benz'`.
