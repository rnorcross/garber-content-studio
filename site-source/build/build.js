// Builds the static Vercel site from the design's .dc.html files.
const fs = require('fs');
const path = require('path');
const { parseDocument } = require('htmlparser2');

// Usage: node build.js <site folder> <output folder>
//   <site folder> holds site.json and design/*.dc.html (e.g. ../midland)
//   <output folder> must already hold img/ (and video/ if the site hosts its own hero video)
const SITE_DIR = path.resolve(process.argv[2] || path.join(__dirname, '../midland'));
const CFG = JSON.parse(fs.readFileSync(path.join(SITE_DIR, 'site.json'), 'utf8'));
const SRC = path.join(SITE_DIR, 'design');
const OUT = path.resolve(process.argv[3] || path.join(SITE_DIR, 'out'));
const SITE = CFG.name;
const PLACE = CFG.city + ', ' + CFG.region;

const brands = CFG.brands;
const S = '/collision-repair-services/';
const routes = {
  'WP-Home': '/', 'WP-Estimate': '/request-estimate/', 'WP-About': CFG.aboutPath || '/about-garber-collision-center/',
  'WP-Services': S, 'WP-Bumper': S + 'bumper-repair/', 'WP-Dent': S + 'traditional-auto-dent-repair/',
  'WP-Fender': S + 'fender-repair/', 'WP-Painting': S + 'auto-painting/', 'WP-PDR': S + 'paintless-dent-repair/',
  'WP-Aluminum': S + 'aluminum-repair-services/', 'WP-Glass': S + 'auto-glass-repair/',
  'WP-Contact': '/contact-us/', 'WP-FAQ': '/frequently-asked-questions/', 'WP-Accident': '/in-a-car-accident/',
  'WP-InsClaims': '/insurance-claims/', 'WP-InsCompanies': '/insurance-companies/', 'WP-Rental': '/rental-vehicles/',
  'WP-Process': '/collision-repair-process/', 'WP-ReviewsPage': '/collision-repair-reviews/', 'WP-Brands': '/vehicle-brands-we-service/',
  'WP-EstimateThanks': '/request-estimate/confirmation/', 'WP-ContactThanks': '/contact-us/confirmation/',
  'WP-Article8Things': '/8-things-you-should-know-before-having-your-car-repaired/'
};
brands.forEach(b => { routes['WP-' + b] = S + b.toLowerCase() + '-collision-repair/'; });

function linkify(s) {
  return s.replace(/(WP-[A-Za-z-]+)\.dc\.html/g, (m, n) => routes[n] || m);
}

function toAst(node) {
  if (node.type === 'text') return node.data;
  if (node.type === 'comment') return null;
  if (node.type !== 'tag' && node.type !== 'script' && node.type !== 'style') return null;
  const o = { n: node.name, a: {} };
  for (const k in node.attribs) o.a[k] = node.attribs[k];
  const kids = (node.children || []).map(toAst).filter(x => x !== null);
  if (kids.length) o.c = kids;
  return o;
}
function find(node, pred) {
  if (pred(node)) return node;
  for (const c of node.children || []) { const r = find(c, pred); if (r) return r; }
  return null;
}
function findAll(node, pred, out = []) {
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findAll(c, pred, out);
  return out;
}

// Everything between the header and the footer goes in a <main> landmark (no styles: the layout is unchanged).
function wrapMain(nodes) {
  for (const n of nodes) {
    if (typeof n === 'string' || !n.c) continue;
    const isImp = (x, name) => typeof x !== 'string' && x.n === 'dc-import' && x.a.name === name;
    // The footer is a direct child, or sits alone in a spacer <div>.
    const holdsFooter = x => isImp(x, 'WP-Footer') || (typeof x !== 'string' && x.n === 'div' && (x.c || []).filter(k => typeof k !== 'string').length === 1 && (x.c || []).some(k => isImp(k, 'WP-Footer')));
    const h = n.c.findIndex(x => isImp(x, 'WP-Header')), f = n.c.findIndex(holdsFooter);
    if (h >= 0 && f > h) { n.c = [...n.c.slice(0, h + 1), { n: 'main', a: {}, c: n.c.slice(h + 1, f) }, ...n.c.slice(f)]; return true; }
    if (wrapMain(n.c)) return true;
  }
  return false;
}

