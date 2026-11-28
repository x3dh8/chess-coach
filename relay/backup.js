// Nightly backup for Family Game Night (family-game-night-a47d2).
// Once a night this signs in to the family's database like a family phone would (it needs the family password, which is
// kept as the hidden Cloudflare setting FAMILY_PASSWORD, never in this code), copies the things worth keeping and saves
// them in Cloudflare KV (binding BACKUPS):
//   b:YYYY-MM-DD   nightly backups, kept 30 days
//   m:YYYY-MM      the first backup of each month, kept about a year
//   s:<time>       backups made from the app ("Back up now", and automatically right before a restore), kept 30 days
//   best           the most recent backup that looked complete, kept until a better one replaces it
// The app reads them back through /backup/... and only for a signed-in family member.
const PROJECT = 'family-game-night-a47d2';
const API_KEY = 'AIzaSyCIaIxJ2Jl4T0iI5S_cs1QFxb_rz80_VKw'; // the app's public web key (it's in the app's page too)
const SITE = 'https://family-game-night-a47d2.web.app/';
const DB = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
// What gets saved. Games in progress change every few seconds and get tidied up anyway, so they're left out.
// Never copied: phone notification keys (push, config), PINs and hidden cards.
const COLLECTIONS = ['players', 'stats', 'nights', 'chat'];
const DAY = 86400, ORIGINS = ['https://family-game-night-a47d2.web.app', 'https://family-game-night-a47d2.firebaseapp.com'];

// ---- Firestore's REST format <-> plain JSON ----
export function fromValue(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return { __ts: v.timestampValue };
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return v.geoPointValue;
  if ('bytesValue' in v) return v.bytesValue;
  return null;
}
export const fromFields = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromValue(v)]));
function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === 'boolean') return { booleanValue: x };
  if (typeof x === 'number') return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === 'string') return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, toValue(v)])) } };
}

