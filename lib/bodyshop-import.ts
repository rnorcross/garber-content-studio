// Bringing old leads over from a body shop's WordPress site (Gravity Forms "Export Entries" CSVs).
// Each entry becomes a bs_leads row with status "imported" (never forwarded), dated when it was
// submitted, with every original column kept. Entries already imported are skipped.
import { sql } from './db';
import type { BsSite } from './bodyshop';

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = '', q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

const SYSTEM = /^(Created By \(User Id\)|Date Updated|Transaction Id|Payment Amount|Payment Date|Payment Status|Post Id|User Agent|User IP|Submission Speed \(ms\))$/;
const digits = (v = '') => v.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const fmtPhone = (d: string) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);

/** Gravity Forms writes "2025-07-18 14:22:10" in the site's time zone (Eastern for every shop). */
function entryDate(v: string) {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const guess = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  // Offset of America/Detroit at that moment (EST/EDT), so the stored time is right.
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', timeZoneName: 'shortOffset' }).formatToParts(guess).find((x) => x.type === 'timeZoneName')?.value ?? 'GMT-5';
  const off = Number(tz.replace('GMT', '') || -5);
  return new Date(guess.getTime() - off * 3600_000);
}

export type ImportForm = { id: number; title: string; csv: string };

/** Turns one CSV row into a lead payload. Known columns are mapped; every column is kept in `answers`. */
function rowToLead(site: BsSite, form: ImportForm, header: string[], row: string[]) {
  const answers: { label: string; value: string }[] = [];
  const get = (re: RegExp) => { const i = header.findIndex((h) => re.test(h)); return i >= 0 ? (row[i] ?? '').trim() : ''; };
  header.forEach((h, i) => {
    const v = (row[i] ?? '').trim();
    if (!v || SYSTEM.test(h)) return;
    answers.push({ label: h || `Field ${i + 1}`, value: v });
  });
  // Some forms split the name (Name (First) / Name (Last)); others have one "Name" field.
  let first = get(/^Name \(First\)$/), last = get(/^Name \(Last\)$/);
  if (!first && !last) {
    const whole = get(/^(Full )?Name$/i).replace(/\s+/g, ' ');
    const sp = whole.indexOf(' ');
    first = sp > 0 ? whole.slice(0, sp) : whole;
    last = sp > 0 ? whole.slice(sp + 1) : '';
  }
  const ph = digits(get(/^Phone/i));
  const estimate = !/contact/i.test(form.title);
  // Vehicle fields: "Vehicle", or Year + Make + the per-make "<Make> Model" columns some forms use.
  const vehicle = header.map((h, i) => (/vehicle|year|^make$|model/i.test(h) ? (row[i] ?? '').trim() : ''))
    // Unanswered dropdowns ("Select Vehicle Year") and the "Other" choice say nothing about the vehicle.
    .filter((v) => v && !/^(select |please select|other$)/i.test(v)).join(' ');
  const message = get(/message|comment|describe|repairs? needed/i);
  const claim = get(/claim/i);
  const submitted = entryDate(get(/^Entry Date$/));
  const lines = [
    `From WordPress · ${form.title} · ${site.name}`,
    `Name: ${[first, last].filter(Boolean).join(' ')}`, `Phone: ${fmtPhone(ph)}`, `Email: ${get(/email/i)}`,
    vehicle && `Vehicle: ${vehicle}`, claim && `Claim #: ${claim}`,
    ...answers.filter((a) => !/^(Name|Email|Phone|Entry Id|Entry Date|Source Url|Make$)|vehicle|year|model|message|repairs? needed|claim/i.test(a.label)).map((a) => `${a.label}: ${a.value}`),
    message && `\n${message}`,
    `\nSubmitted: ${get(/^Entry Date$/)} (Eastern time) · Gravity Forms entry ${get(/^Entry Id$/)}`,
    get(/^Source Url$/) && `From: ${get(/^Source Url$/)}`,
  ].filter((x): x is string => !!x);
  return {
    entryId: get(/^Entry Id$/),
    submitted,
    type: estimate ? 'estimate' : 'contact',
    payload: {
      source: 'wordpress-import', type: estimate ? 'estimate' : 'contact', test: false,
      submittedAt: (submitted ?? new Date()).toISOString(),
      site: { slug: site.slug, name: site.name, domain: site.domains[0] ?? '', phone: site.live_info?.phone ?? '' },
      recipients: [],
      customer: { firstName: first, lastName: last, fullName: [first, last].filter(Boolean).join(' '), email: get(/email/i).toLowerCase(), phone: fmtPhone(ph), phoneDigits: ph, preferredContact: '' },
      ...(estimate ? { vehicle: { year: '', make: '', model: vehicle, vin: '' } } : {}),
      message: message || undefined,
      page: get(/^Source Url$/),
      tracking: {},
      wordpress: { form: form.title, formId: form.id, entryId: get(/^Entry Id$/), answers },
      summary: lines.join('\n'),
    },
  };
}

/** Imports Gravity Forms CSVs for a site. Returns counts per form. */
export async function importWordPress(site: BsSite, forms: ImportForm[], by: string) {
  const out: { form: string; rows: number; imported: number; skipped: number }[] = [];
  for (const form of forms) {
    const rows = parseCsv(form.csv);
    const header = rows.shift() ?? [];
    let imported = 0, skipped = 0;
    for (const r of rows) {
      const l = rowToLead(site, form, header, r);
      if (!l.entryId || (!l.payload.customer.phoneDigits && !l.payload.customer.email && !l.payload.customer.fullName)) { skipped++; continue; }
      const ref = `gf:${form.id}:${l.entryId}`;
      const res = await sql`
        insert into bs_leads (site_id, kind, test, payload, status, response, created_at, source_ref)
        values (${site.id}, ${l.type}, false, ${sql.json(l.payload as any)}, 'imported', ${'Imported from WordPress by ' + by},
                ${l.submitted ?? new Date()}, ${ref})
        on conflict (site_id, source_ref) where source_ref is not null do nothing`;
      if (res.count) imported++; else skipped++;
    }
    // Keep the original file once (running the same export again doesn't store a second copy).
    const name = `${site.slug}-gravity-forms-${form.id}-${form.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${new Date().toISOString().slice(0, 10)}.csv`;
    await sql`insert into bs_lead_exports (site_id, filename, form_title, csv, rows, created_by)
      select ${site.id}, ${name}, ${form.title}, ${form.csv}, ${rows.length}, ${by}
      where not exists (select 1 from bs_lead_exports where site_id = ${site.id} and md5(csv) = md5(${form.csv}))`;
    out.push({ form: form.title, rows: rows.length, imported, skipped });
  }
  return out;
}
