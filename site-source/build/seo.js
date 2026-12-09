// SEO head tags + schema.org JSON-LD for every page.
// Canonical URLs point at the production domain so the Vercel copy never competes with it.
let CFG, BASE, NAME, BIZ, PHONE, SOCIAL, MAP, AREA, BRANDS, STATE, AREA_NAME, HOURS;
const brandFile = b => 'WP-' + b.replace(/[^A-Za-z]/g, '');
const SAG = 'Garber Collision Center of Saginaw';
// The descriptions below are written for the first shop; loc() turns them into this shop's.
function loc(t) {
  return t.split(SAG).join(CFG.name).split('5895 State St').join(CFG.street).split('Saginaw, MI 48603').join(`${CFG.city}, ${CFG.region} ${CFG.zip}`)
    .split('(989) 474-3816').join(CFG.phone).split('Saginaw, MI').join(`${CFG.city}, ${CFG.region}`).split('Saginaw').join(CFG.city)
    .split('Great Lakes Bay Region').join(AREA_NAME).split('Michigan').join(STATE).split('7:30am–5:30pm').join(HOURS.label);
}
function setup(cfg) {
  CFG = cfg; BASE = 'https://' + cfg.domain; NAME = cfg.name; BIZ = BASE + '/#business';
  PHONE = '+1-' + cfg.phone.replace(/\D/g, '').replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3');
  SOCIAL = cfg.social; MAP = cfg.mapUrl; BRANDS = cfg.brands;
  // Optional per shop; the defaults are the Michigan shops' values.
  STATE = cfg.stateName || 'Michigan'; AREA_NAME = cfg.areaName || 'Great Lakes Bay Region';
  HOURS = Object.assign({ opens: '07:30', closes: '17:30', label: '7:30am–5:30pm' }, cfg.hours || {});
  AREA = cfg.area.map(name => ({ '@type': 'City', name, containedInPlace: { '@type': 'State', name: STATE } }))
    .concat([{ '@type': 'AdministrativeArea', name: cfg.county }, { '@type': 'Place', name: AREA_NAME + ', ' + STATE }]);
  for (const b of BRANDS) {
    const n = b === 'RAM' ? 'Ram' : b;
    DESC[brandFile(b)] = `${n} body shop in ${cfg.city}, ${cfg.region}. ${cfg.gmBrands.includes(b) ? 'GM certified and I-CAR Gold Class' : 'I-CAR Gold Class certified'} ${n} collision repair with OEM parts and a written lifetime warranty. Free estimates.`;
  }
}