// ---- signing in as the backup helper ----
async function gapi(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Referer: SITE, ...(opts.headers || {}) } });
  const text = await r.text(); let body = null; try { body = JSON.parse(text) } catch (e) { }
  if (!r.ok) { const e = new Error(((body && body.error && (body.error.message || body.error.status)) || text || r.status) + ''); e.status = r.status; throw e }
  return body;
}
async function signIn(env) {
  const saved = await env.BACKUPS.get('auth', 'json');
  let tok = null;
  if (saved && saved.refresh) {
    try {
      const r = await gapi(`https://securetoken.googleapis.com/v1/token?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(saved.refresh) });
      tok = { id: r.id_token, uid: r.user_id, refresh: r.refresh_token };
    } catch (e) { tok = null }
  }
  if (!tok) {
    const r = await gapi(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    tok = { id: r.idToken, uid: r.localId, refresh: r.refreshToken };
  }
  await env.BACKUPS.put('auth', JSON.stringify({ refresh: tok.refresh, uid: tok.uid }));
  // Join the family the same way the app does: a members/{uid} entry with the family password and no player.
  const pass = String(env.FAMILY_PASSWORD || '').trim().toLowerCase();
  if (!pass) throw new Error('FAMILY_PASSWORD is not set in Cloudflare');
  await gapi(`${DB}/members/${tok.uid}`, { method: 'PATCH', headers: { Authorization: 'Bearer ' + tok.id, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { pass: toValue(pass), player: toValue(null) } }) });
  return tok;
}
async function readAll(col, idToken) {
  const out = {}; let page = '';
  for (let i = 0; i < 200; i++) {
    const r = await gapi(`${DB}/${col}?pageSize=300${page ? '&pageToken=' + encodeURIComponent(page) : ''}`, { headers: { Authorization: 'Bearer ' + idToken } });
    for (const d of r.documents || []) out[d.name.split('/').pop()] = fromFields(d.fields || {});
    if (!r.nextPageToken) break; page = r.nextPageToken;
  }
  return out;
}

// ---- making a backup ----
// a saved backup's summary (when, what, how much) without downloading the whole thing
async function metaOf(env, key) { const r = await env.BACKUPS.list({ prefix: key }); const k = r.keys.find(k => k.name === key); return k ? (k.metadata || {}) : null }
const denverDate = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
export async function runBackup(env, kind = 'nightly', by = null) {
  const at = Date.now();
  try {
    const tok = await signIn(env), data = {};
    for (const c of COLLECTIONS) data[c] = await readAll(c, tok.id);
    const counts = Object.fromEntries(COLLECTIONS.map(c => [c, Object.keys(data[c]).length]));
    const body = JSON.stringify({ v: 1, at, kind, by, counts, data });
    const meta = { at, kind, by, counts, bytes: body.length };
    // A backup that looks like the family's data went missing never replaces the last complete one.
    const bc = ((await metaOf(env, 'best')) || {}).counts || {};
    const looksComplete = counts.players > 0 && counts.players >= Math.ceil((bc.players || 0) * 0.5) && counts.stats >= Math.ceil((bc.stats || 0) * 0.5);
    const day = denverDate(at);
    if (kind === 'nightly') {
      await env.BACKUPS.put('b:' + day, body, { expirationTtl: 30 * DAY, metadata: meta });
      const month = day.slice(0, 7);
      if (!(await metaOf(env, 'm:' + month))) await env.BACKUPS.put('m:' + month, body, { expirationTtl: 370 * DAY, metadata: meta });
    } else {
      await env.BACKUPS.put('s:' + new Date(at).toISOString(), body, { expirationTtl: 30 * DAY, metadata: meta });
    }
    if (looksComplete) await env.BACKUPS.put('best', body, { metadata: meta });
    const status = { ok: true, at, kind, counts, warning: looksComplete ? null : 'This backup has much less in it than the last complete one, so the last complete one is being kept.' };
    await env.BACKUPS.put('status', JSON.stringify(status));
    return status;
  } catch (e) {
    const status = { ok: false, at, kind, error: String(e && e.message || e).slice(0, 300) };
    const prev = await env.BACKUPS.get('status', 'json');
    await env.BACKUPS.put('status', JSON.stringify({ ...status, lastOk: prev && prev.ok ? prev.at : prev && prev.lastOk || null }));
    return status;
  }
}

// ---- the app's side: /backup/... (family members only) ----
function cors(req) {
  const o = req.headers.get('Origin') || '';
  return { 'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0], 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
}
const json = (req, status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req) } });
// A request counts as family only if its sign-in token can read the family's players (the database's own rules decide).
async function isFamily(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || ''); if (!m) return false;
  try { await gapi(`${DB}/players?pageSize=1`, { headers: { Authorization: 'Bearer ' + m[1] } }); return true } catch (e) { return false }
}
export async function backupApi(req, env, url) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!env.BACKUPS) return json(req, 500, { error: 'backup storage missing' });
  if (url.pathname === '/backup' && req.method === 'GET') return json(req, 200, { ok: true, relay: 'family-game-night backup', ready: !!env.FAMILY_PASSWORD });
  if (!(await isFamily(req))) return json(req, 403, { error: 'family only' });
  const path = url.pathname.replace(/^\/backup\/?/, '');
  if (path === 'list' && req.method === 'GET') {
    const items = [];
    for (const prefix of ['b:', 'm:', 's:']) {
      let cursor;
      do { const r = await env.BACKUPS.list({ prefix, cursor }); for (const k of r.keys) items.push({ key: k.name, ...(k.metadata || {}) }); cursor = r.list_complete ? null : r.cursor } while (cursor);
    }
    items.sort((a, b) => (b.at || 0) - (a.at || 0));
    const best = await metaOf(env, 'best');
    if (best && !items.some(i => i.at === best.at)) items.push({ key: 'best', ...best, kind: 'last-complete' }); // the last good one, if newer ones look incomplete
    return json(req, 200, { status: await env.BACKUPS.get('status', 'json'), best, items, ready: !!env.FAMILY_PASSWORD });
  }
  if (path === 'get' && req.method === 'GET') {
    const key = url.searchParams.get('key') || '';
    if (!/^(b:\d{4}-\d\d-\d\d|m:\d{4}-\d\d|s:[0-9T:.\-Z]+|best)$/.test(key)) return json(req, 400, { error: 'bad key' });
    const v = await env.BACKUPS.get(key);
    if (!v) return json(req, 404, { error: 'not found' });
    return new Response(v, { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(req) } });
  }
  if (path === 'now' && req.method === 'POST') {
    const last = await env.BACKUPS.get('lastManual', 'json');
    let body = {}; try { body = await req.json() } catch (e) { }
    if (last && Date.now() - last.at < (body.kind === 'before-restore' ? 5000 : 60000)) return json(req, 429, { error: 'A backup was just made. Try again in a minute.' });
    await env.BACKUPS.put('lastManual', JSON.stringify({ at: Date.now() }));
    const kind = body.kind === 'before-restore' ? 'before-restore' : 'manual';
    const by = typeof body.by === 'string' ? body.by.slice(0, 40) : null;
    return json(req, 200, await runBackup(env, kind, by));
  }
  return json(req, 404, { error: 'unknown' });
}
