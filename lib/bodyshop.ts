// Body shop websites: storage, import and rendering.
//
// Each body shop site is a set of pre-rendered pages (the approved design, byte for byte) plus
// an overlay of edits. Edits never touch the stored page HTML; they're applied on the way out,
// on the server for the HTML that's sent, and again in the browser after the site's own script
// re-draws a section, so an edit can't be undone by the page's interactive parts.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { revalidateTag } from 'next/cache';
import { sql } from './db';
import { detectInfo, cleanInfo, infoReplacements, infoChanged, type SiteInfo } from './bodyshop-info';

type EditBase = { id: string; scope: 'page' | 'site'; at?: string; by?: string };
/**
 * One change layered over the approved page.
 *   text / img / link / alt match an element by what it shows (tag + text, src, href).
 *   `nth` narrows it to one occurrence on the page (0-based, in page order) when the same
 *   text, image or link appears more than once; without it, every match changes.
 *   replace is a raw find & replace over the whole page, head and search markup included.
 */
export type Edit = EditBase & (
  | { kind: 'text'; tag: string; from: string; to: string; nth?: number }
  | { kind: 'img'; from: string; to: string; nth?: number }
  | { kind: 'link'; from: string; to: string; nth?: number; newTab?: boolean; text?: string }
  | { kind: 'alt'; from: string; to: string; nth?: number }
  | { kind: 'replace'; from: string; to: string }
  // Hide an element (a section, a list item, a card). `from` is its text, `label` is for people.
  | { kind: 'hide'; tag: string; from: string; nth?: number; label?: string }
  // Add a copy of a list item or card right after it, with `leaf` (a text inside it) changed to `to`.
  | { kind: 'dup'; tag: string; from: string; nth?: number; leaf: string; to: string }
  // Styles for one element (`from` is its text, or its src for an image), per device.
  | { kind: 'style'; tag: string; from: string; nth?: number; css: StyleSet; label?: string }
  // Move an element to just after `after` (another element, same matching), or first in its parent.
  | { kind: 'move'; tag: string; from: string; nth?: number; after: Target | null; label?: string }
);

/** An element, the way edits find it: tag plus its text (or src for images), and which copy. */
export type Target = { tag: string; from: string; nth?: number };
/** CSS per device: `all` applies everywhere, `tablet` at 1024px and below, `phone` at 767px and below. */
export type StyleSet = Partial<Record<'all' | 'tablet' | 'phone', Record<string, string>>>;
export const STYLE_PROPS = [
  'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-transform', 'text-align', 'color',
  'background-color', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'border-radius', 'max-width', 'display',
] as const;

