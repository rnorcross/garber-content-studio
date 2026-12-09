// Renders a 1200x630 Open Graph share card per page into /og/<slug>.jpg (cached by content hash).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const VERSION = 'v3';
const slugFor = route => route === '/' ? 'home' : route.replace(/^\/|\/$/g, '').replace(/\//g, '-');

function cardHtml({ cfg, origin, title, brandLogo, hero }) {
  const f = (fam, file, w) => `@font-face{font-family:'${fam}';font-weight:${w};src:url(${origin}/fonts/${file}) format('woff2')}`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${f('Work Sans', 'work-sans-latin-800-normal.woff2', 800)}${f('Poppins', 'poppins-latin-400-normal.woff2', 400)}${f('Poppins', 'poppins-latin-600-normal.woff2', 600)}
*{box-sizing:border-box}html,body{margin:0;width:1200px;height:630px;overflow:hidden}
.c{position:relative;width:1200px;height:630px;background:#002256 url(${origin}/img/${hero}.webp) center/cover;font-family:Poppins,sans-serif;color:#fff}
.c::before{content:'';position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,26,66,.96) 0%,rgba(0,34,86,.86) 58%,rgba(0,34,86,.6) 100%)}
.in{position:absolute;inset:0;padding:56px 64px;display:flex;flex-direction:column}
.logo{align-self:flex-start;background:#fff;border-radius:14px;padding:14px 22px}
.logo img{display:block;height:58px}
.mid{flex:1;display:flex;align-items:center;gap:48px}
.txt{flex:1;min-width:0}
.eb{font-size:22px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#7cc8ff;margin:0 0 14px}
h1{margin:0;font-family:'Work Sans',sans-serif;font-weight:800;font-size:${title.length > 44 ? 58 : 68}px;line-height:1.04;letter-spacing:-.01em}
.brand{flex:0 0 300px;background:#fff;border-radius:18px;padding:12px;box-shadow:0 18px 40px rgba(0,0,0,.3)}
.brand img{display:block;width:100%}
.foot{display:flex;align-items:center;gap:18px;font-size:22px;color:rgba(255,255,255,.92)}
.bar{width:6px;height:34px;border-radius:3px;background:#0085cf}
.dot{opacity:.5}
</style></head><body><div class="c"><div class="in">
<div class="logo"><img src="${origin}/img/${cfg.images.logo}.webp" alt=""></div>
<div class="mid"><div class="txt"><p class="eb">${cfg.name}</p><h1>${title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</h1></div>${brandLogo ? `<div class="brand"><img src="${origin}${brandLogo}" alt=""></div>` : ''}</div>
<div class="foot"><span class="bar"></span><span>${cfg.phone}</span><span class="dot">•</span><span>${cfg.street}, ${cfg.city}, ${cfg.region}</span><span class="dot">•</span><span>${cfg.credential === null ? (cfg.ogTag || 'All Makes & Models') : 'I-CAR Gold Class'}</span></div>
</div></div></body></html>`;
}

async function renderOg({ cfg, browser, origin, outDir, items, hero }) {
  const dir = path.join(outDir, 'og');
  fs.mkdirSync(dir, { recursive: true });
  const manPath = path.join(dir, 'manifest.json');
  const man = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : {};
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  let current = '';
  await page.route(u => u.pathname === '/__og', r => r.fulfill({ status: 200, contentType: 'text/html', body: current })); // same-origin so web fonts load
  let made = 0;
  for (const it of items) {
    const slug = slugFor(it.route);
    const file = path.join(dir, slug + '.jpg');
    const html = cardHtml({ cfg, origin, title: it.title, brandLogo: it.brandLogo, hero });
    const hash = crypto.createHash('md5').update(VERSION + html).digest('hex');
    if (man[slug] === hash && fs.existsSync(file)) continue;
    current = html;
    await page.goto(origin + '/__og?' + slug, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: file, type: 'jpeg', quality: 84 });
    man[slug] = hash; made++;
  }
  await page.close();
  fs.writeFileSync(manPath, JSON.stringify(man, null, 1));
  return made;
}
module.exports = { renderOg, slugFor };
