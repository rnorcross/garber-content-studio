// Leads from the body shop sites' estimate and contact forms.
// The browser posts to the site's own /ws-lead (lib LEAD_JS); we keep a copy in bs_leads, put any
// estimate photos on Blob, and forward one JSON lead to the functions app (COLLISION_LEADS_URL).
// If forwarding fails the lead stays in bs_leads as "failed" and can be resent from the studio.
import { put } from '@vercel/blob';
import { sql } from './db';
import { hasBlob, saveLocal } from './storage';
import type { BsSite } from './bodyshop';

export const LEADS_URL = () => process.env.COLLISION_LEADS_URL || 'https://garber-functions.vercel.app/f/collision-leads';

const str = (v: unknown, n = 300) => (typeof v === 'string' ? v.trim().slice(0, n) : v == null ? '' : String(v).trim().slice(0, n));
const digits = (v: unknown) => str(v, 40).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const fmtPhone = (d: string) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);

const DRIVABLE: Record<string, string> = { yes: 'Yes, it drives', no: 'No, it needs a tow', unsure: 'Not sure' };
const PAYER: Record<string, string> = { filed: 'Insurance claim filed', notyet: 'Insurance, claim not filed yet', self: 'Paying myself' };
const PREF: Record<string, string> = { call: 'Phone call', text: 'Text message', email: 'Email' };

/** The lead the functions app receives. Field names are stable; add, don't rename. */
export type Lead = {
  source: 'body-shop-website';
  type: 'estimate' | 'contact';
  test: boolean;
  submittedAt: string;
  site: { slug: string; name: string; domain: string; phone: string };
  recipients: string[];
  customer: { firstName: string; lastName: string; fullName: string; email: string; phone: string; phoneDigits: string; preferredContact: string };
  vehicle?: { year: string; make: string; model: string; vin: string };
  damage?: { type: string; areas: string[]; drivable: string; photos: string[] };
  insurance?: { payer: string; carrier: string; claimNumber: string; rentalNeeded: string };
  appointment?: { mode: 'scheduled' | 'call-me'; requested: string; day: string; time: string; needsTow: boolean; afterHoursDropOff: boolean };
  message?: string;
  page: string;
  tracking: Record<string, string>;
  /** Everything above as readable lines, for an email body or a CRM note. */
  summary: string;
};

/** Turns what the form sent into a Lead. `raw` comes from LEAD_JS (see lib/bodyshop.ts). */
export function buildLead(site: BsSite, raw: any, photos: string[], test: boolean): Lead {
  const type: Lead['type'] = raw?.type === 'contact' ? 'contact' : 'estimate';
  const d = raw?.data ?? {};
  const first = str(d.first ?? d['given-name'], 80), last = str(d.last ?? d['family-name'], 80);
  const ph = digits(d.phone ?? d.tel);
  const domain = site.domains.find((x) => !x.startsWith('www.')) ?? site.domains[0] ?? '';
  const info = site.live_info ?? {};
  const lead: Lead = {
    source: 'body-shop-website', type, test,
    submittedAt: new Date().toISOString(),
    site: { slug: site.slug, name: info.name || site.name, domain, phone: info.phone || '' },
    recipients: (type === 'estimate' ? info.estimateEmails : info.leadEmails) ?? [],
    customer: {
      firstName: first, lastName: last, fullName: [first, last].filter(Boolean).join(' '),
      email: str(d.email, 200).toLowerCase(), phone: fmtPhone(ph), phoneDigits: ph,
      preferredContact: PREF[str(d.pref, 20)] || (type === 'contact' ? 'Any' : ''),
    },
    page: str(raw?.page, 500),
    tracking: Object.fromEntries(Object.entries(raw?.tracking ?? {}).slice(0, 15).map(([k, v]) => [str(k, 40), str(v, 300)])),
    summary: '',
  };
  if (type === 'estimate') {
    const x = raw?.extra ?? {};
    lead.vehicle = { year: str(d.year, 4), make: str(d.make, 40), model: str(d.model, 60), vin: str(d.vin, 17).toUpperCase() };
    lead.damage = {
      type: str(x.kindName || d.kind, 60),
      areas: (Array.isArray(x.zoneNames) ? x.zoneNames : Array.isArray(d.zones) ? d.zones : []).map((z: unknown) => str(z, 40)).slice(0, 20),
      drivable: DRIVABLE[str(d.drivable, 10)] || str(d.drivable, 40),
      photos,
    };
    lead.insurance = {
      payer: PAYER[str(d.payer, 10)] || str(d.payer, 40),
      carrier: d.carrier === 'Other' ? str(d.carrierName, 80) || 'Other' : str(d.carrier, 80),
      claimNumber: str(d.claim, 60),
      rentalNeeded: str(d.rental, 20),
    };
    const call = d.mode === 'call';
    lead.appointment = {
      mode: call ? 'call-me' : 'scheduled', requested: call ? 'Call me to schedule' : str(x.appt, 120),
      day: str(d.day, 40), time: str(d.time, 20), needsTow: !!d.tow, afterHoursDropOff: !!d.afterHours,
    };
  } else {
    lead.message = str(d.message, 5000);
  }
  lead.summary = summarize(lead);
  return lead;
}