const comps = {};
function load(name) {
  if (comps[name]) return comps[name];
  let src = fs.readFileSync(path.join(SRC, name + '.dc.html'), 'utf8');
  src = linkify(src);
  const doc = parseDocument(src, { lowerCaseAttributeNames: false, recognizeSelfClosing: true });
  const xdc = find(doc, n => n.name === 'x-dc');
  const helmet = find(xdc, n => n.name === 'helmet');
  const script = find(doc, n => n.name === 'script' && n.attribs && n.attribs['data-dc-script'] !== undefined);
  const titleEl = find(doc, n => n.name === 'title');
  const body = xdc.children.filter(c => c !== helmet);

  if (name === 'WP-Reviews') {
    // Live EmbedSocial widget instead of the preview cards.
    const grid = find(xdc, n => n.attribs && /embedsocial-reviews/.test(n.attribs.class || ''));
    // Placeholder cards shown until EmbedSocial's widget has loaded (removed by the loader script).
    grid.children = parseDocument('<div data-reviews-loading role="status" aria-label="Loading reviews" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;">' + '<div style="background:#fff;border:1px solid #e3e7ee;border-radius:10px;padding:22px 20px;display:flex;flex-direction:column;align-items:center;gap:12px;"><span style="width:56px;height:56px;border-radius:999px;background:#e3e7ee;"></span><span style="height:10px;width:50%;border-radius:6px;background:#e3e7ee;"></span><span style="height:9px;width:90%;border-radius:6px;background:#eef1f5;"></span><span style="height:9px;width:80%;border-radius:6px;background:#eef1f5;"></span><span style="height:9px;width:60%;border-radius:6px;background:#eef1f5;"></span></div>'.repeat(4) + '</div>').children;
    grid.children.forEach(c => { c.parent = grid; });
    grid.attribs.style = 'max-width: 1381px; width: 100%; margin: 0 auto; min-height: 320px;';
    // Wrap the widget in an element the page never re-renders, so the
    // reviews EmbedSocial injects survive later updates on the page.
    const keep = { type: 'tag', name: 'div', attribs: { 'data-dc-keep': '', style: 'width: 100%;' }, children: [grid], parent: grid.parent };
    grid.parent.children[grid.parent.children.indexOf(grid)] = keep;
    grid.parent = keep;
    const wrap = keep.parent;
    wrap.children = wrap.children.filter(c => !(c.attribs && c.attribs['aria-hidden'] === 'true' && c.name === 'div') && !(c.name === 'p' && /Live feed/.test(textOf(c))));
  }

  const imports = findAll(xdc, n => n.name === 'dc-import').map(n => n.attribs.name);
  const code = script ? script.children.map(c => c.data).join('') : 'class Component extends DCLogic { renderVals() { return {}; } }';
  const style = helmet ? findAll(helmet, n => n.name === 'style').map(s => s.children.map(c => c.data).join('')).join('\n') : '';
  const tplNodes = body.map(toAst).filter(x => x !== null && !(typeof x === 'string' && !x.trim()));
  if (!/<main[\s>]|role="main"/.test(src)) wrapMain(tplNodes); // a design with its own <main> keeps it
  tuneImages(tplNodes, name);
  comps[name] = {
    name, imports, code, style,
    title: titleEl ? textOf(titleEl) : name,
    tpl: tplNodes,
    heroTitle: (find(xdc, n => n.name === 'dc-import' && n.attribs.name === 'WP-Hero') || { attribs: {} }).attribs.title
  };
  return comps[name];
}
function textOf(n) { return (n.children || []).map(c => c.type === 'text' ? c.data : textOf(c)).join(''); }

