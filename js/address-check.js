// Survey names and the address check. Uses New Jersey's free address service, the same one as the job intake form.
// It is only ever a hint: with no signal, outside NJ, or if the service is down, a survey starts just the same.
import { compareStreets, parseStreet, townKey, unitOf, zipOf } from './address.js';

const NJ = 'https://geo.nj.gov/arcgis/rest/services/Tasks/NJ_Geocode/GeocodeServer';
const MIN_SCORE = 85;

// ---------------- Survey name: "Site - address", or just the address ----------------
export function joinName(site, address) {
  return [site, address].map((s) => String(s || '').trim()).filter(Boolean).join(' - ');
}
// The survey only stores its name, so the two parts are read back from it. Joining them again gives the same name.
export function splitName(name) {
  const n = String(name || '').trim();
  const m = n.match(/^(.+?) - (\d.*)$/);
  if (m) return { site: m[1], address: m[2] };
  return /^\d+(?:-\d+)?[a-z]?\s/i.test(n) ? { site: '', address: n } : { site: n, address: '' };
}

// ---------------- Check ----------------
const oneLine = (street, city, zip) => `${street}, ${city} NJ${zip ? `, ${zip}` : ''}`;
const isBuilding = (a) => /^(PointAddress|Subaddress)$/.test(a.Addr_type);
const isRange = (a) => /^StreetAddress/.test(a.Addr_type);

// candidates: what the service returned for the typed address.
// -> { status: 'found' | 'street' | 'missing', differs, suggestion }
export function judge(address, candidates) {
  const good = (candidates || []).filter((c) => c.score >= MIN_SCORE).map((c) => ({ ...(c.attributes || {}), line: c.address }));
  const a = good.find(isBuilding) || good.find(isRange);
  if (!a) return { status: good.some((x) => x.Addr_type === 'StreetName') ? 'street' : 'missing' };
  let street = a.StAddr || String(a.line).split(',')[0];
  const loose = !address.includes(',');
  const typed = parseStreet(address, loose);
  const right = parseStreet(street);
  // The service answers "34-38 Industrial Way" with one number. Keep the range that was typed.
  const range = address.trim().match(/^\d+\s*-\s*\d+(?=\s)/);
  if (range && typed && typed.to > typed.from) street = street.replace(/^\S+/, range[0].replace(/\s/g, ''));
  const rest = ` ${townKey(loose ? address : address.replace(/^[^,]*,/, ''))} `;
  const townOk = [a.City, a.Zone].some((t) => t && rest.includes(` ${townKey(t)} `));
  const same = compareStreets(typed, right) === 'same' && typed.suffix === right.suffix;
  const unit = unitOf(address);
  return {
    status: 'found',
    differs: !(same && townOk && zipOf(address) === (a.Postal || '')),
    suggestion: oneLine(unit ? `${street} ${unit}` : street, a.City || a.Zone || '', a.Postal),
  };
}

export function hintFor(c) {
  if (c.status === 'found') return c.differs ? { tone: 'ask', text: `Did you mean ${c.suggestion}?`, use: c.suggestion } : { tone: 'ok', text: '✓ Address found' };
  if (c.status === 'street') return { tone: 'warn', text: 'The street exists, but not that number. Double-check it. You can still start.' };
  if (c.status === 'missing') return { tone: 'warn', text: "Couldn't find this address. Check the spelling, and add the town and ZIP. You can still start." };
  if (c.status === 'outside') return { tone: 'none', text: 'Only New Jersey addresses can be checked.' };
  return { tone: 'none', text: "Couldn't check the address right now. You can still start." };
}

async function ask(path, params) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(`${NJ}/${path}?${new URLSearchParams({ ...params, f: 'json' })}`, { signal: ctl.signal });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'Address service error');
    return j;
  } finally { clearTimeout(t); }
}

export async function checkAddress(address) {
  const zip = zipOf(address);
  if (zip && !/^0[78]/.test(zip)) return { status: 'outside' };
  try { return judge(address, (await ask('findAddressCandidates', { SingleLine: address, outFields: '*', maxLocations: 5 })).candidates); } catch { return { status: 'unavailable' }; }
}

// The closest address to a GPS position, or '' when there is none. Often the right street but a neighbor's number.
export async function nearestAddress(lat, lng) {
  const j = await ask('reverseGeocode', { location: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }), outSR: 4326 });
  const a = j.address || {};
  const street = a.Address || String(a.Match_addr || '').split(',')[0];
  return /^\d/.test(street) && a.City ? oneLine(street, a.City, a.Postal) : '';
}