// route name -> [service name, serviceType, description]
const SERVICES = {
  'WP-Bumper': ['Bumper Repair', 'Bumper repair and replacement', 'Bumper repair and replacement in Saginaw, MI by I-CAR Gold Class certified technicians using OEM parts, backed by a written lifetime warranty.'],
  'WP-Dent': ['Traditional Auto Dent Repair', 'Auto body dent repair', 'Traditional dent repair in Saginaw, MI for deep dents and stretched metal, with factory-matched refinishing and a written lifetime warranty.'],
  'WP-Fender': ['Fender Repair', 'Fender repair', 'Fender repair in Saginaw, MI for aluminum, steel and carbon fiber fenders, restored to pre-accident condition by certified technicians.'],
  'WP-Painting': ['Auto Painting', 'Auto body painting and refinishing', 'Auto painting in Saginaw, MI with factory-matched color, from scratches and chips to full panel refinishing. Free estimates.'],
  'WP-PDR': ['Paintless Dent Repair', 'Paintless dent repair', 'Paintless dent repair (PDR) in Saginaw, MI for door dings, minor dents and hail damage while keeping your original factory paint.'],
  'WP-Aluminum': ['Aluminum Repair', 'Aluminum body repair', 'I-CAR Gold Class certified aluminum body repair in Saginaw, MI with a dedicated aluminum repair area and OEM repair procedures.'],
  'WP-Glass': ['Auto Glass Repair', 'Auto glass and windshield repair', 'Auto glass and windshield repair in Saginaw, MI. Chips, cracks and replacements handled by an I-CAR Gold Class certified shop.']
};
const DESC = {
  'WP-Home': 'I-CAR Gold Class certified auto body shop in Saginaw, MI. Collision repair, dent and paint work on all makes, insurance help and rentals. Call (989) 474-3816.',
  'WP-Estimate': 'Request a free collision repair estimate from Garber Collision Center of Saginaw. Tell us about your vehicle and pick a drop-off day and time online.',
  'WP-About': 'Garber Collision Center of Saginaw is an I-CAR Gold Class certified body shop at 5895 State St, backed by over a century of Garber automotive experience.',
  'WP-Services': 'Collision repair services in Saginaw, MI: bumper, fender and dent repair, paintless dent repair, auto painting, aluminum and auto glass repair.',
  'WP-Contact': 'Contact Garber Collision Center of Saginaw at 5895 State St, Saginaw, MI 48603. Call (989) 474-3816. Open Monday–Friday 7:30am–5:30pm.',
  'WP-FAQ': 'Answers to common collision repair questions: rentals, insurance claims, OEM parts, our lifetime warranty, repair times and estimates in Saginaw, MI.',
  'WP-Accident': 'Been in a car accident in Saginaw? Here is what to do next, and how Garber Collision Center of Saginaw handles your insurance claim and repairs.',
  'WP-InsClaims': 'Garber Collision Center of Saginaw works directly with your insurance provider, with on-site claims help, certified repairs and rental assistance.',
  'WP-InsCompanies': 'We work with all major insurance companies. You choose your body shop, so bring your vehicle to Garber Collision Center of Saginaw.',
  'WP-Rental': 'Need a rental while your car is repaired? Garber Collision Center of Saginaw arranges rental vehicles and helps with insurance reimbursement.',
  'WP-Process': 'Our six-step collision repair process in Saginaw, MI: estimate, insurance approval, parts, certified repair, quality inspection and pickup.',
  'WP-ReviewsPage': 'Read reviews of Garber Collision Center of Saginaw, one of the highest-rated body shops in the Great Lakes Bay Region.',
  'WP-Article8Things': 'Eight things to know before getting your car repaired after an accident: your right to choose a body shop, estimates, Michigan no-fault insurance, warranties and more.',
  'WP-Brands': 'Collision repair for every major make in Saginaw, MI, including Chevrolet, GMC, Buick, Cadillac, Ford, Toyota, Honda, Jeep, RAM and more.'
};
for (const [k, v] of Object.entries(SERVICES)) DESC[k] = v[2];
const PAGE_TYPE = { 'WP-FAQ': ['WebPage', 'FAQPage'], 'WP-Contact': 'ContactPage', 'WP-About': 'AboutPage' };

function business(img) {
  return {
    '@type': 'AutoBodyShop',
    '@id': BIZ,
    name: NAME,
    url: BASE + '/',
    logo: BASE + '/img/' + CFG.images.logo + '.webp',
    image: img,
    description: `I-CAR Gold Class certified collision repair and auto body shop in ${CFG.city}, ${STATE}, serving the ${AREA_NAME}.`,
    telephone: PHONE,
    address: { '@type': 'PostalAddress', streetAddress: CFG.street, addressLocality: CFG.city, addressRegion: CFG.region, postalCode: CFG.zip, addressCountry: 'US' },
    geo: { '@type': 'GeoCoordinates', latitude: CFG.geo[0], longitude: CFG.geo[1] },
    hasMap: MAP,
    sameAs: [MAP, ...SOCIAL],
    openingHoursSpecification: [{ '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: HOURS.opens, closes: HOURS.closes }],
    areaServed: AREA,
    hasCredential: { '@type': 'EducationalOccupationalCredential', name: 'I-CAR Gold Class', credentialCategory: 'certification', recognizedBy: { '@type': 'Organization', name: 'I-CAR', url: 'https://www.i-car.com' } },
    knowsAbout: ['Collision repair', 'Auto body repair', 'Paintless dent repair', 'Auto painting', 'Aluminum body repair', 'Auto glass repair', 'Insurance claims'],
    parentOrganization: { '@type': 'Organization', name: 'Garber Automotive Group', url: 'https://www.garberauto.com' },
    potentialAction: { '@type': 'ReserveAction', name: 'Request an estimate', target: BASE + '/request-estimate/' },
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Collision repair services',
      itemListElement: Object.values(SERVICES).map(([n, t]) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: n, serviceType: t } }))
    }
  };
}