function closure(name, seen = new Set()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  load(name).imports.forEach(i => closure(i, seen));
  return seen;
}

const css = `*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#ffffff}
img{max-width:100%}
a{color:#0085cf}
button{font:inherit}
#app{overflow-x:clip}
`;

function pageTitle(name, c) {
  if (name === 'WP-Home') return `${SITE} | Collision Repair in ${PLACE}`;
  let t = c.heroTitle;
  if (!t || t.includes('{{')) {
    const b = brands.find(x => 'WP-' + x === name);
    if (b) return `${b === 'RAM' ? 'Ram' : b} Collision Repair & Body Shop in ${PLACE} | ${CFG.shortName}`;
    t = c.title.replace(/ — current design$/, '');
  }
  if (name === 'WP-Estimate') t = 'Request Estimate';
  if (name === 'WP-About') t = 'About Us';
  if (name === 'WP-EstimateThanks') t = 'Estimate Request Received';
  if (name === 'WP-ContactThanks') t = 'Message Received';
  return `${t} | ${SITE}`;
}


const RT_VER = require('crypto').createHash('md5').update(fs.readFileSync(path.join(__dirname, 'runtime.js'))).digest('hex').slice(0, 8);
const HERO = CFG.images.hero;
const EAGER = new Set(['WP-Hero', 'WP-Header', 'WP-InfoBar']);
function tuneImages(nodes, comp) {
  for (const n of nodes) {
    if (typeof n === 'string') continue;
    if (n.n === 'video' && /_blob\//.test(n.a.src || '')) {
      // Hero video: start it after the page has loaded so it never slows the first paint.
      // One or more hero videos; with several, they play one after another (see the page script).
      n.a['data-src'] = (CFG.heroVideos || ['/video/header.mp4']).join(' ');
      delete n.a.src; delete n.a.autoplay;
      n.a.preload = 'none';
      n.a.style = (n.a.style || '') + ' opacity: 0; transition: opacity .8s ease;';
    }
    if (n.n === 'img') {
      if (EAGER.has(comp)) { if (comp === 'WP-Hero') n.a.fetchpriority = 'high'; }
      else { n.a.loading = 'lazy'; }
      n.a.decoding = 'async';
    }
    if (n.c) tuneImages(n.c, comp);
  }
}
const FONT_FILES = {
  'Work Sans': ['work-sans', [300, 400, 600, 800, 900]],
  'Poppins': ['poppins', [300, 400, 600, 700]],
  'Roboto': ['roboto', [100, 300, 400, 600, 700]],
  'Inter': ['inter', [400, 600, 700]]
};
const PRELOAD_FONTS = ['work-sans-latin-900-normal.woff2', 'poppins-latin-300-normal.woff2'];
fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });
for (const [fam, [pkg, ws]] of Object.entries(FONT_FILES)) for (const w of ws) {
  const f = `${pkg}-latin-${w}-normal.woff2`;
  fs.copyFileSync(path.join(__dirname, 'node_modules/@fontsource', pkg, 'files', f), path.join(OUT, 'fonts', f));
}
function fontCss(withInter) {
  return Object.entries(FONT_FILES).filter(([fam]) => withInter || fam !== 'Inter').map(([fam, [pkg, ws]]) => ws.map(w =>
    `@font-face{font-family:'${fam}';font-style:normal;font-weight:${w};font-display:swap;src:url(/fonts/${pkg}-latin-${w}-normal.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}`).join('\n')).join('\n');
}