/** The stylesheet for style edits: one class per edit, !important so it beats the design's inline styles. */
export function styleCss(edits: Edit[]) {
  const rule = (id: string, css?: Record<string, string>) => {
    const body = Object.entries(css ?? {}).filter(([k, v]) => (STYLE_PROPS as readonly string[]).includes(k) && /^[#a-z0-9 .,%()+-]{1,60}$/i.test(v))
      .map(([k, v]) => `${k}:${v}!important`).join(';');
    // #app + the class outranks the design's own rules, including its phone/tablet !important ones.
    return body ? `#app .ws-s-${id}{${body}}` : '';
  };
  const st = edits.filter((e): e is Extract<Edit, { kind: 'style' }> => e.kind === 'style');
  const all = st.map((e) => rule(e.id, e.css.all)).join('');
  const tab = st.map((e) => rule(e.id, e.css.tablet)).join('');
  const pho = st.map((e) => rule(e.id, e.css.phone)).join('');
  return all + (tab ? `@media(max-width:1024px){${tab}}` : '') + (pho ? `@media(max-width:767px){${pho}}` : '');
}

/** Search & social settings for a page. */
export type Meta = { title?: string; description?: string; ogImage?: string; noindex?: boolean };
/** live: served to visitors · draft: new, not published yet · hidden: unpublished (redirects apply). */
export type PageStatus = 'live' | 'draft' | 'hidden';
export type BsRedirect = { id: number; site_id: number; from_path: string; to_path: string; note: string | null; created_by: string | null; created_at: string };

export type BsSite = {
  id: number; slug: string; name: string; city: string | null; domains: string[];
  edits: Edit[]; live_edits: Edit[]; published_at: string | null; created_at: string;
  /** Site Info: draft, what's live, and the values the approved pages were built with. */
  info: SiteInfo; live_info: SiteInfo; info_base: SiteInfo;
  /** Announcement bar: draft and live. */
  announce: Announce; live_announce: Announce;
  /** A scheduled "publish everything", and who set it. */
  publish_at: string | null; publish_by: string | null;
  /** Where the site's images, share images and video live once moved to Blob (else /sites/<slug>). */
  asset_base: string | null;
};

/** A bar across the top of every page: holiday hours, closures, a promotion. */
export type Announce = { text?: string; linkText?: string; href?: string; start?: string; end?: string; color?: 'navy' | 'red' | 'gold' | 'green' };
/** Each site's own image/video files, listed at build time (scripts/asset-manifest.mjs). */
export { default as ASSET_MANIFEST } from './generated/asset-manifest.json';
const ANNOUNCE_BG = { navy: '#002256', red: '#b3261e', gold: '#b8922f', green: '#0a6b45' } as const;
export type BsPage = {
  id: number; site_id: number; path: string; title: string; base_html: string;
  meta: Meta; live_meta: Meta; edits: Edit[]; live_edits: Edit[];
  published_at: string | null; published_by: string | null; updated_at: string;
  status: PageStatus;
};

/** The other shops on garbercollision.com, shown as "not added yet" until they're imported. */
export const ROSTER = [
  { slug: 'saginaw', name: 'Garber Collision Center of Saginaw', city: 'Saginaw, MI', domain: 'garbercollisionsaginaw.com' },
  { slug: 'midland', name: 'Garber Midland Body Shop', city: 'Midland, MI', domain: 'garbermidlandbodyshop.com' },
  { slug: 'saginaw-gratiot', name: 'Garber Saginaw Body Shop', city: 'Saginaw, MI', domain: 'garbersaginawbodyshop.com' },
  { slug: 'bay-city', name: 'Garber Bay City Body Shop', city: 'Bay City, MI', domain: 'garberbaycitybodyshop.com' },
  { slug: 'rochester', name: 'Garber Collision Center', city: 'Rochester, NY', domain: 'garbercollisioncenter.com' },
  { slug: 'rf-collision', name: 'RF Collision', city: 'Canandaigua, NY', domain: 'rfcollision.com' },
  { slug: 'ft-pierce', name: 'Garber Ft. Pierce Body Shop', city: 'Fort Pierce, FL', domain: 'garberftpiercebodyshop.com' },
  { slug: 'green-cove', name: 'Garber Collision Center', city: 'Green Cove Springs, FL', domain: 'garberautomallcollision.com' },
  { slug: 'group', name: 'Garber Collision (group site)', city: 'All locations', domain: 'garbercollision.com' },
];

const SCHEMA = `
create table if not exists bs_sites (
  id            serial primary key,
  slug          text not null unique,
  name          text not null,
  city          text,
  domains       text[] not null default '{}',
  edits         jsonb not null default '[]',
  live_edits    jsonb not null default '[]',
  published_at  timestamptz,
  created_at    timestamptz not null default now()
);
create table if not exists bs_pages (
  id            serial primary key,
  site_id       int not null references bs_sites(id) on delete cascade,
  path          text not null,
  title         text not null,
  base_html     text not null,
  meta          jsonb not null default '{}',
  live_meta     jsonb not null default '{}',
  edits         jsonb not null default '[]',
  live_edits    jsonb not null default '[]',
  published_at  timestamptz,
  published_by  text,
  updated_at    timestamptz not null default now(),
  unique (site_id, path)
);
-- Every publish keeps a snapshot, so any earlier state can be restored.
create table if not exists bs_publishes (
  id          serial primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  page_id     int references bs_pages(id) on delete cascade,
  snapshot    jsonb not null,
  note        text,
  user_name   text,
  created_at  timestamptz not null default now()
);
create index if not exists bs_publishes_idx on bs_publishes(site_id, created_at desc);
alter table bs_sites add column if not exists info      jsonb not null default '{}';
alter table bs_sites add column if not exists live_info jsonb not null default '{}';
alter table bs_sites add column if not exists info_base jsonb not null default '{}';
alter table bs_pages add column if not exists status text not null default 'live';
create table if not exists bs_redirects (
  id          serial primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  from_path   text not null,
  to_path     text not null,
  note        text,
  created_by  text,
  created_at  timestamptz not null default now(),
  unique (site_id, from_path)
);
alter table bs_sites add column if not exists announce      jsonb not null default '{}';
alter table bs_sites add column if not exists live_announce jsonb not null default '{}';
alter table bs_sites add column if not exists publish_at    timestamptz;
alter table bs_sites add column if not exists publish_by    text;
alter table users add column if not exists bs_publish boolean not null default false;
-- Media uploaded for a body shop site, and where a site's own images/video live once moved to Blob.
alter table media add column if not exists bs_site_id int references bs_sites(id) on delete set null;
alter table bs_sites add column if not exists asset_base text;
-- Which build of a shop's page files (sites/<slug>/pages) the stored base pages come from. See PAGES_REV.
alter table bs_sites add column if not exists pages_rev int not null default 1;
-- Every form submission from a body shop site, kept even if forwarding to the functions app fails.
create table if not exists bs_leads (
  id          serial primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  kind        text not null,                    -- estimate | contact
  test        boolean not null default false,   -- sent from the studio preview or a share link
  payload     jsonb not null,
  status      text not null default 'pending',  -- pending | sent | failed | spam
  response    text,
  attempts    int not null default 0,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create index if not exists bs_leads_idx on bs_leads(site_id, created_at desc);
-- Leads brought over from an old WordPress site (Gravity Forms): which entry each came from, so a
-- second import skips it, and the original export files, downloadable by signed-in staff only.
alter table bs_leads add column if not exists source_ref text;
create unique index if not exists bs_leads_source_ref on bs_leads(site_id, source_ref) where source_ref is not null;
-- A lead someone marked as spam (sales pitches through the contact form): why, who and when. Spam
-- is left out of the inbox, reports and traffic numbers, and can be put back.
alter table bs_leads add column if not exists spam_reason text;
alter table bs_leads add column if not exists spam_by text;
alter table bs_leads add column if not exists spam_at timestamptz;
create table if not exists bs_lead_exports (
  id          serial primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  filename    text not null,
  form_title  text,
  csv         text not null,
  rows        int not null default 0,
  created_by  text,
  created_at  timestamptz not null default now()
);
-- Short-lived tokens that let an old WordPress admin page hand its export to the studio.
create table if not exists bs_import_tokens (
  token       text primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  created_by  text,
  expires_at  timestamptz not null
);
-- Share links for unpublished changes: anyone with the link sees the draft, until it expires.
create table if not exists bs_previews (
  token       text primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  created_by  text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
-- "Ask to publish" from editors who can't publish.
create table if not exists bs_requests (
  id          serial primary key,
  site_id     int not null references bs_sites(id) on delete cascade,
  page_id     int references bs_pages(id) on delete cascade,
  note        text,
  user_name   text,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text
);
`;

/** Version on the sites' two script files (runtime.js, morphdom). They are cached for a year, so raise this whenever either file changes. */
const SITE_JS_VER = 'ws3';
/**
 * A shop's stored base pages are imported from sites/<slug>/pages once. After rebuilding those files,
 * raise the shop's number here: the next deploy then replaces the base pages whose file changed.
 * Edits made in the studio are kept on top of the new pages (run "Check edits" for that shop afterwards).
 */
const PAGES_REV: Record<string, number> = { saginaw: 8, midland: 12, 'saginaw-gratiot': 11, 'bay-city': 10, rochester: 10, 'rf-collision': 11, 'ft-pierce': 12, 'green-cove': 10 };

/**
 * Built pages whose address changed, old then new. Applied to every shop the next time its
 * PAGES_REV is raised (see refreshBasePages).
 */
const PAGE_MOVES: [string, string][] = [
  // WordPress had added "-2" to the glass page's address; the new sites had copied it.
  ['/collision-repair-services/auto-glass-repair-2/', '/collision-repair-services/auto-glass-repair/'],
  // Bay City keeps its old site's About address (only Bay City has a page file there).
  ['/about-garber-collision-center/', '/about-garber-bay-city-body-shop/'],
  // Midland's About page is named after the shop (only Midland has a page file there).
  ['/about-garber-collision-center/', '/about-garber-midland-body-shop/'],
  // Garber Saginaw Body Shop keeps its old site's About address (only that shop has this page file).
  ['/about-garber-collision-center/', '/about-garber-saginaw-body-shop/'],
  // Fort Pierce's About page has its own address (aboutPath in its site.json).
  ['/about-garber-collision-center/', '/about-garber-fort-pierce-body-shop/'],
];

/**
 * Old-site addresses that need a redirect on a shop's new site, old then new. Added (never
 * overwritten) the next time the shop's PAGES_REV is raised; they then show under Redirects.
 */
const SHOP_REDIRECTS: Record<string, [string, string][]> = {
  'bay-city': [
    ['/book-appointment/', '/request-estimate/'],
    // The addresses WordPress sites have that the new site doesn't (same set as "Add common WordPress addresses").
    ['/feed/', '/'],
    ['/comments/feed/', '/'],
    ['/wp-admin/*', '/'],
    ['/wp-login.php', '/'],
    ['/category/*', '/'],
    ['/author/*', '/'],
    ['/tag/*', '/'],
    ['/page/*', '/'],
    ['/wp-content/*', '/'],
    ['/xmlrpc.php', '/'],
  ],
  // garbermidlandbodyshop.com: every address in the old WordPress sitemap that isn't on the new site.
  midland: [
    ['/our-difference/', '/about-garber-midland-body-shop/'],
    ['/our-process/', '/collision-repair-process/'],
    ['/collision-repair/', '/collision-repair-process/'],
    ['/our-reviews/', '/collision-repair-reviews/'],
    ['/in-an-accident/', '/in-a-car-accident/'],
    ['/schedule-appointment/', '/request-estimate/'],
    ['/vehicle-makes-models/', '/vehicle-brands-we-service/'],
    ['/collision-repair-services/dent-repair/', '/collision-repair-services/traditional-auto-dent-repair/'],
    ['/collision-repair-services/auto-dent-repair-and-removal-services/', '/collision-repair-services/traditional-auto-dent-repair/'],
    ['/collision-repair-services/auto-paint-repair/', '/collision-repair-services/auto-painting/'],
    ['/collision-repair-services/windshield-repairs/', '/collision-repair-services/auto-glass-repair/'],
    ['/acura-collision-repair/', '/collision-repair-services/acura-collision-repair/'],
    ['/audi-collision-repair/', '/collision-repair-services/audi-collision-repair/'],
    ['/buick-collision-repair/', '/collision-repair-services/buick-collision-repair/'],
    ['/cadillac-collision-repair/', '/collision-repair-services/cadillac-collision-repair/'],
    ['/chevrolet-collision-repair/', '/collision-repair-services/chevrolet-collision-repair/'],
    ['/chrysler-collision-repair/', '/collision-repair-services/chrysler-collision-repair/'],
    ['/dodge-collision-repair/', '/collision-repair-services/dodge-collision-repair/'],
    ['/ford-collision-repair/', '/collision-repair-services/ford-collision-repair/'],
    ['/gmc-collision-repair/', '/collision-repair-services/gmc-collision-repair/'],
    ['/honda-collision-repair/', '/collision-repair-services/honda-collision-repair/'],
    ['/hyundai-collision-repair/', '/collision-repair-services/hyundai-collision-repair/'],
    ['/jeep-collision-repair/', '/collision-repair-services/jeep-collision-repair/'],
    ['/kia-collision-repair/', '/collision-repair-services/kia-collision-repair/'],
    ['/lexus-collision-repair/', '/collision-repair-services/lexus-collision-repair/'],
    ['/lincoln-collision-repair/', '/collision-repair-services/lincoln-collision-repair/'],
    ['/mazda-collision-repair/', '/collision-repair-services/mazda-collision-repair/'],
    ['/nissan-collision-repair/', '/collision-repair-services/nissan-collision-repair/'],
    ['/ram-collision-repair/', '/collision-repair-services/ram-collision-repair/'],
    ['/toyota-collision-repair/', '/collision-repair-services/toyota-collision-repair/'],
    ['/hummer-collision-repair/', '/vehicle-brands-we-service/'],
    ['/infiniti-collision-repair/', '/vehicle-brands-we-service/'],
    ['/mercury-collision-repair/', '/vehicle-brands-we-service/'],
    ['/oldsmobile-collision-repair/', '/vehicle-brands-we-service/'],
    ['/saturn-collision-repair/', '/vehicle-brands-we-service/'],
    ['/auto-collision-gallery/', '/'],
    ['/2006-chevrolet-tahoe/', '/'],
    ['/2008-chevrolet-malibu/', '/'],
    ['/2008-honda-cr-v/', '/'],
    ['/2001-chevrolet-cavalier/', '/'],
    // WordPress's own addresses (the same set as the Redirects card's button).
    ['/feed/', '/'],
    ['/comments/feed/', '/'],
    ['/wp-admin/*', '/'],
    ['/wp-login.php', '/'],
    ['/category/*', '/'],
    ['/author/*', '/'],
    ['/tag/*', '/'],
    ['/page/*', '/'],
    ['/wp-content/*', '/'],
    ['/xmlrpc.php', '/'],
  ],
  'saginaw-gratiot': [
    ['/book-appointment/', '/request-estimate/'],
    // The addresses WordPress sites have that the new site doesn't (same set as "Add common WordPress addresses").
    ['/feed/', '/'],
    ['/comments/feed/', '/'],
    ['/wp-admin/*', '/'],
    ['/wp-login.php', '/'],
    ['/category/*', '/'],
    ['/author/*', '/'],
    ['/tag/*', '/'],
    ['/page/*', '/'],
    ['/wp-content/*', '/'],
    ['/xmlrpc.php', '/'],
  ],
  // Fort Pierce: every old WordPress address that changed or has no page on the new site.
  'ft-pierce': [
    ['/our-difference/', '/about-garber-fort-pierce-body-shop/'],
    ['/our-process/', '/collision-repair-process/'],
    ['/our-reviews/', '/collision-repair-reviews/'],
    ['/in-an-accident/', '/in-a-car-accident/'],
    ['/schedule-appointment/', '/request-estimate/'],
    ['/vehicle-makes-models/', '/vehicle-brands-we-service/'],
    ['/collision-repair/', '/collision-repair-services/'],
    ['/collision-repair-services/aluminum-repair/', '/collision-repair-services/aluminum-repair-services/'],
    ['/collision-repair-services/windshield-repairs/', '/collision-repair-services/auto-glass-repair/'],
    ['/collision-repair-services/auto-paint-repair/', '/collision-repair-services/auto-painting/'],
    ['/collision-repair-services/dent-repair/', '/collision-repair-services/traditional-auto-dent-repair/'],
    ['/collision-repair-services/auto-dent-repair-and-removal-services/', '/collision-repair-services/traditional-auto-dent-repair/'],
    ['/collision-repair-services/qwik-liner/', '/collision-repair-services/'],
    ['/auto-collision-gallery/', '/collision-repair-services/'],
    ['/2001-chevrolet-cavalier/', '/collision-repair-services/'],
    ['/2008-honda-cr-v/', '/collision-repair-services/'],
    ['/2006-chevrolet-tahoe/', '/collision-repair-services/'],
    ['/2008-chevrolet-malibu/', '/collision-repair-services/'],
    ['/acura-collision-repair/', '/collision-repair-services/acura-collision-repair/'],
    ['/audi-collision-repair/', '/collision-repair-services/audi-collision-repair/'],
    ['/buick-collision-repair/', '/collision-repair-services/buick-collision-repair/'],
    ['/cadillac-collision-repair/', '/collision-repair-services/cadillac-collision-repair/'],
    ['/chevrolet-collision-repair/', '/collision-repair-services/chevrolet-collision-repair/'],
    ['/chrysler-collision-repair/', '/collision-repair-services/chrysler-collision-repair/'],
    ['/dodge-collision-repair/', '/collision-repair-services/dodge-collision-repair/'],
    ['/ford-collision-repair/', '/collision-repair-services/ford-collision-repair/'],
    ['/gmc-collision-repair/', '/collision-repair-services/gmc-collision-repair/'],
    ['/honda-collision-repair/', '/collision-repair-services/honda-collision-repair/'],
    ['/hyundai-collision-repair/', '/collision-repair-services/hyundai-collision-repair/'],
    ['/jeep-collision-repair/', '/collision-repair-services/jeep-collision-repair/'],
    ['/kia-collision-repair/', '/collision-repair-services/kia-collision-repair/'],
    ['/lexus-collision-repair/', '/collision-repair-services/lexus-collision-repair/'],
    ['/lincoln-collision-repair/', '/collision-repair-services/lincoln-collision-repair/'],
    ['/mazda-collision-repair/', '/collision-repair-services/mazda-collision-repair/'],
    ['/nissan-collision-repair/', '/collision-repair-services/nissan-collision-repair/'],
    ['/ram-collision-repair/', '/collision-repair-services/ram-collision-repair/'],
    ['/subaru-collision-repair/', '/collision-repair-services/subaru-collision-repair/'],
    ['/toyota-collision-repair/', '/collision-repair-services/toyota-collision-repair/'],
    ['/volkswagen-collision-repair/', '/collision-repair-services/volkswagen-collision-repair/'],
    ['/volvo-collision-repair/', '/collision-repair-services/volvo-collision-repair/'],
    ['/hummer-collision-repair/', '/vehicle-brands-we-service/'],
    ['/infiniti-collision-repair/', '/vehicle-brands-we-service/'],
    ['/mercury-collision-repair/', '/vehicle-brands-we-service/'],
    ['/oldsmobile-collision-repair/', '/vehicle-brands-we-service/'],
    ['/pontiac-collision-repair/', '/vehicle-brands-we-service/'],
    ['/saturn-collision-repair/', '/vehicle-brands-we-service/'],
    // The addresses WordPress sites have that the new site doesn't (same set as "Add common WordPress addresses").
    ['/feed/', '/'],
    ['/comments/feed/', '/'],
    ['/wp-admin/*', '/'],
    ['/wp-login.php', '/'],
    ['/category/*', '/'],
    ['/author/*', '/'],
    ['/tag/*', '/'],
    ['/page/*', '/'],
    ['/wp-content/*', '/'],
    ['/xmlrpc.php', '/'],
  ],
  'rf-collision': [
    // The addresses WordPress sites have that the new site doesn't (same set as "Add common WordPress addresses").
    ['/feed/', '/'],
    ['/comments/feed/', '/'],
    ['/wp-admin/*', '/'],
    ['/wp-login.php', '/'],
    ['/category/*', '/'],
    ['/author/*', '/'],
    ['/tag/*', '/'],
    ['/page/*', '/'],
    ['/wp-content/*', '/'],
    ['/xmlrpc.php', '/'],
  ],
};

let ready: Promise<void> | null = null;
/**
 * Creates the body shop tables and, the first time anything asks for them, imports every shop
 * whose pages are in sites/<slug>/pages and that isn't in the database yet, and refreshes the
 * base pages of a shop whose PAGES_REV was raised.
 */
export function ensureBodyShop() {
  return (ready ??= (async () => {
    await sql.unsafe(SCHEMA);
    const rows = await sql<{ slug: string; pages_rev: number }[]>`select slug, pages_rev from bs_sites`;
    const have = new Map(rows.map((r) => [r.slug, r.pages_rev]));
    for (const r of ROSTER) {
      if (!existsSync(path.join(sitesDir(), r.slug, 'pages'))) continue;
      const rev = PAGES_REV[r.slug] ?? 1;
      if (!have.has(r.slug)) {
        await importSite(r.slug);
        if (rev > 1) await sql`update bs_sites set pages_rev = ${rev} where slug = ${r.slug}`;
      } else if (rev > have.get(r.slug)!) {
        await refreshBasePages(r.slug, rev);
      }
    }
  })().catch((e) => { ready = null; throw e; }));
}

function sitesDir() { return path.join(process.cwd(), 'sites'); }

/** Every page file under a shop's pages folder, as the page address and its HTML. */
function pageFiles(dir: string) {
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => {
    const p = path.join(d, f);
    if (statSync(p).isDirectory()) walk(p); else if (f === 'index.html') files.push(p);
  });
  walk(dir);
  return files.map((f) => {
    const rel = path.relative(dir, path.dirname(f)).split(path.sep).join('/');
    return { path: rel ? `/${rel}/` : '/', html: readFileSync(f, 'utf8') };
  });
}

/** Replaces the stored base pages that differ from the shop's page files. Pages made in the studio are untouched. */
async function refreshBasePages(slug: string, rev: number) {
  const files = pageFiles(path.join(sitesDir(), slug, 'pages'));
  await sql.begin(async (tx) => {
    const [site] = await tx<{ id: number }[]>`select id from bs_sites where slug = ${slug} for update`;
    if (!site) return;
    // A page whose address changed keeps its edits and history: it moves to the new address, and
    // the old address redirects there. Only when the new address is among the shop's page files.
    for (const [from, to] of PAGE_MOVES) {
      if (!files.some((f) => f.path === to)) continue;
      await tx`
        update bs_pages set path = ${to}, updated_at = now()
        where site_id = ${site.id} and path = ${from}
          and not exists (select 1 from bs_pages where site_id = ${site.id} and path = ${to})`;
      await tx`
        update bs_pages
        set edits = replace(edits::text, ${from}, ${to})::jsonb, live_edits = replace(live_edits::text, ${from}, ${to})::jsonb
        where site_id = ${site.id} and (edits::text like ${'%' + from + '%'} or live_edits::text like ${'%' + from + '%'})`;
      await tx`delete from bs_redirects where site_id = ${site.id} and from_path in (${to}, ${to.replace(/\/$/, '')})`;
      await tx`update bs_redirects set to_path = ${to} where site_id = ${site.id} and to_path in (${from}, ${from.replace(/\/$/, '')})`;
      await tx`
        insert into bs_redirects (site_id, from_path, to_path, note, created_by)
        values (${site.id}, ${from}, ${to}, 'Page address changed', 'Website Studio')
        on conflict (site_id, from_path) do update set to_path = excluded.to_path`;
    }
    for (const { path: p, html } of files) {
      await tx`
        update bs_pages set base_html = ${html}, updated_at = now()
        where site_id = ${site.id} and path = ${p} and md5(base_html) <> md5(${html}::text)`;
    }
    for (const [from, to] of SHOP_REDIRECTS[slug] ?? []) {
      await tx`
        insert into bs_redirects (site_id, from_path, to_path, note, created_by)
        values (${site.id}, ${from}, ${to}, 'Old site address', 'Website Studio')
        on conflict (site_id, from_path) do nothing`;
    }
    await tx`update bs_sites set pages_rev = ${rev} where id = ${site.id}`;
  });
}

/** Loads a site's pre-rendered pages from sites/<slug>/pages into the database. */
export async function importSite(slug: string) {
  const r = ROSTER.find((x) => x.slug === slug);
  const dir = path.join(sitesDir(), slug, 'pages');
  if (!r || !existsSync(dir)) throw new Error(`No files to import for ${slug}`);
  const files = pageFiles(dir);
  await sql.begin(async (tx) => {
    const [site] = await tx<{ id: number }[]>`
      insert into bs_sites (slug, name, city, domains, published_at)
      values (${slug}, ${r.name}, ${r.city}, ${[r.domain, 'www.' + r.domain]}, now())
      on conflict (slug) do update set name = excluded.name returning id`;
    for (const { path: p, html } of files) {
      const title = (html.match(/<title>([^<]*)<\/title>/)?.[1] ?? p).split(' | ')[0].trim();
      await tx`
        insert into bs_pages (site_id, path, title, base_html, published_at, published_by)
        values (${site.id}, ${p}, ${cheerio.load(title).text()}, ${html}, now(), 'Import')
        on conflict (site_id, path) do nothing`;
    }
  });
}

// ---------------------------------------------------------------------------------- rendering

export const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The browser half of the overlay. Kept as a string so the server sends the exact same rules
 * it applied itself (applyServer below). Each element an edit changes is marked with the
 * edit's id in data-ws, so a page the server already edited isn't edited twice, and `nth`
 * counts the same elements in the same order on both sides. When the site's own script
 * re-draws a section, the marks go with the old elements and the edits apply again.
 * __WSL is the link prefix used on the studio's /s/<slug>/ address.
 */
const APPLY_JS = `(function(){var E=window.__WS||[],L=window.__WSL||'';function n(s){return (s||'').replace(/\\s+/g,' ').trim()}
function mk(el){var v=el.getAttribute('data-ws');return v?v.split(' '):[]}
var B=window.__WSB||'',S=window.__WSS||'';function cs(u){u=u||'';if(B&&u.indexOf(B+'/')===0)return u.slice(B.length);if(S&&u.indexOf(S+'/')===0)return u.slice(S.length);return u}
function leaf(r,t){var all=[r].concat(Array.prototype.slice.call(r.querySelectorAll('*'))),hit=null;for(var i=0;i<all.length;i++)if(n(all[i].textContent)===t)hit=all[i];return hit}
function src(e){return e.kind==='img'||e.kind==='alt'||e.tag==='img'}
function sel(e){return e.kind==='link'?'a':src(e)?'img':e.tag}
function same(e,el){return e.kind==='link'?el.getAttribute('href')===e.from:src(e)?cs(el.getAttribute('src'))===cs(e.from):n(el.textContent)===e.from}
function one(root,t){var els=root.querySelectorAll(t.tag==='img'?'img':t.tag),c=0;for(var j=0;j<els.length;j++){var el=els[j];if(el.hasAttribute('data-ws-clone')||!same(t,el))continue;var x=c++;if(t.nth==null||x===t.nth)return el}return null}
window.__wsApply=function(root){root=root||document;
for(var i=0;i<E.length;i++){var e=E[i];if(e.kind==='replace')continue;
var els=root.querySelectorAll(sel(e)),c=0;
for(var j=0;j<els.length;j++){var el=els[j],m=mk(el),done=m.indexOf(e.id)>=0;
if(el.hasAttribute('data-ws-clone'))continue;if(!done&&!same(e,el))continue;
var x=c++;if(e.nth!=null&&x!==e.nth)continue;if(done)continue;
if(e.kind==='text')el.innerHTML=e.to;else if(e.kind==='hide')el.setAttribute('data-ws-hidden','');
else if(e.kind==='style')el.classList.add('ws-s-'+e.id);
else if(e.kind==='move'){if(e.after){var an=one(root,e.after);if(!an||an===el)break;an.parentNode.insertBefore(el,an.nextSibling)}else el.parentNode.insertBefore(el,el.parentNode.firstElementChild)}
else if(e.kind==='dup'){var cl=el.cloneNode(true);cl.removeAttribute('data-ws');cl.setAttribute('data-ws-clone',e.id);var lf=leaf(cl,e.leaf);if(lf)lf.textContent=e.to;el.parentNode.insertBefore(cl,el.nextSibling)}else if(e.kind==='img'){el.setAttribute('src',e.to);el.removeAttribute('srcset')}
else if(e.kind==='alt')el.setAttribute('alt',e.to);
else{el.setAttribute('href',e.to);if(e.newTab===true){el.setAttribute('target','_blank');el.setAttribute('rel','noopener')}else if(e.newTab===false)el.removeAttribute('target')}
m.push(e.id);el.setAttribute('data-ws',m.join(' '));if(e.kind==='move')break}}
var cp=root.querySelectorAll('p');for(var z=0;z<cp.length;z++)if(/^\\s*or call us at/i.test(cp[z].textContent))cp[z].classList.add('ws-callus');
if(L){var as=root.querySelectorAll('a[href^="/"]');for(var k=0;k<as.length;k++){var h=as[k].getAttribute('href');if(!/^\\/(\\/|s\\/|sites\\/|preview\\/)/.test(h))as[k].setAttribute('href',L+h)}}};
if(document.readyState!=='loading')window.__wsApply(document.getElementById('app'));else document.addEventListener('DOMContentLoaded',function(){window.__wsApply(document.getElementById('app'))});})();`;

/** The estimate and contact forms' finish lines, and what they become (see renderPage step 1b). */
const ESTIMATE_EXTRA = `{ appt: (s.mode === 'call' || !dayObj ? '' : dayObj.long + ' at ' + s.time), kindName: kindName, zoneNames: zoneNames }`;
const FORM_HOOKS: [string, string][] = [
  [`window.location.assign('/request-estimate/confirmation/');`,
    `return void window.__wsLeadGo('estimate', s, ${ESTIMATE_EXTRA}, '/request-estimate/confirmation/');`],
  [`this.set({ step: n, reached: Math.max(s.reached, n) });`,
    `if (n === 5 && window.__wsLead) { window.__wsLead('estimate', s, ${ESTIMATE_EXTRA}).then(() => this.set({ step: n, reached: Math.max(s.reached, n) }), function () {}); return; } this.set({ step: n, reached: Math.max(s.reached, n) });`],
  [`window.location.assign('/contact-us/confirmation/');`,
    `return void window.__wsLeadGo('contact', f, {}, '/contact-us/confirmation/');`],
  [`this.setState({ sent: true });`,
    `if (window.__wsLead) { window.__wsLead('contact', f, {}).then(() => this.setState({ sent: true }), function () {}); return; } this.setState({ sent: true });`],
  // Estimate photos: the same file picked twice is added once, and × removes that photo by its own
  // address (not its position), from the latest list, so one tap always takes it off.
  [`const add = files.map(f => ({ name: f.name, url: URL.createObjectURL(f) }));`,
    `const seen = new Set(s.photos.map(p => p.key)); const add = files.filter(f => { const k = f.name + '|' + f.size + '|' + f.lastModified; if (seen.has(k)) return false; seen.add(k); return true; }).map(f => ({ name: f.name, key: f.name + '|' + f.size + '|' + f.lastModified, url: URL.createObjectURL(f) }));`],
  [`remove: () => this.set({ photos: s.photos.filter((_, j) => j !== i) })`,
    `remove: (e) => { if (e) { e.preventDefault(); e.stopPropagation(); } const left = (this.state.photos || []).filter(q => q.url !== p.url); try { URL.revokeObjectURL(p.url); } catch (x) {} this.set({ photos: left }); }`],
];

/**
 * Sends a form's lead to the site's /ws-lead (window.__WSLEAD), with estimate photos shrunk to
 * 1600px JPEGs first. Shows "Sending…" while it works and, if it fails, a message with the shop's
 * phone number; the promise rejects so the form stays put. Also remembers first-touch UTM/click ids.
 */
const LEAD_JS = `(function(){
var T='ws-touch';try{var q=new URLSearchParams(location.search),t={};['utm_source','utm_medium','utm_campaign','utm_term','utm_content','gclid','fbclid','msclkid'].forEach(function(k){if(q.get(k))t[k]=q.get(k)});
 if(Object.keys(t).length&&!sessionStorage.getItem(T)){t.landing=location.href;t.referrer=document.referrer;sessionStorage.setItem(T,JSON.stringify(t))}}catch(e){}
function box(html,close){var d=document.getElementById('ws-lead-box');if(!html){if(d)d.remove();return}
 if(!d){d=document.createElement('div');d.id='ws-lead-box';d.setAttribute('role','alertdialog');d.style.cssText='position:fixed;inset:0;z-index:2147483000;background:rgba(0,20,60,.55);display:flex;align-items:center;justify-content:center;padding:20px;font:500 16px/1.45 Roboto,Arial,sans-serif';document.body.appendChild(d)}
 d.innerHTML='<div style="background:#fff;color:#101828;border-radius:16px;padding:26px 28px;max-width:380px;text-align:center;box-shadow:0 12px 48px rgba(0,0,0,.3)">'+html+(close?'<div style="margin-top:16px"><button type="button" style="border:0;border-radius:999px;background:#1273e6;color:#fff;font:600 15px Roboto,Arial,sans-serif;padding:11px 22px;cursor:pointer">OK</button></div>':'')+'</div>';
 if(close)d.querySelector('button').onclick=function(){box('')}}
function shrink(url){return fetch(url).then(function(r){return r.blob()}).then(function(b){
 if(!/^image\\//.test(b.type)||!window.createImageBitmap)return b;
 return createImageBitmap(b).then(function(bm){var k=Math.min(1,1600/Math.max(bm.width,bm.height)),c=document.createElement('canvas');c.width=Math.round(bm.width*k);c.height=Math.round(bm.height*k);c.getContext('2d').drawImage(bm,0,0,c.width,c.height);
  return new Promise(function(res){c.toBlob(function(o){res(o||b)},'image/jpeg',0.8)})}).catch(function(){return b})})}
function val(f,n){var e=f&&f.elements&&f.elements[n];return e?String(e.value||''):''}
window.__wsLead=function(type,src,extra){
 var data={},photos=[];
 if(type==='contact'){['given-name','family-name','email','tel','message'].forEach(function(n){data[n]=val(src,n)});data.hp=val(src,'company')}
 else{for(var k in src)if(k!=='photos'&&typeof src[k]!=='function')data[k]=src[k];photos=(src.photos||[]).slice(0,8)}
 var touch={};try{touch=JSON.parse(sessionStorage.getItem(T)||'{}')}catch(e){}
 box('<div style="font-weight:700;font-size:18px">Sending…</div><div style="color:#4a5565;margin-top:6px">'+(photos.length?'Uploading your photos. This can take a few seconds.':'One moment.')+'</div>');
 return Promise.all(photos.map(function(p){return shrink(p.url).catch(function(){return null})})).then(function(blobs){
  var fd=new FormData();fd.append('lead',JSON.stringify({type:type,data:data,extra:extra||{},page:location.href,tracking:touch,hp:data.hp||''}));
  blobs.forEach(function(b,i){if(b)fd.append('photo',b,'photo-'+(i+1)+'.jpg')});
  return fetch(window.__WSLEAD,{method:'POST',body:fd})}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok||!j.ok)throw new Error(j.error||r.status);box('');return j})})
 .catch(function(e){var ph=window.__WSPHONE||'',tel=ph.replace(/[^0-9+]/g,'');
  box('<div style="font-weight:700;font-size:18px">We couldn’t send that</div><div style="color:#4a5565;margin-top:6px">Please try again in a moment'+(ph?', or call us at <a href="tel:'+tel+'" style="color:#1273e6;font-weight:700;white-space:nowrap">'+ph+'</a>':'')+'.</div>',true);throw e})};
window.__wsLeadGo=function(type,src,extra,path){window.__wsLead(type,src,extra).then(function(){location.assign((window.__WSL||'')+path)},function(){})}
})();`;

/**
 * The EmbedSocial reviews widget sometimes stalls on a spinner (their side, or after a back-button
 * visit). Once the section is near the screen: if the widget hasn't drawn after 10s, reload it once;
 * after 20s, cover the spinner with a "Read our reviews on Google" card (the shop's map link from
 * Site info). If the widget finishes later, it takes over again.
 */
/**
 * Multi-step estimate form: when the step changes (Next, Previous or a step tab), scroll the form
 * card back to its top, below any sticky header, so the next step starts at its title on phones.
 */
const STEP_JS = `(function(){
var last=null,t=0;
function key(){var c=document.querySelector('[aria-current="step"]'),h=document.getElementById('step-title');return (c?c.textContent:'')+'|'+(h?h.textContent:'done')}
function card(){return document.querySelector('section[aria-labelledby="step-title"]')}
function check(){t=0;var k=key();if(last===null||!card()){last=k;return}if(k===last)return;last=k;
 var el=card(),off=12,hd=document.querySelectorAll('header,[class*="header"],[class*="nav"]');
 for(var i=0;i<hd.length;i++){var cs=getComputedStyle(hd[i]),r=hd[i].getBoundingClientRect();if((cs.position==='fixed'||cs.position==='sticky')&&r.top<=0&&r.bottom>0&&r.height<200)off=Math.max(off,r.bottom+12)}
 var top=el.getBoundingClientRect().top+window.pageYOffset-off;
 if(Math.abs(el.getBoundingClientRect().top-off)>4)window.scrollTo({top:Math.max(0,top),behavior:'smooth'})}
new MutationObserver(function(){if(!t)t=requestAnimationFrame(check)}).observe(document.documentElement,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['aria-current']});
document.addEventListener('DOMContentLoaded',check);})();`;

/** Runs in the page: swaps a file that failed to load from Blob for the app's copy of it. */
function assetFallbackJs(assetBase: string, appBase: string) {
  return `(function(){var B=${JSON.stringify(assetBase + '/')},L=${JSON.stringify(appBase + '/')};
document.addEventListener('error',function(e){var t=e.target;if(!t||!t.tagName)return;var n=t.tagName;
if(n!=='IMG'&&n!=='VIDEO')return;var s=t.currentSrc||t.getAttribute('src')||'';if(s.indexOf(B)!==0)return;
var u=L+s.slice(B.length);if(n==='IMG'){t.removeAttribute('srcset');t.src=u;}
else{t.src=u;t.load();var p=t.play();if(p&&p.catch)p.catch(function(){});}},true);})();`;
}

const REVIEWS_JS = `(function(){
function box(){return document.querySelector('.embedsocial-reviews')}
function ok(){var b=box();if(!b)return true;var f=b.querySelector('iframe');return !!(f&&f.offsetHeight>200)}
var started=false,retried=false,fb=null;
function fallback(){var b=box();if(!b||fb)return;
 fb=document.createElement('div');fb.className='ws-reviews-fallback';
 fb.style.cssText='max-width:720px;margin:24px auto;background:#fff;border-radius:16px;padding:32px 28px;text-align:center;font-family:Roboto,Arial,sans-serif;color:#101828;box-shadow:0 10px 30px rgba(0,0,0,.18)';
 var map=window.__WSMAP||'https://www.google.com/maps/search/'+encodeURIComponent(document.title);
 fb.innerHTML='<div style="font-size:30px;color:#f5b301;letter-spacing:4px">&#9733;&#9733;&#9733;&#9733;&#9733;</div><div style="font-size:22px;font-weight:700;margin:10px 0 6px">See what our customers say</div><div style="font-size:15px;color:#4a5565;margin-bottom:18px">Read real reviews from drivers we\\'ve helped, or share your own.</div><a href="'+map+'" target="_blank" rel="noopener" style="display:inline-block;background:#1273e6;color:#fff;font-weight:600;text-decoration:none;padding:13px 26px;border-radius:999px">Read our reviews on Google</a>';
 b.style.display='none';b.parentNode.insertBefore(fb,b)}
function recover(){var b=box();if(fb&&ok()){fb.remove();fb=null;b.style.display=''}}
function retry(){retried=true;var b=box();if(!b)return;var f=b.querySelector('iframe');
 if(f){var u=f.src;f.src='about:blank';setTimeout(function(){f.src=u},50);return}
 var old=document.getElementById('EmbedSocialReviewsScript');if(old)old.remove();
 var js=document.createElement('script');js.id='EmbedSocialReviewsScript';js.src='https://embedsocial.com/embedscript/ri.js?r='+Date.now();document.head.appendChild(js)}
function start(){if(started)return;started=true;var t=0;var iv=setInterval(function(){t++;
 if(ok()){recover();if(t>40)clearInterval(iv);return}
 if(t===10&&!retried)retry();if(t===20)fallback();if(t>120)clearInterval(iv)},1000)}
function watch(){var b=box();if(!b)return;if(!('IntersectionObserver' in window)){setTimeout(start,4000);return}
 var io=new IntersectionObserver(function(es){if(es.some(function(e){return e.isIntersecting})){io.disconnect();start()}},{rootMargin:'600px 0px'});io.observe(b)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',watch);else watch();
// Coming back with the browser's back button can leave the widget stuck: check again.
window.addEventListener('pageshow',function(e){if(e.persisted){started=false;retried=false;watch()}});
})();`;

/** The server half of the overlay: the same rules as APPLY_JS, on the parsed page. */
/**
 * An image address without where the site's files are kept, so an edit made when they were
 * under /sites/<slug>/ still matches after they move to Blob (and the other way round).
 */
export function canonSrc(u: string | undefined, base: string, assetBase?: string | null) {
  if (!u) return '';
  if (assetBase && u.startsWith(assetBase + '/')) return u.slice(assetBase.length);
  if (u.startsWith(base + '/')) return u.slice(base.length);
  return u;
}

function applyServer($: cheerio.CheerioAPI, app: cheerio.Cheerio<any>, edits: Edit[], misses?: Set<string>, canon: (u?: string) => string = (u) => u ?? '') {
  const bySrc = (e: { kind?: string; tag?: string }) => e.kind === 'img' || e.kind === 'alt' || e.tag === 'img';
  const selector = (e: any) => (e.kind === 'link' ? 'a' : bySrc(e) ? 'img' : e.tag);
  const same = (e: any, el: cheerio.Cheerio<any>) => (e.kind === 'link' ? el.attr('href') === e.from
    : bySrc(e) ? canon(el.attr('src')) === canon(e.from) : norm(el.text()) === e.from);
  /** The element a Target points at (for `move`), by the same rules. */
  const one = (t: Target) => {
    let c = 0, hit: cheerio.Cheerio<any> | null = null;
    app.find(t.tag === 'img' ? 'img' : t.tag).each((_, node) => {
      if (hit) return;
      const el = $(node);
      if (el.attr('data-ws-clone') !== undefined || !same(t, el)) return;
      const x = c++;
      if (t.nth == null || x === t.nth) hit = el;
    });
    return hit as cheerio.Cheerio<any> | null;
  };
  for (const e of edits) {
    if (e.kind === 'replace') continue;
    let c = 0, hit = 0, stop = false;
    app.find(selector(e)).each((_, node) => {
      if (stop) return;
      const el = $(node);
      if (el.attr('data-ws-clone') !== undefined) return;
      const m = (el.attr('data-ws') || '').split(' ').filter(Boolean);
      const done = m.includes(e.id);
      if (!done && !same(e, el)) return;
      const x = c++;
      if (e.nth != null && x !== e.nth) return;
      if (done) { hit++; return; }
      if (e.kind === 'text') el.html(e.to);
      else if (e.kind === 'hide') el.attr('data-ws-hidden', '');
      else if (e.kind === 'style') el.addClass(`ws-s-${e.id}`);
      else if (e.kind === 'move') {
        // One element per move; the anchor has to exist (and not be the element itself).
        stop = true;
        if (e.after) {
          const an = one(e.after);
          if (!an || an.get(0) === node) return;
          an.after(el);
        } else el.parent().prepend(el);
      }
      else if (e.kind === 'dup') {
        const cl = el.clone().removeAttr('data-ws').attr('data-ws-clone', e.id);
        // The deepest element inside the copy that shows `leaf` gets the new text.
        const lf = [cl, ...cl.find('*').toArray().map((x) => $(x))].filter((x) => norm(x.text()) === e.leaf).pop();
        lf?.text(e.to);
        el.after(cl);
      }
      else if (e.kind === 'img') el.attr('src', e.to).removeAttr('srcset');
      else if (e.kind === 'alt') el.attr('alt', e.to);
      else {
        el.attr('href', e.to);
        if (e.newTab === true) el.attr('target', '_blank').attr('rel', 'noopener');
        else if (e.newTab === false) el.removeAttr('target');
      }
      hit++;
      el.attr('data-ws', [...m, e.id].join(' '));
    });
    if (!hit) misses?.add(e.id);
  }
}

/**
 * Builds the HTML for a page.
 *   live: what visitors get (published edits).
 *   draft: the current unpublished state, fully interactive.
 *   edit: the draft with the site's scripts removed and the click-to-edit layer added.
 * opts.linkBase: prefix for the page's own links (the studio's /s/<slug> address).
 * opts.misses: collects the ids of edits that no longer match anything on the page.
 */
export function renderPage(
  site: Pick<BsSite, 'slug' | 'edits' | 'live_edits'> & Partial<Pick<BsSite, 'info' | 'live_info' | 'info_base' | 'announce' | 'live_announce' | 'asset_base'>>,
  page: BsPage, mode: 'live' | 'draft' | 'edit',
  opts: { linkBase?: string; misses?: Set<string> } = {},
) {
  const live = mode === 'live';
  const edits: Edit[] = [...(live ? site.live_edits : site.edits), ...(live ? page.live_edits : page.edits)];
  const meta: Meta = live ? page.live_meta : page.meta;
  let html = page.base_html;

  // 1. Site Info changes (phone, hours, address...) become exact replacements in every format
  //    the pages use. Then the site's own find & replace edits. Both run over the raw HTML, so
  //    they also reach the head, search markup, phone links and the page script's templates.
  const info = live ? site.live_info : site.info;
  if (site.info_base && info) for (const [a, b] of infoReplacements(site.info_base, info, html)) html = html.split(a).join(b);
  for (const e of edits) if (e.kind === 'replace' && e.from) {
    if (!html.includes(e.from)) opts.misses?.add(e.id);
    html = html.split(e.from).join(e.to);
  }

  // 1b. Connect the estimate and contact forms (not while editing): where they would jump to their
  //     thank-you page, they first send the lead through LEAD_JS. Exact strings from the forms' code;
  //     a page without them is unchanged.
  if (mode !== 'edit') for (const [a, b] of FORM_HOOKS) html = html.split(a).join(b);

  // 2. Asset paths: scripts and fonts live under /sites/<slug>/ in this app; images, share images
  //    and video too, unless they've been moved to Blob (asset_base).
  const base = `/sites/${site.slug}`;
  const media = site.asset_base || base;
  html = html
    .replace(/(["'(\s,])\/(img|og|video)\//g, `$1${media}/$2/`)
    .replace(/(["'(\s,])\/(js|fonts)\//g, `$1${base}/$2/`)
    .replace(/(["'])\/favicon\.webp/g, `$1${base}/favicon.webp`)
    .replace(/runtime\.js\?v=[a-z0-9]+/, `runtime.js?v=${SITE_JS_VER}`)
    .replace(/morphdom\.min\.js(\?v=[a-z0-9]+)?/, `morphdom.min.js?v=${SITE_JS_VER}`);

  // 2b. A site moved to Blob can get new or rebuilt files in the app that aren't on Blob yet. If an
  //     image or video fails to load from Blob, load the app's copy instead (first thing in <head>,
  //     so it is listening before any image is requested). "Move to Blob" again makes this idle.
  if (site.asset_base) html = html.replace(/<head>/i, `<head><script>${assetFallbackJs(site.asset_base, base)}</script>`);

  const $ = cheerio.load(html);

  // 3. Search & social text.
  if (meta.title) {
    $('title').text(meta.title);
    $('meta[property="og:title"]').attr('content', meta.title);
  }
  if (meta.description) {
    $('meta[name="description"]').attr('content', meta.description);
    $('meta[property="og:description"]').attr('content', meta.description);
  }
  if (meta.ogImage) {
    $('meta[property="og:image"], meta[name="twitter:image"]').attr('content', meta.ogImage);
    $('meta[property="og:image:width"], meta[property="og:image:height"]').remove();
  }
  if (meta.noindex) $('head').append('<meta name="robots" content="noindex">');

  // Announcement bar: outside #app, so the page script never re-draws over it. Start and end
  // times are checked in the browser too, since a cached page can outlive the end time.
  const ann = live ? site.live_announce : site.announce;
  if (ann?.text) $('body').prepend(announceHtml(ann, opts.linkBase));

  // 4. Text, image, link and alt-text edits on the server-rendered page. Style edits are
  //    classes, with their rules in one stylesheet in the head.
  const app = $('#app');
  const css = styleCss(edits);
  if (css) $('head').append(`<style id="ws-styles">${css}</style>`);
  applyServer($, app, edits, opts.misses, (u) => canonSrc(u, base, site.asset_base));

  // 5. On the studio's address, keep the page's own links inside /s/<slug>/. The browser does
  //    the same after the site's script re-draws (APPLY_JS reads __WSL).
  const lb = opts.linkBase || '';
  if (lb) app.find('a[href^="/"]').each((_, el) => {
    const h = $(el).attr('href')!;
    if (!/^\/(\/|s\/|sites\/|preview\/)/.test(h)) $(el).attr('href', lb + h);
  });

  const overlay = edits.filter((e) => e.kind !== 'replace').map((e) => {
    const { at, by, scope, ...rest } = e as any;
    return rest;
  });
  if (mode === 'edit') {
    // No site scripts while editing: they'd re-draw sections out from under the cursor.
    $('script[src*="runtime.js"], script[src*="morphdom"], #dc-defs').remove();
    $('script').filter((_, el) => /googletagmanager|EmbedSocial|video\[data-src\]/.test($(el).html() || '')).remove();
    $('noscript').remove();
    $('head').append(`<style>${EDIT_CSS}</style>`);
    $('body').append(`<script>${EDIT_JS}</script><script>${SELECT_JS}</script>`);
  } else {
    // Phones: "or call us at …" under the stacked buttons is centered, and the header (phone number,
    // logo, menu) stays at the top while scrolling.
    $('head').append('<style>[data-ws-hidden]{display:none!important}@media (max-width:767px){#app p.ws-callus{text-align:center!important}#app header{position:sticky!important;top:0;box-shadow:0 2px 12px rgba(2,18,43,.12)}}</style>');
    $('p').each((_, el) => { if (/^\s*or call us at/i.test($(el).text())) $(el).addClass('ws-callus'); });
    // Where the forms send leads: the shop's own /ws-lead, or the studio's (marked as tests).
    const leadUrl = lb.startsWith('/preview/') || (!lb && !live) ? `/s/${site.slug}/ws-lead` : `${lb}/ws-lead`;
    const phone = (live ? site.live_info : site.info)?.phone ?? '';
    $('head').append(`<script>window.__WSLEAD=${JSON.stringify(leadUrl)};window.__WSPHONE=${JSON.stringify(phone)};${LEAD_JS}</script>`);
    // Estimate form: back to the top of the card on each step.
    if (html.includes('step-title')) $('body').append(`<script>${STEP_JS}</script>`);
    // Reviews widget safety net, on pages that have it.
    if (html.includes('embedsocial-reviews')) {
      const map = (live ? site.live_info : site.info)?.mapUrl ?? '';
      $('body').append(`<script>window.__WSMAP=${JSON.stringify(map)};${REVIEWS_JS}</script>`);
    }
    $('head').append(`<script>window.__WSB=${JSON.stringify(media)};window.__WSS=${JSON.stringify(base)};window.__WSL=${JSON.stringify(lb)};window.__WS=${JSON.stringify(overlay).replace(/</g, '\\u003c')};${APPLY_JS}</script>`);
    if (!live) $('head').append('<meta name="robots" content="noindex">');
  }
  return $.html();
}

function announceHtml(a: Announce, linkBase = '') {
  const bg = ANNOUNCE_BG[a.color ?? 'navy'] ?? ANNOUNCE_BG.navy;
  const href = a.href && a.href.startsWith('/') && !a.href.startsWith('//') ? linkBase + a.href : a.href;
  const link = href && a.linkText ? ` <a href="${esc(href)}" style="color:#fff;font-weight:700;text-decoration:underline;margin-left:6px">${esc(a.linkText)}</a>` : '';
  const s = a.start ? Date.parse(a.start) : 0, e = a.end ? Date.parse(a.end) : 0;
  return `<div id="ws-announce" data-start="${s || ''}" data-end="${e || ''}" role="region" aria-label="Announcement"
    style="background:${bg};color:#fff;font:600 14px/1.4 Roboto,Arial,sans-serif;text-align:center;padding:10px 16px;position:relative;z-index:60">${esc(a.text!)}${link}</div>
  <script>(function(){var b=document.getElementById('ws-announce'),n=Date.now(),s=+b.dataset.start||0,e=+b.dataset.end||0;if((s&&n<s)||(e&&n>e))b.style.display='none'})();</script>`;
}

/** Edits on a page (its own and the site's) that no longer match anything, by id. */
export function brokenEdits(site: BsSite, page: BsPage) {
  const misses = new Set<string>();
  renderPage(site, page, 'draft', { misses });
  return misses;
}

const EDIT_CSS = `
[data-ws-hidden]{opacity:.32;outline:2px dashed #c2341d !important;outline-offset:-2px}
[data-ws-clone]{outline:2px dashed #0a8754 !important;outline-offset:2px}
[data-ws-pick]{outline:3px solid #b8922f !important;outline-offset:2px}
[data-ws-sel]{outline:2px solid #d63ea8 !important;outline-offset:1px}
[data-ws-drop]{box-shadow:0 -4px 0 #d63ea8 inset !important}
[data-ws-hover]{outline:2px dashed #1122d7 !important;outline-offset:2px;cursor:text}
img[data-ws-hover]{cursor:pointer}
[contenteditable="true"]{outline:2px solid #1122d7 !important;outline-offset:2px;background:rgba(17,34,215,.04)}
a{cursor:text}`;

/** Click-to-edit inside the editor's preview frame. Reports each change to the editor. */
/**
 * Selecting elements in the editor's preview (like a page builder): the Structure tree, the
 * selected element's current styles and parents, and live style previews before saving.
 * Elements are addressed by their position under #app ("0.3.1") between the editor and the frame;
 * edits themselves use the usual tag + text (or src) + nth.
 */
const SELECT_JS = `(function(){
var APP=document.getElementById('app');var ROOT=APP.firstElementChild||APP;
// A <main> between the header and footer is only a landmark: its children are the page's sections.
function isTop(el){return el===ROOT||(el&&el.tagName==='MAIN'&&el.parentNode===ROOT)}
function tops(){var o=[];Array.prototype.forEach.call(ROOT.children,function(c){if(c.tagName==='MAIN')Array.prototype.push.apply(o,c.children);else o.push(c)});return o}
function n(s){return (s||'').replace(/\\s+/g,' ').trim()}
var SKIP=/^(SCRIPT|STYLE|BR|NOSCRIPT|TEMPLATE|svg|SVG|PATH|path)$/;
var LEAF=/^(P|H1|H2|H3|H4|H5|H6|A|BUTTON|IMG|SPAN|LI|LABEL|STRONG|EM|SMALL|VIDEO|INPUT|SELECT|TEXTAREA)$/;
function pathOf(el){var p=[];while(el&&el!==APP){var par=el.parentNode;p.unshift(Array.prototype.indexOf.call(par.children,el));el=par}return p.join('.')}
function byPath(s){var el=APP;if(s!=='')s.split('.').forEach(function(i){el=el&&el.children[+i]});return el}
function key(el){if(el.tagName==='IMG'){var sr=el.getAttribute('src');var l=Array.prototype.filter.call(APP.querySelectorAll('img'),function(x){return x.getAttribute('src')===sr});return {tag:'img',from:sr,nth:l.indexOf(el),count:l.length}}
 var t=n(el.textContent);if(!t)return null;var l2=Array.prototype.filter.call(APP.getElementsByTagName(el.tagName),function(x){return n(x.textContent)===t});return {tag:el.tagName.toLowerCase(),from:t,nth:l2.indexOf(el),count:l2.length}}
function kind(el){var t=el.tagName;if(t==='HEADER')return 'Header';if(t==='FOOTER')return 'Footer';if(t==='NAV')return 'Menu';if(/^H[1-6]$/.test(t))return 'Heading';if(t==='P')return 'Text';if(t==='IMG')return 'Image';if(t==='VIDEO')return 'Video';
 if(t==='A'||t==='BUTTON')return /background|border/.test(el.getAttribute('style')||'')?'Button':'Link';if(t==='UL'||t==='OL')return 'List';if(t==='LI')return 'List item';if(t==='FORM')return 'Form';
 if(t==='SECTION'||isTop(el.parentNode))return 'Section';return el.children.length?'Container':'Text'}
function label(el){if(el.tagName==='IMG')return el.getAttribute('alt')||'(no alt text)';var h=el.querySelector&&el.querySelector('h1,h2,h3,h4');if(!LEAF.test(el.tagName)&&h)return n(h.textContent);return n(el.textContent)}
function kids(el){return Array.prototype.filter.call(el===ROOT?tops():el.children,function(c){return !SKIP.test(c.tagName)&&(c.offsetWidth>0||c.offsetHeight>0||c.hasAttribute('data-ws-hidden'))&&(n(c.textContent)||c.tagName==='IMG'||c.querySelector('img,video'))})}
// Wrappers with one child collapse into that child, so the tree reads like the page.
function down(el){var k=kids(el);while(!LEAF.test(el.tagName)&&k.length===1&&!isTop(el.parentNode)&&el!==ROOT&&!n(Array.prototype.filter.call(el.childNodes,function(x){return x.nodeType===3}).map(function(x){return x.textContent}).join(''))){el=k[0];k=kids(el)}return el}
function tree(){var out=[];function walk(el,d,parentPath){kids(el).forEach(function(c0){var c=d===0?c0:down(c0);var k=LEAF.test(c.tagName)?[]:kids(c);
  out.push({path:pathOf(c),parent:parentPath,depth:d,kind:kind(c),label:label(c).slice(0,70),key:key(c),hidden:c.hasAttribute('data-ws-hidden'),marks:c.getAttribute('data-ws')||'',open:false,hasKids:k.length>0});
  if(d<6&&k.length)walk(c,d+1,pathOf(c))})}
 walk(ROOT,0,pathOf(ROOT));return out}
var PROPS=['font-size','font-weight','line-height','letter-spacing','text-transform','text-align','color','background-color','padding-top','padding-right','padding-bottom','padding-left','margin-top','margin-right','margin-bottom','margin-left','border-radius','max-width','display'];
var SEL=null,ORIG={};
function select(el,scroll){if(SEL){SEL.removeAttribute('data-ws-sel');for(var p in ORIG)SEL.style.setProperty(p,ORIG[p].v,ORIG[p].pr);ORIG={}}
 SEL=el;if(!el){parent.postMessage({ws:'selected',el:null},'*');return}
 el.setAttribute('data-ws-sel','');if(scroll)el.scrollIntoView({behavior:'smooth',block:'center'});
 var cs=getComputedStyle(el),st={};PROPS.forEach(function(p){st[p]=cs.getPropertyValue(p)});
 var anc=[],a=el.parentNode;while(a&&a!==APP&&a!==ROOT){if(n(a.textContent))anc.unshift({path:pathOf(a),kind:kind(a),label:label(a).slice(0,40)});a=a.parentNode}
 parent.postMessage({ws:'selected',el:{path:pathOf(el),kind:kind(el),label:label(el).slice(0,70),key:key(el),styles:st,marks:el.getAttribute('data-ws')||'',ancestors:anc}},'*')}
document.addEventListener('click',function(e){var el=e.target;if(!APP.contains(el))return;var sv=el.closest&&el.closest('svg');if(sv)el=sv.parentNode;select(el,false)},true);
window.addEventListener('message',function(e){var d=e.data||{};
 if(d.ws==='tree?')parent.postMessage({ws:'tree',nodes:tree()},'*');
 if(d.ws==='pick'){var el=byPath(d.path);if(el)select(el,true)}
 if(d.ws==='unpick')select(null);
 // Live preview of style changes on the selected element (undone on the next selection or reload).
 if(d.ws==='live-style'&&SEL){for(var p in d.css){if(!(p in ORIG))ORIG[p]={v:SEL.style.getPropertyValue(p),pr:SEL.style.getPropertyPriority(p)};if(d.css[p])SEL.style.setProperty(p,d.css[p],'important');else SEL.style.setProperty(p,ORIG[p].v,ORIG[p].pr)}}
 if(d.ws==='hover-path'){Array.prototype.forEach.call(document.querySelectorAll('[data-ws-pick]'),function(x){x.removeAttribute('data-ws-pick')});var h=d.path!=null&&byPath(d.path);if(h)h.setAttribute('data-ws-pick','')}
});
})();`;

const EDIT_JS = `(function(){
var TEXT='h1,h2,h3,h4,h5,h6,p,li,a,span,strong,em,b,button,label,td,th,blockquote,figcaption,small,div';
var APP=document.getElementById('app');
function n(s){return (s||'').replace(/\\s+/g,' ').trim()}
function editable(el){if(!el||el.nodeType!==1||!APP.contains(el))return null;
 while(el&&el!==APP&&el!==document.body){if(el.tagName==='IMG')return el;if(leaf(el))return el;el=el.parentNode}return null}
function leaf(el){if(!el.matches||!el.matches(TEXT)||!n(el.textContent))return false;
 if(el.tagName==='DIV')return el.children.length===0;
 return !el.querySelector('img,svg,video,iframe,input,select,textarea,div,p,ul,ol,h1,h2,h3,h4,h5,h6,section')}
// Which copy this is, when the same text, image or link appears more than once on the page.
function place(list,el){var i=Array.prototype.indexOf.call(list,el);return {nth:i<0?0:i,count:list.length}}
function sameText(el,t){return Array.prototype.filter.call(APP.getElementsByTagName(el.tagName),function(x){return n(x.textContent)===t})}
function sameAttr(sel,attr,v){return Array.prototype.filter.call(APP.querySelectorAll(sel),function(x){return x.getAttribute(attr)===v})}
var hov=null;
document.addEventListener('mouseover',function(e){var el=editable(e.target);if(hov&&hov!==el)hov.removeAttribute('data-ws-hover');if(el&&el.contentEditable!=='true'){el.setAttribute('data-ws-hover','');hov=el}});
document.addEventListener('submit',function(e){e.preventDefault()},true);
document.addEventListener('click',function(e){var el=editable(e.target);var a=e.target.closest&&e.target.closest('a');
 if(a||el)e.preventDefault();
 if(a&&APP.contains(a)){var h=a.getAttribute('href')||'';var p=place(sameAttr('a','href',h),a);
  parent.postMessage({ws:'link',href:h,nth:p.nth,count:p.count,newTab:a.getAttribute('target')==='_blank',text:n(a.textContent).slice(0,80)},'*')}
 else parent.postMessage({ws:'nolink'},'*');
 if(!el)return;e.stopPropagation();
 if(el.tagName==='IMG'){var s=el.getAttribute('src');var q=place(sameAttr('img','src',s),el);parent.postMessage({ws:'img',src:s,alt:el.getAttribute('alt')||'',nth:q.nth,count:q.count},'*');return}
 if(el.contentEditable==='true')return;el.removeAttribute('data-ws-hover');
 var from=n(el.textContent);var pl=place(sameText(el,from),el);var before=el.innerHTML;el.contentEditable='true';el.focus();
 parent.postMessage({ws:'focus',tag:el.tagName.toLowerCase(),from:from,nth:pl.nth,count:pl.count},'*');
 el.addEventListener('keydown',function k(ev){if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();el.blur()}if(ev.key==='Escape'){el.innerHTML=before;el.blur()}});
 el.addEventListener('blur',function b(){el.removeEventListener('blur',b);el.contentEditable='false';if(el.innerHTML!==before)parent.postMessage({ws:'text',tag:el.tagName.toLowerCase(),from:from,to:el.innerHTML.trim(),nth:pl.nth,count:pl.count},'*')});
},true);
// A repeating item around the clicked element (list item, card, nav link): the nearest
// ancestor that has a same-tag, same-class sibling. Lets the editor hide it or add one after it.
function sig(c){return c.tagName+'|'+(c.getAttribute('class')||'')+'|'+(c.getAttribute('style')||'')}
function item(el){var cur=el;for(var d=0;d<7&&cur&&cur!==APP;d++){var p=cur.parentNode;if(!p||p===APP||p===APP.firstElementChild||(p.tagName==='MAIN'&&p.parentNode===APP.firstElementChild))break;
 var t=n(cur.textContent);
 if(cur.tagName==='LI'&&t)return cur;
 var me=sig(cur),sib=Array.prototype.filter.call(p.children,function(c){return sig(c)===me});
 if(sib.length>=2&&(cur.getAttribute('class')||cur.getAttribute('style'))&&/^(DIV|ARTICLE|A|LI)$/.test(cur.tagName)&&t&&t.length<=400)return cur;cur=p}return null}
document.addEventListener('click',function(e){var el=editable(e.target);if(!el||el.tagName==='IMG'){parent.postMessage({ws:'noitem'},'*');return}
 var it=item(el);if(!it){parent.postMessage({ws:'noitem'},'*');return}
 var t=n(it.textContent);var p=place(sameText(it,t),it);
 parent.postMessage({ws:'item',tag:it.tagName.toLowerCase(),from:t,nth:p.nth,count:p.count,leaf:n(el.textContent),label:t.slice(0,70)},'*')},true);
// The page's sections and images, for the Sections and Search tabs.
var SECS=[];
function scan(){var root=APP.firstElementChild||APP;var list=[];Array.prototype.forEach.call(root.children,function(c){if(c.tagName==='MAIN')Array.prototype.push.apply(list,c.children);else list.push(c)});SECS=Array.prototype.filter.call(list,function(c){return n(c.textContent)&&c.offsetHeight>30});
 var secs=SECS.map(function(c,i){var h=c.querySelector('h1,h2,h3,h4');var t=n(c.textContent);var p=place(sameText(c,t),c);
  return {i:i,tag:c.tagName.toLowerCase(),from:t,nth:p.nth,count:p.count,label:(c.tagName==='HEADER'?'Header':c.tagName==='FOOTER'?'Footer':h?n(h.textContent):t).slice(0,70),marks:c.getAttribute('data-ws')||'',hidden:c.hasAttribute('data-ws-hidden')}});
 var seen={},imgs=[];Array.prototype.forEach.call(APP.querySelectorAll('img'),function(im){var s=im.getAttribute('src');if(!s||seen[s])return;seen[s]=1;imgs.push({src:s,alt:im.getAttribute('alt')||''})});
 parent.postMessage({ws:'scan',sections:secs,images:imgs},'*')}
if(document.readyState==='complete')scan();else window.addEventListener('load',scan);
window.addEventListener('message',function(e){if(e.data&&e.data.ws==='scroll')window.scrollTo(0,e.data.y);if(e.data&&e.data.ws==='scan?')scan();
 if(e.data&&e.data.ws==='goto'){var s=SECS[e.data.i];if(s){s.scrollIntoView({behavior:'smooth',block:'start'});s.setAttribute('data-ws-pick','');setTimeout(function(){s.removeAttribute('data-ws-pick')},1600)}}});
var t;window.addEventListener('scroll',function(){clearTimeout(t);t=setTimeout(function(){parent.postMessage({ws:'scrolled',y:window.scrollY},'*')},150)});
})();`;

// ------------------------------------------------------------------------------------ queries

export async function getSite(slug: string) {
  await ensureBodyShop();
  const [s] = await sql<BsSite[]>`select * from bs_sites where slug = ${slug}`;
  if (s && !Object.keys(s.info_base || {}).length) return (await initInfo(s)) ?? s;
  return s ?? null;
}

/**
 * The first time a site is opened, read its name, phone, address, hours and links from the
 * home page's business markup. Those are the values the approved pages were built with.
 */
async function initInfo(s: BsSite) {
  const [home] = await sql<{ base_html: string }[]>`select base_html from bs_pages where site_id = ${s.id} and path = '/'`;
  if (!home) return null;
  const b = cleanInfo(detectInfo(home.base_html));
  if (!Object.keys(b).length) return null;
  const [u] = await sql<BsSite[]>`
    update bs_sites set info_base = ${sql.json(b as any)},
      info = case when info = '{}'::jsonb then ${sql.json(b as any)} else info end,
      live_info = case when live_info = '{}'::jsonb then ${sql.json(b as any)} else live_info end
    where id = ${s.id} returning *`;
  return u;
}

export async function getPageByPath(siteId: number, p: string) {
  const [pg] = await sql<BsPage[]>`select * from bs_pages where site_id = ${siteId} and path = ${p}`;
  return pg ?? null;
}

/** Every page of a site with when it last went live, for sitemap.xml. */
export async function listSitemapPages(siteId: number) {
  return sql<{ path: string; published_at: string | null; noindex: boolean }[]>`
    select path, published_at,
           (base_html ~* '<meta[^>]+name=["'']robots["''][^>]+noindex' or coalesce((live_meta->>'noindex')::boolean, false)) as noindex
    from bs_pages where site_id = ${siteId} and status = 'live' order by path`;
}

/** Where a missing path should go: an exact match first, then the longest "prefix*" rule. */
export async function findRedirect(siteId: number, p: string) {
  const rows = await sql<BsRedirect[]>`select * from bs_redirects where site_id = ${siteId}`;
  const want = [p, p.endsWith('/') ? p.slice(0, -1) : p + '/'];
  const exact = rows.find((r) => want.includes(r.from_path));
  if (exact) return exact.to_path;
  const wild = rows.filter((r) => r.from_path.endsWith('*') && p.startsWith(r.from_path.slice(0, -1)))
    .sort((a, b) => b.from_path.length - a.from_path.length)[0];
  return wild?.to_path ?? null;
}

/** Cleans a path someone typed: leading and trailing slash, lowercase, no spaces or query. */
export function cleanPath(input: string) {
  let p = input.trim().toLowerCase().replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '');
  p = p.replace(/[^a-z0-9/_*.-]+/g, '-').replace(/\/{2,}/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  if (!p.endsWith('/') && !p.endsWith('*') && !/\.[a-z0-9]+$/.test(p)) p += '/';
  return p;
}

/**
 * A new page that starts as a copy of another: same design and edits, its own address,
 * title, description and (optionally) headline. It's a draft until someone publishes it.
 */
export async function duplicatePage(site: BsSite, src: BsPage, o: { path: string; title: string; description?: string; headline?: string; by: string; rewrites?: { tag: string; from: string; to: string }[] }) {
  const origin = `https://${site.domains.find((d) => !d.startsWith('www.')) ?? site.domains[0]}`;
  let html = src.base_html;
  // The page's own address in its canonical tag, share tags and search markup.
  html = html.split(`${origin}${src.path}"`).join(`${origin}${o.path}"`);
  const $ = cheerio.load(html);
  $('title').text(o.title);
  const edits: Edit[] = [...src.edits];
  if (o.headline) {
    const h1 = $('#app h1').first();
    if (h1.length) {
      // Through the overlay, so the change survives the page script re-drawing the hero.
      const cur = norm(cheerio.load(renderPage(site, src, 'draft'))('#app h1').first().text());
      edits.push({ id: editId(), kind: 'text', tag: 'h1', from: cur, to: esc(o.headline), scope: 'page', at: new Date().toISOString(), by: o.by });
    }
  }
  // Claude's draft: copy rewritten block by block, as ordinary text edits people can undo.
  for (const r of o.rewrites ?? []) {
    if (!/^(h[1-6]|p|li)$/.test(r.tag) || !r.from || !r.to) continue;
    edits.push({ id: editId(), kind: 'text', tag: r.tag, from: norm(r.from), to: esc(r.to), scope: 'page', at: new Date().toISOString(), by: `${o.by} with Claude` });
  }
  const meta: Meta = { ...src.meta, title: o.title, ...(o.description ? { description: o.description } : {}) };
  const [pg] = await sql<BsPage[]>`
    insert into bs_pages (site_id, path, title, base_html, meta, live_meta, edits, live_edits, status, published_at, published_by)
    values (${site.id}, ${o.path}, ${o.title.split(' | ')[0]}, ${$.html()}, ${sql.json(meta as any)}, ${sql.json({} as any)},
            ${sql.json(edits as any)}, ${sql.json([] as any)}, 'draft', null, null)
    returning *`;
  return pg;
}

export async function getPage(id: number) {
  await ensureBodyShop();
  const [pg] = await sql<BsPage[]>`select * from bs_pages where id = ${id}`;
  return pg ?? null;
}

/** True when a page (or its site) has edits that visitors don't see yet. */
export function pageChanged(site: BsSite, page: BsPage) {
  return JSON.stringify(page.edits) !== JSON.stringify(page.live_edits)
    || JSON.stringify(page.meta) !== JSON.stringify(page.live_meta)
    || page.status === 'draft'
    || siteChanged(site);
}

/** True when the site's own changes (site-wide edits, Site Info) aren't live yet. */
export const siteChanged = (site: Pick<BsSite, 'edits' | 'live_edits' | 'info' | 'live_info'> & Partial<Pick<BsSite, 'announce' | 'live_announce'>>) =>
  JSON.stringify(site.edits) !== JSON.stringify(site.live_edits) || infoChanged(site.info, site.live_info)
  || JSON.stringify(site.announce ?? {}) !== JSON.stringify(site.live_announce ?? {});

/**
 * Publishes everything waiting on a site: every page's edits and search settings, new pages,
 * site-wide edits, Site Info and the announcement bar. Keeps a snapshot for history.
 */
export async function publishSite(siteId: number, userName: string, note = 'Published whole site') {
  const [site] = await sql<BsSite[]>`select * from bs_sites where id = ${siteId}`;
  if (!site) return;
  const pages = await sql<Pick<BsPage, 'id' | 'edits' | 'meta'>[]>`select id, edits, meta from bs_pages where site_id = ${site.id}`;
  await sql.begin(async (tx) => {
    await tx`update bs_pages set live_edits = edits, live_meta = meta, published_at = now(), published_by = ${userName},
      status = case when status = 'draft' then 'live' else status end
      where site_id = ${site.id} and (live_edits <> edits or live_meta <> meta or status = 'draft')`;
    await tx`update bs_sites set live_edits = edits, live_info = info, live_announce = announce, published_at = now(),
      publish_at = null, publish_by = null where id = ${site.id}`;
    await tx`insert into bs_publishes (site_id, page_id, snapshot, note, user_name)
      values (${site.id}, null, ${sql.json({ site: { edits: site.edits, info: site.info, announce: site.announce }, pages: pages.map((p) => ({ id: p.id, edits: p.edits, meta: p.meta })) } as any)}, ${note}, ${userName})`;
    await tx`update bs_requests set resolved_at = now(), resolved_by = ${userName} where site_id = ${site.id} and resolved_at is null`;
  });
  revalidateTag(`bs:${site.slug}`);
}

/** Runs scheduled publishes that are due. Called by the cron route and, as a backstop, by page views. */
export async function runDueSchedules() {
  await ensureBodyShop();
  const due = await sql<{ id: number; publish_by: string | null }[]>`select id, publish_by from bs_sites where publish_at is not null and publish_at <= now()`;
  for (const d of due) await publishSite(d.id, d.publish_by ? `${d.publish_by} (scheduled)` : 'Scheduled publish', 'Scheduled publish');
  return due.length;
}

let lastCheck = 0;
/** At most once a minute per server instance: publish anything whose scheduled time has passed. */
export function checkSchedulesSoon() {
  if (Date.now() - lastCheck < 60_000) return;
  lastCheck = Date.now();
  runDueSchedules().catch((e) => console.error('scheduled publish', e));
}

/** Admins can always publish; editors only when an admin has allowed it on the Team page. */
export async function canPublish(user: { id: number; role: string }) {
  if (user.role === 'admin') return true;
  await ensureBodyShop();
  const [u] = await sql<{ bs_publish: boolean }[]>`select bs_publish from users where id = ${user.id}`;
  return !!u?.bs_publish;
}

export const editId = () => Math.random().toString(36).slice(2, 10);
export { esc, escRe };