function esc(s) { return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

// faq: [[question, answer], ...] for the FAQ page
function seoHead({ cfg, name, route, title, heroImg, faq, routes, brandContent }) {
  if (CFG !== cfg) setup(cfg);
  const url = BASE + route;
  const desc = (CFG.descriptions && CFG.descriptions[name]) || loc(DESC[name] || DESC['WP-Home']);
  const img = BASE + '/img/' + heroImg + '.webp';
  const ogImg = BASE + '/og/' + require('./og.js').slugFor(route) + '.jpg';
  const crumbs = [{ name: 'Home', url: BASE + '/' }];
  const brand = BRANDS.find(b => brandFile(b) === name);
  const pageName = title.split(' | ')[0];
  const bc = brand && brandContent ? brandContent[brand.toLowerCase()] : null;
  const pageFaq = name === 'WP-FAQ' ? faq : bc ? bc.faq : null;
  if (SERVICES[name]) crumbs.push({ name: 'Services', url: BASE + routes['WP-Services'] });
  if (brand) crumbs.push({ name: 'Vehicle Brands We Service', url: BASE + routes['WP-Brands'] });
  if (name !== 'WP-Home') crumbs.push({ name: pageName, url });

  const graph = [
    business(img),
    { '@type': 'WebSite', '@id': BASE + '/#website', url: BASE + '/', name: NAME, publisher: { '@id': BIZ }, inLanguage: 'en-US' },
    {
      '@type': bc ? ['WebPage', 'FAQPage'] : (PAGE_TYPE[name] || 'WebPage'), '@id': url + '#webpage', url, name: title, description: desc,
      isPartOf: { '@id': BASE + '/#website' }, about: { '@id': BIZ }, inLanguage: 'en-US', primaryImageOfPage: { '@type': 'ImageObject', url: ogImg, width: 1200, height: 630 },
      ...(crumbs.length > 1 ? { breadcrumb: { '@id': url + '#breadcrumb' } } : {}),
      ...(pageFaq ? { mainEntity: pageFaq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) } : {})
    }
  ];
  if (name === 'WP-Article8Things') graph.push({
    '@type': 'BlogPosting', '@id': url + '#article', headline: pageName, description: desc,
    image: { '@type': 'ImageObject', url: BASE + '/img/37d051aba4916a4bac8a3d271abbe784.webp', width: 960, height: 549 },
    datePublished: '2025-07-18T16:57:22+00:00', dateModified: '2025-07-18T16:57:22+00:00', inLanguage: 'en-US',
    author: { '@id': BIZ }, publisher: { '@id': BIZ }, mainEntityOfPage: { '@id': url + '#webpage' }, isPartOf: { '@id': BASE + '/#website' }
  });
  if (crumbs.length > 1) graph.push({ '@type': 'BreadcrumbList', '@id': url + '#breadcrumb', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.url })) });
  if (SERVICES[name] || brand) {
    const [sn, st] = SERVICES[name] || [`${brand === 'RAM' ? 'Ram' : brand} Collision Repair`, 'Auto body and collision repair'];
    graph.push({
      '@type': 'Service', '@id': url + '#service', name: sn, serviceType: st, description: desc, url,
      provider: { '@id': BIZ }, areaServed: AREA, mainEntityOfPage: { '@id': url + '#webpage' },
      ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {})
    });
  }
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
  return `${/\/confirmation\/$/.test(route) ? '<meta name="robots" content="noindex, follow">\n' : ''}<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImg}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:alt" content="${esc(pageName)} – ${NAME}">
<meta name="twitter:image" content="${ogImg}">
<meta name="twitter:card" content="summary_large_image">
<meta name="geo.region" content="US-${CFG.region}">
<meta name="geo.placename" content="${CFG.city}">
<meta name="geo.position" content="${CFG.geo[0]};${CFG.geo[1]}">
<script type="application/ld+json">${json}</script>`;
}

module.exports = { seoHead };