const { seoHead } = require('./seo.js');
const FAQ = (() => {
  const src = fs.readFileSync(path.join(SRC, 'WP-ServiceList.dc.html'), 'utf8');
  const m = src.match(/sets\.faq = (\[[\s\S]*?\]);\n/);
  return (new Function('return ' + m[1]))();
})();
const BRAND_CONTENT = (() => {
  const src = fs.readFileSync(path.join(SRC, 'WP-Brand.dc.html'), 'utf8');
  return JSON.parse(src.match(/\/\*BC\*\/([\s\S]*?)\/\*\/BC\*\//)[1]);
})();
const OG_ITEMS = [];
const pages = Object.keys(routes);
for (const name of pages) {
  const c = load(name);
  const all = [...closure(name)];
  const usesReviews = all.includes('WP-Reviews');
  const defsJs = all.map(n => {
    const k = load(n);
    return `DC.def(${JSON.stringify(n)}, ${JSON.stringify(k.tpl)}, (function(){\n${k.code}\nreturn Component;\n})());`;
  }).join('\n');
  const styles = [...new Set(all.map(n => load(n).style).filter(Boolean))].join('\n');
  const title = pageTitle(name, c);
  const usesInter = all.includes('WP-Estimate') || name === 'WP-Contact' || all.includes('WP-Confirm');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<!-- Google Tag Manager -->
<script>(function(w,d,l,i){w[l]=w[l]||[];var on=0,ev=['pointerdown','touchstart','keydown','scroll','wheel','mousemove'];
function go(){if(on)return;on=1;w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});
var f=d.getElementsByTagName('script')[0],j=d.createElement('script');j.async=true;
j.src='https://www.googletagmanager.com/gtm.js?id='+i;f.parentNode.insertBefore(j,f);}
/* Tags wait for the visitor's first scroll, tap, key or mouse move, or 8s after the page has loaded.
   Visits from an ad or campaign link load them straight away. */
if(/[?&](gclid|gbraid|wbraid|gad_source|dclid|fbclid|msclkid|utm_[a-z]+)=/.test(location.search)){go();return;}
ev.forEach(function(t){w.addEventListener(t,go,{once:true,passive:true,capture:true});});
function later(){setTimeout(go,8000);}
if(d.readyState==='complete')later();else w.addEventListener('load',later);
})(window,document,'dataLayer','${CFG.gtm}');</script>
<!-- End Google Tag Manager -->
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${seoHead({ cfg: CFG, name, route: routes[name], title, heroImg: HERO, faq: FAQ, routes, brandContent: BRAND_CONTENT })}
<link rel="icon" href="/favicon.webp" type="image/webp">
${name === 'WP-ReviewsPage' ? '<link rel="preconnect" href="https://embedsocial.com">\n' : ''}<!--LCP-->
${PRELOAD_FONTS.map(f => `<link rel="preload" href="/fonts/${f}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<style>
${fontCss(usesInter)}
${styles}
${css}
</style>
<script src="/js/morphdom.min.js" defer></script>
<script src="/js/runtime.js?v=${RT_VER}" defer></script>
</head>
<body>
<!-- Google Tag Manager (noscript) -->
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${CFG.gtm}"
height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<!-- End Google Tag Manager (noscript) -->
<div id="app"><!--SSR--></div>
<script type="text/dc-defs" id="dc-defs"${/Thanks$/.test(name) ? ' data-eager' : ''}>
${defsJs.replace(/<\/script/gi, '<\\/script')}
DC.mount(${JSON.stringify(name)}, document.getElementById('app'));
</script>
<script>
(function () {
  function start() {
    var vids = document.querySelectorAll('video[data-src]');
    if (!vids.length) return;
    var c = navigator.connection;
    if ((c && (c.saveData || /2g/.test(c.effectiveType || ''))) || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    vids.forEach(function (v) {
      var list = v.getAttribute('data-src').split(' '), i = 0;
      v.muted = true; v.defaultMuted = true; v.playsInline = true; v.loop = list.length < 2;
      v.addEventListener('playing', function () { v.style.opacity = '1'; }, { once: true });
      function go() { v.src = list[i % list.length]; var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      if (list.length > 1) { v.addEventListener('ended', function () { i++; go(); }); v.addEventListener('error', function () { if (i < list.length * 2) { i++; go(); } }); }
      go();
    });
  }
  function later() { setTimeout(function () { ('requestIdleCallback' in window) ? requestIdleCallback(start, { timeout: 2000 }) : start(); }, 1500); }
  if (document.readyState === 'complete') later(); else window.addEventListener('load', later);
})();
</script>
${usesReviews ? `<script>
(function () {
  function done() { var ph = document.querySelector('[data-reviews-loading]'); if (ph) ph.remove(); }
  function load() {
    if (document.getElementById('EmbedSocialReviewsScript')) return;
    var el = document.querySelector('.embedsocial-reviews');
    if (el && 'MutationObserver' in window) {
      var mo = new MutationObserver(function () {
        var f = el.querySelector('iframe'); if (!f) return;
        mo.disconnect(); f.addEventListener('load', done); setTimeout(done, 4000);
      });
      mo.observe(el, { childList: true, subtree: true });
    }
    var js = document.createElement('script'); js.id = 'EmbedSocialReviewsScript';
    js.src = 'https://embedsocial.com/embedscript/ri.js'; document.head.appendChild(js);
  }
  function watch() {
    var el = document.querySelector('.embedsocial-reviews');
    // On the reviews page the widget is the page, so fetch it straight away.
    if (${name === 'WP-ReviewsPage'}) { load(); return; }
    if (!el || !('IntersectionObserver' in window)) { window.addEventListener('load', function () { setTimeout(load, 3000); }); return; }
    var io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); load(); } }, { rootMargin: '1500px 0px' });
    io.observe(el);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
})();
</script>` : ''}
</body>
</html>
`;
  const dir = path.join(OUT, routes[name]);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
}
fs.mkdirSync(path.join(OUT, 'js'), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'runtime.js'), path.join(OUT, 'js/runtime.js'));
fs.copyFileSync(path.join(__dirname, 'node_modules/morphdom/dist/morphdom-umd.min.js'), path.join(OUT, 'js/morphdom.min.js'));
const sizeOf = require('image-size');
const DIMS = {};
for (const f of fs.readdirSync(path.join(OUT, 'img'))) {
  if (/-800\.webp$/.test(f)) continue;
  const d = sizeOf(path.join(OUT, 'img', f));
  DIMS['/img/' + f] = [d.width, d.height];
}
// Pre-render every page in a headless browser so the HTML arrives fully rendered.
(async () => {
  const sharp = require('sharp');
  for (const [src, [w]] of Object.entries(DIMS)) if (w > 900) {
    const out = path.join(OUT, src.replace('.webp', '-800.webp'));
    if (!fs.existsSync(out)) await sharp(path.join(OUT, src)).resize({ width: 800 }).webp({ quality: 72 }).toFile(out);
  }
  const { chromium } = require('playwright-core');
  const server = require('child_process').spawn(process.execPath, [path.join(__dirname, 'serve.js'), OUT, '8099'], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 600));
  const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route(/^https?:\/\/(?!localhost)/, r => r.abort());
  for (const name of pages) {
    const file = path.join(OUT, routes[name], 'index.html');
    await page.goto('http://localhost:8099' + routes[name] + '?prerender', { waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('app').children.length > 0);
    OG_ITEMS.push(await page.evaluate(({ route, brand, estTitle }) => {
      const h1 = document.querySelector('#app h1');
      const logo = brand ? document.querySelector('#app img[alt="' + brand + '"]') : null;
      return { route, title: route === '/request-estimate/' ? estTitle : /confirmation/.test(route) ? estTitle : (h1 ? h1.textContent : document.title.split(' | ')[0]).replace(/\s+/g, ' ').trim(), brandLogo: logo ? logo.getAttribute('src') : null };
    }, { route: routes[name], estTitle: CFG.estimateTitle || 'Request a Free Collision Repair Estimate', brand: (brands.find(x => 'WP-' + x === name) || null) }));
    // Mark images that sit in the first screen (desktop or phone) as eager; the biggest gets high priority.
    const firstScreen = async (w, h) => {
      await page.setViewportSize({ width: w, height: h });
      return page.evaluate(() => [...document.querySelectorAll('#app img')].map((im, i) => {
        const r = im.getBoundingClientRect();
        return { i, top: r.top + scrollY, area: r.width * r.height };
      }).filter(x => x.top < innerHeight && x.area > 0));
    };
    const a = await firstScreen(412, 823), b = await firstScreen(1440, 900);
    await page.setViewportSize({ width: 1440, height: 900 });
    const above = new Set([...a, ...b].map(x => x.i));
    const lcp = [...a].sort((x, y) => y.area - x.area)[0];
    // Widest each image is shown on a desktop screen (1440 and 1920 wide).
    const shown = () => page.evaluate(() => [...document.querySelectorAll('#app img')].map(im => im.getBoundingClientRect().width));
    const w1 = await shown();
    await page.setViewportSize({ width: 1920, height: 1000 });
    const w2 = await shown();
    await page.setViewportSize({ width: 1440, height: 900 });
    const widths = w1.map((w, i) => Math.max(w, w2[i] || 0));
    const inner = await page.evaluate(({ above, lcp, dims, widths }) => {
      const imgs = [...document.querySelectorAll('#app img')];
      imgs.forEach((im, i) => {
        const src = im.getAttribute('src') || '';
        const d = dims[src];
        if (d && !im.hasAttribute('width')) { im.setAttribute('width', d[0]); im.setAttribute('height', d[1]); if (!im.style.height) im.style.height = 'auto'; }
        if (above.includes(i)) im.removeAttribute('loading'); else im.setAttribute('loading', 'lazy');
        if (i === lcp) {
          im.setAttribute('fetchpriority', 'high');
          if (d && d[0] > 900) { const id = src.match(/img\/([0-9a-f]+)/)[1]; im.setAttribute('srcset', `/img/${id}-800.webp 800w, ${src} ${d[0]}w`); im.setAttribute('sizes', '100vw'); }
        } else {
          im.removeAttribute('fetchpriority');
          // Other large photos: offer the 800px file wherever the photo is shown at 800px or less.
          const wide = widths[i];
          if (d && d[0] > 900 && wide > 0 && wide <= 800 && !im.hasAttribute('srcset')) {
            const id = src.match(/img\/([0-9a-f]+)/)[1];
            im.setAttribute('srcset', `/img/${id}-800.webp 800w, ${src} ${d[0]}w`);
            im.setAttribute('sizes', `(min-width: 900px) ${Math.ceil(wide)}px, 100vw`);
          }
        }
      });
      return document.getElementById('app').innerHTML;
    }, { above: [...above], lcp: lcp ? lcp.i : -1, dims: DIMS, widths });
    let htmlNow = fs.readFileSync(file, 'utf8').replace('<!--SSR-->', () => inner);
    const m = inner.match(/<img[^>]*fetchpriority="high"[^>]*>/);
    if (m) {
      const src = m[0].match(/src="([^"]+)"/)[1];
      const ss = (m[0].match(/srcset="([^"]+)"/) || [])[1];
      htmlNow = htmlNow.replace('<!--LCP-->', `<link rel="preload" as="image" href="${src}" fetchpriority="high"${ss ? ` imagesrcset="${ss}" imagesizes="100vw"` : ''}>`);
    } else htmlNow = htmlNow.replace('<!--LCP-->', '');
    fs.writeFileSync(file, htmlNow);
  }
  const { renderOg } = require('./og.js');
  const ogMade = await renderOg({ cfg: CFG, browser, origin: 'http://localhost:8099', outDir: OUT, hero: HERO, items: OG_ITEMS });
  await browser.close();
  server.kill();
  console.log('built and pre-rendered', pages.length, 'pages;', ogMade, 'share images rendered');
})();