function summarize(l: Lead) {
  const lines = [
    `${l.test ? '[TEST] ' : ''}${l.type === 'estimate' ? 'Estimate request' : 'Contact message'} · ${l.site.name}`,
    `Name: ${l.customer.fullName}`, `Phone: ${l.customer.phone}`, `Email: ${l.customer.email}`,
    l.customer.preferredContact && `Prefers: ${l.customer.preferredContact}`,
  ];
  if (l.type === 'estimate') {
    lines.push(
      `Vehicle: ${[l.vehicle!.year, l.vehicle!.make, l.vehicle!.model].filter(Boolean).join(' ')}${l.vehicle!.vin ? ` (VIN ${l.vehicle!.vin})` : ''}`,
      `Damage: ${[l.damage!.type, l.damage!.areas.join(', ')].filter(Boolean).join(' · ')}`,
      `Drivable: ${l.damage!.drivable}`,
      `Insurance: ${[l.insurance!.payer, l.insurance!.carrier, l.insurance!.claimNumber && `claim ${l.insurance!.claimNumber}`].filter(Boolean).join(' · ')}`,
      l.insurance!.rentalNeeded && `Rental needed: ${l.insurance!.rentalNeeded}`,
      `Appointment: ${l.appointment!.requested}${l.appointment!.needsTow ? ' · needs a tow' : ''}${l.appointment!.afterHoursDropOff ? ' · after-hours drop-off' : ''}`,
      l.damage!.photos.length ? `Photos (${l.damage!.photos.length}):\n${l.damage!.photos.join('\n')}` : 'Photos: none',
    );
  } else lines.push('', l.message || '');
  lines.push('', `From: ${l.page}`);
  return lines.filter((x): x is string => typeof x === 'string').join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Puts one estimate photo on Blob (or the local disk in development). Returns its public URL. */
export async function savePhoto(slug: string, file: File) {
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const name = `${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  const folder = `body-shop/${slug}/leads`;
  const data = Buffer.from(await file.arrayBuffer());
  if (!hasBlob()) return (await saveLocal(folder, name, data)).url;
  const r = await put(`${folder}/${name}`, data, { access: 'public', contentType: file.type || 'image/jpeg', addRandomSuffix: true });
  return r.url;
}

/** Sends a stored lead to the functions app and records the result. */
export async function forwardLead(id: number) {
  const [row] = await sql<{ payload: Lead; attempts: number }[]>`select payload, attempts from bs_leads where id = ${id} and status <> 'imported'`;
  if (!row) return false; // old WordPress entries are kept, never forwarded
  let ok = false, response = '';
  try {
    const r = await fetch(LEADS_URL(), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...row.payload, leadId: id }), signal: AbortSignal.timeout(12_000),
    });
    ok = r.ok;
    response = `${r.status} ${(await r.text()).slice(0, 500)}`;
  } catch (e) {
    response = `error: ${(e as Error).message}`.slice(0, 500);
  }
  await sql`update bs_leads set status = ${ok ? 'sent' : 'failed'}, response = ${response}, attempts = attempts + 1,
    sent_at = ${ok ? new Date() : null} where id = ${id}`;
  return ok;
}
