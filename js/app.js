/* Smart GMV — flow logic.
   Catalog (sites/merchants/customers) = DATA from data.js, generated from the real Sheet.
   Saves go to POST /api/records (43+8-col GMV Raw Data row + photos on Drive);
   readings come from POST /api/extract. CONFIG.apiBase '' = demo mode (simulated).
   All dynamic strings pass through esc(). */

const $ = (id) => document.getElementById(id);
/* This build's ?v= stamp, sent as X-App-Build: the server can refuse writes from
   an older cached copy when a change makes old code unsafe (SMARTGMV_MIN_BUILD). */
const APP_BUILD = (document.currentScript && new URL(document.currentScript.src, location.href).searchParams.get('v')) || 'dev';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Field errors were invisible — nobody reads a phone's console at 21:30 (review
   25 Sep, "next steps" 3). Every uncaught error and unhandled rejection is
   logged with where it happened; set CLIENT_LOG_PATH once the server has an
   endpoint to receive them, and they are posted there too. */
const CLIENT_LOG_PATH = '';            // the server has no client-log endpoint yet
function reportClientError(kind, detail) {
  let site = '';
  try { site = state.site ? state.site.id : ''; } catch { /* before state exists */ }
  const v = document.querySelector('.view:not(.hidden)');
  const entry = { kind, detail: String(detail || '').slice(0, 800), at: new Date().toISOString(),
    site, view: v ? v.id : '', build: APP_BUILD };
  console.error('[smart-gmv]', entry);
  if (!CLIENT_LOG_PATH || CONFIG.demo) return;
  fetch(CONFIG.apiBase + CLIENT_LOG_PATH, { method: 'POST', keepalive: true,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }).catch(() => {});
}
window.addEventListener('error', (e) =>
  reportClientError('error', `${e.message} @ ${String(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno}`));
window.addEventListener('unhandledrejection', (e) =>
  reportClientError('unhandledrejection', (e.reason && (e.reason.stack || e.reason.message)) || e.reason));

/* Live catalog (sites / merchants / staff / customers), loaded from
   /api/catalog at boot. The sheet is the single source of truth — the app
   ships with no roster or merchant data. */
let DATA = null;

/* ---------- staff session (PIN sessionization, Ernest 3 Aug) ----------
   Login hands back a signed token; every write and data read carries it, so
   the server refuses requests that never passed a PIN. Kept in sessionStorage:
   survives a tab reload (the mid-round eviction case) but not a device handover.
   401 anywhere -> drop the token and send the user back to the PIN screen. */
const SESSION_KEY = 'smartgmv.session';
function setSession(tok, staffId) {
  try {
    if (tok) sessionStorage.setItem(SESSION_KEY, JSON.stringify({ tok, staffId }));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch { /* private mode: session lives in memory only */ }
  state.token = tok || '';
}
function loadSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
/* The login calls prove identity with the PIN itself; a bearer token left over
   from an expired session has no business riding along (review 25 Sep, #7). */
function isLoginCall(path, o) {
  return path === '/api/staff/verify' || path === '/api/staff/pin'
    || (path === '/api/staff' && String(o.method || 'GET').toUpperCase() === 'POST');
}
async function api(path, opts) {
  const o = { ...(opts || {}) };
  o.headers = { ...(o.headers || {}) };
  if (state.token && !isLoginCall(path, o)) o.headers.Authorization = `Bearer ${state.token}`;
  o.headers['X-App-Build'] = APP_BUILD;
  if (CONFIG.demo) return DEMO.fetch(path, o);   // preview build: canned, offline
  const sent = state.token;
  const r = await fetch(`${CONFIG.apiBase}${path}`, o);
  if (r.status === 401) {
    // A slow request that left with the OLD token can answer 401 after the
    // person has already entered their PIN again: the new session stands.
    if (!(sent && state.token && sent !== state.token)) sessionExpired();
    throw expiredError();
  }
  return r;
}
function expiredError() {
  const err = new Error('session expired');
  err.expired = true;            // callers that toast their own failure stay quiet
  return err;
}
/* The session is gone: drop the token and send the person to an EMPTY PIN pad
   (the buffer still held the last login's digits and one key press re-sent
   them — review 25 Sep, #1), remembering whose round this was so the same
   person on the same site and business day resumes it (#2). */
function sessionExpired() {
  setSession('');
  if (!state.staff) return;
  if (!state.reauth) {
    const v = document.querySelector('.view:not(.hidden)');
    state.reauth = { staffId: state.staff.id, siteId: state.site && state.site.id,
      salesDate: state.salesDate, view: v ? v.id : '' };
  }
  state.pin = '';
  state.pinFirst = '';
  state.pinMode = 'verify';
  paintPin();
  paintPinTitle();
  $('pin-error').classList.add('hidden');
  toast('Session expired — enter your PIN again');
  loginStep('pin');
  show('view-login');
}
/* FastAPI answers a validation error (422) with detail as a LIST of { loc, msg };
   every other error with a string. Either way staff read words, never
   "[object Object]" (ported 27 Sep from the parallel review branch). */
function detailText(d, fallback) {
  const det = d && d.detail;
  if (Array.isArray(det)) return det.map((x) => (x && x.msg) || JSON.stringify(x)).join('; ');
  if (det && typeof det === 'object') return JSON.stringify(det);
  return det || fallback;
}
/* Photo proxy is an <img src>, so it cannot send a header — the token rides
   as a query param there (same signature check server-side). */
function photoUrl(id) {
  return `${CONFIG.apiBase}/api/photo/${encodeURIComponent(id)}?t=${encodeURIComponent(state.token || '')}`;
}

async function loadCatalog() {
  $('site-grid').innerHTML = '<p class="ab-note"><span class="spinner sm"></span> Loading sites…</p>';
  try {
    /* Before login the server hands back only the site list (with counts) and
       the staff picker; the merchant book and contract terms come once a
       session exists, so this runs twice — at boot, and again from enterApp. */
    const get = () => (CONFIG.demo ? DEMO.fetch('/api/catalog')
      : fetch(`${CONFIG.apiBase}/api/catalog`,
          state.token ? { headers: { Authorization: `Bearer ${state.token}` } } : {}));
    let sent = !!state.token;
    let r = await get();
    // A token left in sessionStorage by an expired session: drop it and ask again
    // without it, or every "Try again" repeats the same refusal (review #7).
    if (r.status === 401 && state.token) { setSession(''); sent = false; r = await get(); }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const raw = await r.json();
    // The merchant book is real only if a session asked for it. The server answers
    // a token it no longer accepts with the PUBLIC shape (no merchant book) rather
    // than 401 — a leftover token is dropped here too.
    const full = sent && Array.isArray(raw.merchants);
    if (sent && !full && state.staff && !CONFIG.demo) {
      // logged in, yet the public shape: the server no longer accepts this
      // token — that is an expired session, not a site without merchants
      sessionExpired();
      throw expiredError();
    }
    if (state.token && !full && !state.staff) setSession('');
    DATA = {
      full,                              // false = pre-login shape, merchant book not included
      sites: raw.sites,
      staff: raw.staff,
      customers: raw.customers || [],
      merchants: (raw.merchants || []).map((m) => ({
        site: m.facility, kitchen: m.kitchen, brand: m.brand, sfdcId: m.sfdcId,
        overnight: m.overnight || undefined, disabled: m.disabled || undefined,
        grabOn: m.grabOn !== false, fpOn: m.fpOn !== false,
        catering: !!m.catering,          // shows this brand in the Catering entry
        siteName: m.site,                // long facility name, for catering records
        aigens: m.aigens || undefined,
        type: m.kitchen === 'CR' ? 'Cloud Retail' : 'Kitchen',
      })),
    };
    renderSites();
    return true;
  } catch (e) {
    if (!e.expired) {                     // an expired session is the PIN pad's business, not the site list's
      $('site-grid').innerHTML = `<p class="ab-note">⚠ Could not load the site list (${esc(e.message)}).</p>
        <button class="btn-primary" id="btn-catalog-retry" style="margin-top:10px">Try again</button>`;
      $('btn-catalog-retry').onclick = () => loadCatalog().catch(() => {});
    }
    throw e;                              // enterApp() must know; the boot call ignores it
  }
}

/* ---------- who used this device last (device-local) ----------
   Ernest 30 Jul: staff shouldn't hunt for their own name every night. We keep
   up to three recent sign-ins per device — enough to cover a shared site phone
   rotation, invisible on a personal one. The PIN is NEVER stored: identity
   still comes from the PIN, so a resume card on a shared phone saves the owner
   a scroll and gets a stranger exactly nowhere. */
const RECENT_KEY = 'smartgmv.recent';
const RECENT_MAX = 3;

function readRecent() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((e) => e && e.id && e.site) : [];
  } catch {
    return [];                       // private mode / storage blocked
  }
}
function writeRecent(list) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch { /* nothing to do — the feature is a convenience */ }
}
function rememberUser() {
  if (!state.staff || !state.site) return;
  const entry = { id: state.staff.id, name: state.staff.name,
    site: state.site.id, siteName: state.site.name, at: new Date().toISOString() };
  // one slot per person: their latest site wins, so a cross-site helper never
  // occupies two of the three cards
  writeRecent([entry, ...readRecent().filter((e) => e.id !== entry.id)]);
}
function forgetUser(id) {
  writeRecent(readRecent().filter((e) => e.id !== id));
}
function lastUsedLabel(iso) {
  const then = new Date(iso);
  if (isNaN(then)) return '';
  const day = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((day(new Date()) - day(then)) / 86400000);
  if (days <= 0) return Date.now() - then.getTime() < 2 * 3600e3 ? 'just now' : 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return 'a while ago';
}

const state = {
  token: (loadSession() || {}).tok || '',   // survives a tab reload mid-round
  site: null, staff: null, pin: '',
  pinMode: 'verify',                // verify | create | confirm (first-login PIN claim)
  pinFirst: '',                     // first entry while confirming a new PIN
  salesDate: null,                  // business date (before 06:00 = yesterday); re-checked by ensureBusinessDate()
  merchants: [],                    // merchants of the selected site
  records: {},                      // merchantId -> record (today)
  history: {},                      // dayOffset -> { merchantId -> record } (past days, editable)
  baselines: {},                    // `${mid}:${ch}` -> baseline reading
  // `saved` means the SERVER acknowledged the row — a shot sitting in phone
  // memory is not evidence yet, so nothing keys off local state alone.
  baselineMeta: {},                 // merchantId -> { recordId, confirmedAt, saved, inFlight, error, has + hasStatus / sent: what the server has / the readings on their way }
  hydrateError: null,               // set when today's saved records could not be loaded
  current: null,                    // { m, mode, offset, from }
  viewer: null,                     // { ch, pendingBox }
};

/* ---------- record identity ----------
   The record id is a pure function of merchant + business date, NOT a random
   UUID: after a phone reload (or on a second device) the same merchant-day
   maps to the same id, so a re-save becomes an in-place update on the server
   instead of a duplicate billing row. */
function djb2(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}
function recordIdFor(m, type, dateStr) {
  const slug = (m.brand.toLowerCase().replace(/[^a-z0-9]/g, '') || 'x').slice(0, 12);
  // First 15 characters only: an 18-digit Opportunity id is the 15-digit one plus
  // a checksum, so converting SFDC ID Map col E to 18 digits (Oct 2026) keeps every
  // record id. String() keeps the old spelling of a missing id ("undefined").
  const hash = djb2(`${String(m.sfdcId).slice(0, 15)}|${m.brand}|${m.kitchen}`).toString(36).padStart(4, '0').slice(0, 4);
  const ymd = (dateStr || state.salesDate).replace(/-/g, '');
  return `${m.site}-${m.kitchen}-${slug}-${hash}-${ymd}-${type === 'baseline' ? 'B' : 'C'}`;
}
function businessDate() {
  // Before 06:00 a round still belongs to yesterday (post-midnight closings).
  const d = new Date(Date.now() - 6 * 3600 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/* From 3 pm of the day on, the screens of a 24-hour kitchen no longer show its opening GMV but the day's own sales:
   what is shot now would be missing from the bill. The server marks an opening put in from the same hour on. */
const openingOver = () => nowStamp() >= `${state.salesDate} 15:00`;
function bizDayLabel(ymd) {                 // "Thu, 25 Sept" — the header shows the BUSINESS day
  const [y, mo, d] = ymd.split('-').map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short' });
}
function nowStamp() {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* Record store for a given day. Today = live session records; past days are
   hydrated from the GMV Raw Data tab by loadHistory() and stay editable —
   edits POST back to the same Record ID with a server-side audit trail. */
function recordsFor(offset) {
  if (!offset) return state.records;
  return state.history[offset] || (state.history[offset] = {});
}
function curRec() { return recordsFor(state.current.offset)[state.current.m.id]; }
/* All day math anchors on the BUSINESS date (state.salesDate), so at 00:30 the
   "Today" chip and the server rows still agree on which day this round is. */
function dateForOffset(offset) {
  const [y, mo, d] = state.salesDate.split('-').map(Number);
  const dt = new Date(y, mo - 1, d - offset);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
function offsetForDate(dateStr) {
  const p = (s) => { const [y, mo, d] = s.split('-').map(Number); return Date.UTC(y, mo - 1, d); };
  return Math.round((p(state.salesDate) - p(dateStr)) / 86400000);
}
function dayLabel(offset) {
  if (!offset) return 'Today';
  const [y, mo, d] = dateForOffset(offset).split('-').map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' });
}

/* ---------- merchant helpers ---------- */
/* A merchant's id is site + kitchen + brand, never its position in a filtered
   list: toggling a brand into the Catering entry rebuilt the list, every later
   id shifted, and a saved record showed as not captured — while failed saves
   dropped out of the logout guard (review 25 Sep, #9). Brand, not SFDC id:
   several brands in one kitchen share one Opportunity. */
function merchantId(m) {
  const slug = (m.brand.toLowerCase().replace(/[^a-z0-9]/g, '') || 'x').slice(0, 16);
  return `${m.site}-${m.kitchen}-${slug}-${djb2(m.brand).toString(36).slice(0, 4)}`;
}
function siteMerchants(siteId) {
  const seen = {};
  return DATA.merchants
    .filter((m) => (siteId === CATERING_SITE ? m.catering : m.site === siteId))
    .map((m) => {
      let id = merchantId(m);
      seen[id] = (seen[id] || 0) + 1;
      if (seen[id] > 1) id += `~${seen[id]}`;   // the same brand twice in one kitchen: keep both addressable
      return { ...m, id, channels: channelsFor(siteId) };
    })
    .sort((a, b) => (a.kitchen === 'CR') - (b.kitchen === 'CR') || a.kitchen.localeCompare(b.kitchen, undefined, { numeric: true }));
}
const CATERING_SITE = 'CATERING';   // pseudo-facility: catering has its own entry
function channelsFor(siteId) {
  if (siteId === CATERING_SITE) return ['catering'];   // one line, nothing else
  const ch = ['grab', 'fp', 'others', 'catering'];
  if (siteId === 'S12') ch.push('dinein', 'promodinein');
  return ch;
}
/* ---------- inline icon set (style pack A, 29 Jul): consistent line icons
   replace emoji in rendered UI. em-sized, inherits color — drop-in for HTML.
   Toast/button plain-text strings keep unicode marks (textContent paths). */
const ICONS = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  power: '<path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/>',
  chevL: '<path d="M14 6l-6 6 6 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.4"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  tag: '<path d="M3 12l9-9h9v9l-9 9z"/><circle cx="16.5" cy="7.5" r="1.4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.5 4.5l2 2M17.5 17.5l2 2M19.5 4.5l-2 2M6.5 17.5l-2 2"/>',
  moon: '<path d="M20.4 14.5A8.4 8.4 0 1 1 9.5 3.6a7 7 0 0 0 10.9 10.9z"/>',
  loader: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  alert: '<path d="M12 3L2 20h20z"/><path d="M12 10v4"/><path d="M12 17.2v.2"/>',
  bang: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><path d="M12 16.5v.2"/>',
  dot: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  check: '<path d="M4.5 12.5l5 5 10-11"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>',
  hand: '<path d="M12 21c-4 0-6-2.5-6-6V9.5a1.5 1.5 0 0 1 3 0V6a1.5 1.5 0 0 1 3 0v5"/><path d="M12 11V4.5a1.5 1.5 0 0 1 3 0V12"/><path d="M15 12a1.5 1.5 0 0 1 3 1v2c0 4-2 6-6 6"/>',
  receipt: '<path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21z"/><path d="M9 8h6M9 12h6"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>',
};
function ic(name, cls) {
  return `<svg class="ic ${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" `
    + `stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

const CORE = ['grab', 'fp'];                      // always expanded, required
/* Per-merchant channel switches (ID Map cols K/L, Ernest 30 Jul): a brand that
   only sells on one platform shows only that card and only it is required. */
function coreFor(m) {
  return CORE.filter((ch) => (ch === 'grab' ? m.grabOn !== false : m.fpOn !== false));
}
const OPTIONAL = ['others', 'catering', 'dinein', 'promodinein']; // collapsed, default 0
const AI_CHANNELS = ['grab', 'fp'];               // only these call the AI engine (cost control)

/* ---------- native camera / photo picker ----------
   TWO explicit inputs, never one "the OS will offer both" input (Ernest's
   video, 30 Jul): on Android 13+ Chrome routes accept="image/*" straight to
   the system photo picker, which has NO camera entry — staff standing in
   front of the tablet could only browse old shots. `capture` opens the
   camera; the plain input keeps the burst-shoot-then-upload path that the
   29 Jul camera-only build broke. Each gets its own button. */
function makeInput(opts) {
  const el = document.createElement('input');
  el.type = 'file';
  el.accept = 'image/*';
  // setAttribute, NOT el.capture = … — the property assignment does not reach
  // the HTML attribute the browser actually reads (caught in QA, 30 Jul)
  if (opts.capture) el.setAttribute('capture', 'environment');
  if (opts.multiple) el.multiple = true;
  el.style.display = 'none';
  document.body.appendChild(el);
  return el;
}

const fileInput = makeInput({});                    // gallery / files
const cameraInput = makeInput({ capture: true });   // straight to the camera
/* The merchant is frozen when the picker OPENS, not when the photo arrives:
   decoding a 12 MP shot takes 0.5–2 s on a low-end phone, and with auto-next
   the user is often on the next kitchen by then — the photo and its AI reading
   landed on THAT kitchen (review 25 Sep, #3). */
let pendingPick = null;                    // { ctx, ch }
const takeSingle = (input) => input.onchange = () => {
  const file = input.files && input.files[0];
  const pick = pendingPick;
  input.value = '';
  if (!file || !pick) return;
  const reader = new FileReader();
  reader.onload = () => downscale(reader.result, 1600, 0.85).then((jpeg) => runExtraction(pick.ctx, pick.ch, jpeg));
  reader.readAsDataURL(file);
};
takeSingle(fileInput);
takeSingle(cameraInput);
function openPicker(ch) { pendingPick = { ctx: { ...state.current }, ch }; fileInput.click(); }
function openCamera(ch) { pendingPick = { ctx: { ...state.current }, ch }; cameraInput.click(); }

/* Pending-pickup orders: burst-shoot all the locker orders in the native
   camera and add them in one go (gallery, multi-select), or shoot them one at
   a time from here (camera) — same two-path rule as the summary shot. */
const extrasInput = makeInput({ multiple: true });
const extrasCamera = makeInput({ capture: true });
let pendingExtras = null;                  // { ctx, ch } — frozen at open, same reason
const takeExtras = (input) => input.onchange = () => {
  const files = [...(input.files || [])];
  const pick = pendingExtras;
  input.value = '';
  if (!files.length || !pick) return;
  const { ctx, ch } = pick;
  if (!readVal(ctx, ch)) writeVal(ctx, ch, {});
  const start = readVal(ctx, ch);
  start.extras = start.extras || [];
  const room = 12 - start.extras.length;
  if (room <= 0) { toast('Limit reached — up to 12 pending orders per channel'); return; }
  if (files.length > room) toast(`Only ${room} more can be added (12 max) — first ${room} taken`);
  files.slice(0, room).forEach((file) => {
    const reader = new FileReader();
    reader.onload = () => downscale(reader.result, 1280, 0.8).then((jpeg) => {
      // order-detail pages are large-font text: 1280px keeps digits crisp at half the bytes
      // re-read: a retake replaces the object but keeps the pending-order list;
      // ✕ Remove and "No sales" replace it WITHOUT one — the photo is dropped
      const val = ctxAlive(ctx) ? readVal(ctx, ch) : null;
      if (!val || !Array.isArray(val.extras)) return;
      const entry = { photoUrl: jpeg, photoDirty: true, pendingAI: true, gen: val.gen || 0 };
      val.extras.push(entry);
      if (viewingCtx(ctx)) { renderChannelCards(); updateSaveBtn(); }
      runExtraExtraction(ctx, ch, entry);
    });
    reader.readAsDataURL(file);
  });
};
takeExtras(extrasInput);
takeExtras(extrasCamera);
function openExtrasPicker(ch) { pendingExtras = { ctx: { ...state.current }, ch }; extrasInput.click(); }
function openExtrasCamera(ch) { pendingExtras = { ctx: { ...state.current }, ch }; extrasCamera.click(); }

/* Re-encode to JPEG ≤maxPx long edge: fixes iPhone HEIC uploads and cuts
   upload size + AI token cost without losing digit legibility. */
function downscale(dataUrl, maxPx = 1600, quality = 0.85) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/* ---------- generic helpers ---------- */
const money = (v) => '$' + Number(v).toLocaleString('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* "2026-08-09 21:04:11" or ISO -> "21:04"; anything unparsable -> '' */
const hhmm = (stampStr) => {
  const m = String(stampStr || '').match(/[T ](\d{2}:\d{2})/);
  return m ? m[1] : '';
};
function show(viewId) {
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $(viewId).classList.remove('hidden');
  window.scrollTo(0, 0);
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  // Long failure messages need reading time (~55ms/char, 2.6–8s); tap to dismiss.
  t._h = setTimeout(() => t.classList.add('hidden'), Math.min(8000, Math.max(2600, msg.length * 55)));
  t.onclick = () => { clearTimeout(t._h); t.classList.add('hidden'); };
}

/* ---------- login ---------- */
/* Resume cards, newest first. Everything is re-validated against the live
   catalog at tap time — a deactivated, renamed or removed person must not be
   resurrected from a phone's memory. */
function renderResume() {
  const wrap = $('resume-wrap');
  if (!wrap || !DATA) return;
  const live = readRecent()
    .map((e) => ({ e, p: DATA.staff.find((x) => x.id === e.id),
                   s: DATA.sites.find((x) => x.id === e.site) }))
    .filter((r) => r.p && r.s);
  if (!live.length) { wrap.innerHTML = ''; return; }
  wrap.innerHTML =
    `<label class="field-label">${live.length > 1 ? 'Recent on this device' : 'Continue as'}</label>`
    + live.map(({ e, p, s }) => `<button class="staff-btn resume" data-id="${esc(e.id)}">
        <span class="avatar">${esc(p.name[0])}</span>
        <span class="resume-txt"><b>${esc(p.name)}</b>
          <small>${esc(s.name)} · ${esc(s.id)} · last used ${esc(lastUsedLabel(e.at))}</small></span>
        <span class="resume-x" data-forget="${esc(e.id)}" role="button" aria-label="Forget ${esc(p.name)}">✕</span>
      </button>`).join('')
    + '<div class="resume-sep"></div>';

  wrap.querySelectorAll('.staff-btn.resume').forEach((b) => b.onclick = (ev) => {
    const id = b.dataset.id;
    if (ev.target.closest('[data-forget]')) {      // ✕ never signs anyone in
      ev.stopPropagation();
      forgetUser(id);
      renderResume();
      toast('Removed from this device');
      return;
    }
    const row = live.find((r) => r.e.id === id);
    if (!row) { renderResume(); return; }
    state.site = row.s;
    state.staffQuery = '';
    $('staff-search').value = '';
    renderStaff();                                 // so "Not you?" lands on a built list
    proceedToPin(row.p);                           // fresh catalog record: name + needsPin
  });
}

function renderSites() {
  renderResume();
  $('site-grid').innerHTML = DATA.sites.map((s) => {
    const n = s.id === CATERING_SITE
      ? (DATA.merchants.length ? DATA.merchants.filter((m) => m.catering && !m.disabled).length : (s.merchantCount || 0))
      : (DATA.merchants.length ? DATA.merchants.filter((m) => m.site === s.id && !m.disabled).length : (s.merchantCount || 0));
    return `<button class="site-btn" data-site="${esc(s.id)}">${esc(s.name)}<small>${esc(s.id)} · ${n} merchants</small></button>`;
  }).join('');
  $('site-grid').querySelectorAll('.site-btn').forEach((b) => b.onclick = () => {
    state.site = DATA.sites.find((s) => s.id === b.dataset.site);
    renderStaff();
    loginStep('staff');
  });
}
/* Same "recent on this device" shortcut, but on the staff step: the site is
   already picked, so tapping a name goes straight to their PIN for THIS site —
   no scrolling a long roster when someone helps out at another facility
   (Ernest 3 Aug). */
function renderStaffResume() {
  const wrap = $('staff-resume');
  if (!wrap || !DATA) return;
  const live = readRecent()
    .map((e) => ({ e, p: DATA.staff.find((x) => x.id === e.id) }))
    .filter((r) => r.p);
  if (!live.length || state.staffQuery) { wrap.innerHTML = ''; return; }
  // Same shape as the roster rows below: the site is already chosen and named in
  // the header, so repeating it here would be noise (Ernest 3 Aug).
  wrap.innerHTML = `<label class="field-label">Continue as</label>`
    + live.map(({ e, p }) => `<button class="staff-btn" data-sr="${esc(e.id)}">
        <span class="avatar">${esc(p.name[0])}</span>${esc(p.name)}
      </button>`).join('')
    + '<div class="resume-sep"></div>';
  wrap.querySelectorAll('[data-sr]').forEach((b) => b.onclick = () => {
    const p = DATA.staff.find((x) => x.id === b.dataset.sr);
    if (p) proceedToPin(p);                   // site stays as chosen
  });
}
function renderStaff() {
  /* Home Site is a priority list (Ernest 29 Jul): first = main site, the rest
     = 2nd/3rd/… priority. Roster order at a site: its own team, then people
     who cover it (by priority), then everyone else. */
  const sid = state.site.id;
  const prio = (p) => {
    const list = (p.homeSites && p.homeSites.length) ? p.homeSites : (p.home ? [p.home] : []);
    const i = list.indexOf(sid);
    return i === -1 ? Infinity : i;
  };
  const q = (state.staffQuery || '').trim().toLowerCase();
  const hit = (p) => !q || p.name.toLowerCase().includes(q);
  // Facility priority decides the group; inside a group, A→Z so a name is
  // findable by eye without reading every row (Ernest 3 Aug).
  const az = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const main = DATA.staff.filter((p) => prio(p) === 0 && hit(p)).sort(az);
  const cover = DATA.staff.filter((p) => prio(p) > 0 && prio(p) !== Infinity && hit(p))
    .sort((a, b) => prio(a) - prio(b) || az(a, b));
  const others = DATA.staff.filter((p) => prio(p) === Infinity && hit(p)).sort(az);
  const none = q && !main.length && !cover.length && !others.length;
  const btn = (p) => `<button class="staff-btn" data-id="${esc(p.id)}"><span class="avatar">${esc(p.name[0])}</span>${esc(p.name)}
      ${p.partTimer ? '<span class="tag pt" style="margin-left:auto">PART-TIMER</span>' : (p.home && p.home !== sid ? `<span class="tag pt" style="margin-left:auto">${esc(p.home)}</span>` : '')}</button>`;
  renderStaffResume();
  $('staff-list').innerHTML =
    (none ? `<p class="ab-note">No name matches “${esc(state.staffQuery.trim())}” — new here? Register below.</p>` : '') +
    (main.length ? `<div class="roster-group">${esc(state.site.name)} team</div>` + main.map(btn).join('') : '') +
    (cover.length ? `<div class="roster-group">Also covers ${esc(state.site.name)}</div>` + cover.map(btn).join('') : '') +
    (others.length ? `<div class="roster-group">Other sites / part-timers</div>` + others.map(btn).join('') : '') +
    `<button class="staff-btn" id="btn-register"><span class="avatar">${ic('plus')}</span>I'm not on the list</button>`;
  $('staff-list').querySelectorAll('.staff-btn[data-id]').forEach((b) => b.onclick = () => {
    proceedToPin(DATA.staff.find((p) => p.id === b.dataset.id));
  });
  $('btn-register').onclick = openRegister;
}
$('staff-search').oninput = () => {
  state.staffQuery = $('staff-search').value;
  renderStaff();
};

/* Route a chosen roster member to the right PIN screen: people whose Staff-tab
   PIN cell is still blank create their own on first login (no shared default,
   no PINs handed around) — everyone else just enters theirs. */
function proceedToPin(staff) {
  state.staff = staff;
  if (CONFIG.demo) {
    /* Preview build: tap a name and you are in — no PIN exists here because
       no real identity or data exists here either. */
    setSession('demo-session', staff.id);
    enterApp();
    return;
  }
  state.pin = '';
  state.pinFirst = '';
  state.pinMode = staff.needsPin ? 'create' : 'verify';
  paintPin();
  paintPinTitle();
  $('pin-error').classList.add('hidden');
  loginStep('pin');
}
function paintPinTitle() {
  const name = state.staff ? state.staff.name : '';
  const t = $('pin-title'), s = $('pin-sub');
  if (state.pinMode === 'create') {
    t.textContent = `Hi ${name} — create your 4-digit PIN`;
    s.textContent = "It logs you in every day from now on. Don't share it.";
    s.classList.remove('hidden');
  } else if (state.pinMode === 'confirm') {
    t.textContent = 'Type it again to confirm';
    s.classList.add('hidden');
  } else {
    t.textContent = `Hi ${name}, enter your PIN`;
    s.classList.add('hidden');
  }
}
function loginStep(step) {
  ['site', 'staff', 'register', 'pin'].forEach((s) => $('login-step-' + s).classList.toggle('hidden', s !== step));
}

/* ---------- self-registration (cross-site helpers / new part-timers) ---------- */
function openRegister() {
  $('reg-form').classList.remove('hidden');
  $('reg-pending').classList.add('hidden');
  $('reg-name').value = '';
  $('reg-pin').value = '';
  $('reg-pin2').value = '';
  $('reg-error').classList.add('hidden');
  $('reg-pin-note').classList.add('hidden');
  setRegEmp('part');
  /* Catering is an entry in this app, not a facility: the server's home-site
     and audit-site fields take facility codes (max 5 characters), so
     registering from the Catering entry was refused (422) until it offered only
     real sites. From there the default is "No fixed site". */
  const here = state.site.id !== CATERING_SITE;
  $('reg-home').innerHTML = (here ? `<option value="${esc(state.site.id)}">${esc(state.site.name)} (this site)</option>` : '')
    + DATA.sites.filter((s) => s.id !== state.site.id && s.id !== CATERING_SITE)
        .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')
    + `<option value=""${here ? '' : ' selected'}>No fixed site</option>`;
  updateRegBtn();
  loginStep('register');
}
$('reg-name').oninput = updateRegBtn;
$('reg-pin').oninput = updateRegBtn;
$('reg-pin2').oninput = updateRegBtn;
/* Employment choice (Ernest 30 Jul): part-timer or full-time, written to the
   Staff tab's Part-timer column. Defaults to part-timer (the common case). */
let regEmp = 'part';
function setRegEmp(v) {
  regEmp = v;
  $('reg-emp').querySelectorAll('.chip').forEach((c) =>
    c.classList.toggle('active', c.dataset.emp === v));
}
$('reg-emp').querySelectorAll('.chip').forEach((c) => c.onclick = () => setRegEmp(c.dataset.emp));
function updateRegBtn() {
  const p1 = $('reg-pin').value, p2 = $('reg-pin2').value;
  const pinOk = /^\d{4}$/.test(p1) && p1 === p2;
  // only nag about a mismatch once both fields are complete
  $('reg-pin-note').classList.toggle('hidden', !(p1.length === 4 && p2.length === 4 && p1 !== p2));
  $('reg-submit').disabled = $('reg-name').value.trim().length < 2 || !pinOk;
}
function showRegPending(title) {
  $('reg-pending-name').textContent = title;
  $('reg-form').classList.add('hidden');
  $('reg-pending').classList.remove('hidden');
}
async function submitRegistration(allowDuplicate) {
  const name = $('reg-name').value.trim();
  $('reg-submit').disabled = true;
  $('reg-submit').textContent = 'Registering…';
  $('reg-error').classList.add('hidden');
  try {
    const r = await api('/api/staff', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, homeSite: $('reg-home').value, pin: $('reg-pin').value,
        partTimer: regEmp !== 'full',
        site: state.site.id === CATERING_SITE ? '' : state.site.id,   // audit stamp: facility codes only
        allowDuplicate: !!allowDuplicate }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 409 && d.existing) {
      // pending = registered but not yet approved (Active unticked in the Staff tab)
      const waiting = !!d.existing.pending;
      $('dup-detail').textContent = `“${d.existing.name}” is already on the staff list`
        + (waiting ? ', waiting for a supervisor to approve it'
          : (d.existing.home ? ` (home site ${d.existing.home})` : '')) + '.';
      $('dup-me-label').textContent = waiting ? "That's me — I'm waiting for approval"
        : `That's me — continue as ${d.existing.name}`;
      $('dup-new-label').textContent = `I'm a different ${name} — register anyway`;
      $('dup-overlay').classList.remove('hidden');
      $('dup-me').onclick = () => {
        $('dup-overlay').classList.add('hidden');
        if (waiting) { showRegPending(`${d.existing.name}, you're already registered`); return; }
        proceedToPin(DATA.staff.find((p) => p.id === d.existing.id)
          || { id: d.existing.id, name: d.existing.name, home: d.existing.home,
               homeSites: d.existing.homeSites || [], needsPin: !!d.existing.needsPin });
      };
      $('dup-new').onclick = () => { $('dup-overlay').classList.add('hidden'); submitRegistration(true); };
      $('dup-cancel').onclick = () => $('dup-overlay').classList.add('hidden');
      return;
    }
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    // Since 9 Dec a supervisor ticks Active in the Staff tab before a new account
    // can sign in, so registration ends here: no session, no entry into the app.
    showRegPending(`${(d.staff && d.staff.name) || name}, you're registered`);
  } catch (e) {
    $('reg-error').textContent = `Registration failed: ${e.message}`;
    $('reg-error').classList.remove('hidden');
  } finally {
    $('reg-submit').disabled = false;
    $('reg-submit').textContent = 'Register & continue';
  }
}
$('reg-submit').onclick = () => submitRegistration(false);
function paintPin() {
  [...$('pin-dots').children].forEach((d, i) => d.classList.toggle('filled', i < state.pin.length));
}
let pinChecking = false;
function setPinBusy(b) {
  // The pad swallows keys while checking — say so, or a slow network reads
  // as a dead keypad to a first-day part-timer.
  pinChecking = b;
  const el = $('pin-sub');
  if (b) {
    el.innerHTML = '<span class="spinner sm"></span> Checking…';
    el.classList.remove('hidden');
  } else if (el.querySelector('.spinner')) {
    // Hide only while the spinner is still what's showing. On a failed save
    // paintPinTitle() repaints this line with the create-PIN instructions
    // BEFORE the finally-block lands here, and those must stay.
    // Structure, not wording: the old test read the text for 'Checking', which
    // any reworded or translated label would silently break.
    el.classList.add('hidden');
  }
}
function renderPinPad() {
  const keys = ['1','2','3','4','5','6','7','8','9','','0','⌫'];
  $('pin-pad').innerHTML = keys.map((k) => k === '' ? '<span></span>' : `<button class="pin-key" data-k="${k}">${k}</button>`).join('');
  $('pin-pad').querySelectorAll('.pin-key').forEach((b) => b.onclick = () => pinKey(b.dataset.k));
}
function pinKey(k) {
  if (pinChecking) return;
  $('pin-error').classList.add('hidden');
  if (k === '⌫') state.pin = state.pin.slice(0, -1);
  else if (state.pin.length < 4) state.pin += k;
  paintPin();
  if (state.pin.length !== 4) return;
  if (state.pinMode === 'create') {
    state.pinFirst = state.pin;
    state.pin = '';
    state.pinMode = 'confirm';
    setTimeout(() => { paintPin(); paintPinTitle(); }, 180);
  } else if (state.pinMode === 'confirm') {
    if (state.pin === state.pinFirst) claimPin();
    else {
      state.pin = '';
      state.pinFirst = '';
      state.pinMode = 'create';
      setTimeout(() => {
        paintPin();
        paintPinTitle();
        $('pin-error').textContent = "The PINs didn't match — start again";
        $('pin-error').classList.remove('hidden');
      }, 180);
    }
  } else {
    verifyPin();
  }
}
/* Hardware keyboard on the PIN screen (Ernest 30 Jul): digits + Backspace,
   desktop browsers and paired keyboards. */
document.addEventListener('keydown', (e) => {
  if ($('login-step-pin').classList.contains('hidden')) return;
  if (!$('view-login') || $('view-login').classList.contains('hidden')) return;
  if (/^[0-9]$/.test(e.key)) { e.preventDefault(); pinKey(e.key); }
  else if (e.key === 'Backspace') { e.preventDefault(); pinKey('⌫'); }
});
const pinFail = (msg) => {
  state.pin = '';
  setTimeout(() => {
    paintPin();
    $('pin-error').textContent = msg;
    $('pin-error').classList.remove('hidden');
  }, 180);
};
/* First-login claim: writes the chosen PIN to this person's blank Staff-tab
   cell. First claim wins — a second device gets a clear 409. */
async function claimPin() {
  setPinBusy(true);
  try {
    const r = await api('/api/staff/pin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffId: state.staff.id, pin: state.pin }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 409) {
      state.pinMode = 'verify';
      state.staff.needsPin = false;
      paintPinTitle();
      pinFail('A PIN was already set for this name — enter it, or ask the supervisor to reset it');
      return;
    }
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    if (!d.token) throw new Error('The app was just updated — log in once more');
    setSession(d.token, d.staff && d.staff.id);
    state.pin = '';                    // the session replaces the PIN: never keep it in memory
    state.pinFirst = '';
    paintPin();
    state.staff = { ...d.staff, needsPin: false };
    const src = DATA.staff.find((p) => p.id === d.staff.id);
    if (src) src.needsPin = false;
    toast('PIN set ✓ — use it to log in from now on');
    enterApp();
  } catch (e) {
    state.pinMode = 'create';
    state.pinFirst = '';
    paintPinTitle();
    pinFail(`Could not save the PIN (${e.message}) — try again`);
  } finally {
    setPinBusy(false);
  }
}
/* PINs are checked by the server against the Staff tab. The app never sees
   anyone's stored PIN; a blank cell routes to the create-PIN flow instead. */
async function verifyPin() {
  setPinBusy(true);
  try {
    const r = await api('/api/staff/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffId: state.staff.id, pin: state.pin }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 403 && d.detail === 'pin_not_set') {
      // roster refreshed on another device since our catalog load
      state.staff.needsPin = true;
      state.pin = '';
      state.pinFirst = '';
      state.pinMode = 'create';
      paintPin();
      paintPinTitle();
      toast('No PIN yet for this name — create yours now');
      return;
    }
    if (r.status === 403) { pinFail('Wrong PIN — try again'); return; }
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    // Store the session BEFORE entering the app: enterApp() immediately reads
    // today's records, and without the token that read is refused (this line
    // was missing on 3 Aug — a fresh PIN login landed on "session expired").
    if (!d.token) throw new Error('no session returned');
    setSession(d.token, d.staff && d.staff.id);
    state.pin = '';                    // the session replaces the PIN: never keep it in memory
    state.pinFirst = '';
    paintPin();
    const resume = canResume(d.staff && d.staff.id);
    state.staff = d.staff;
    if (resume) resumeSession(); else enterApp();
  } catch (e) {
    if (e.message === 'no session returned') {
      pinFail('The app was just updated — enter your PIN once more');
      return;
    }
    pinFail(`Could not verify (${e.message}) — try again`);
  } finally {
    setPinBusy(false);
  }
}
document.querySelectorAll('.back-link').forEach((b) => b.onclick = () => loginStep(b.dataset.back));

async function loadMerchantBook() {
  await loadCatalog();
  if (!DATA.full) throw new Error('the server did not return the merchant list for this session');
}
async function retryMerchants() {
  const btn = $('btn-merchants-retry');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try {
    await loadMerchantBook();
    state.catalogError = null;
    state.merchants = siteMerchants(state.site.id);
    renderChecklist();
    hydrateToday();
  } catch (e) {
    if (e.expired) return;
    state.catalogError = e.message;
    renderChecklist();
    toast(`⚠ Still could not load the merchant list (${e.message})`);
  }
}

/* A session that expired mid-round (401) sends the user to the PIN screen with
   everything still in memory. The same person, back on the same site and
   business day, gets that round back: only the token changes, and a LIVE
   hydrate fills in what other phones saved without touching anything this
   phone is working on. enterApp() would wipe typed readings, photos and
   drafts without a word (review 25 Sep, #2). Anyone else starts fresh. */
function canResume(staffId) {
  const r = state.reauth;
  return !!(r && staffId && r.staffId === staffId && state.site && r.siteId === state.site.id
    && r.salesDate === businessDate() && state.merchants && state.merchants.length);
}
function resumeSession() {
  const view = state.reauth ? state.reauth.view : '';
  state.reauth = null;
  lastNights.failed = '';      // that read met the end of the session too, and is repeated below
  rememberUser();
  if (view === 'view-capture' && state.current && findMerchant(state.current.m.id)) {
    renderChannelCards();
    updateSaveBtn();
    show('view-capture');
  } else if (view === 'view-checker') {
    showChecker();
  } else {
    backToChecklist();
  }
  if (!ck.home) { hydrateToday(true); readNights(); }      // the round of a site that is only visited is not followed
  liveStart();
  if (view === 'view-checker') $('toast').classList.add('hidden');      // it may have something of its own to say there, and "Session expired" would lie on it
  else toast('Welcome back — your unsaved work is still here');
}

/* ---------- checklist ---------- */
async function enterApp() {
  const stay = checkerStays();
  if (!stay) ck.home = null;
  if (ck.staffId && ck.staffId !== state.staff.id) forgetChecker();
  state.reauth = null;
  rememberUser();     // single funnel for PIN verify, PIN claim and registration
  /* The merchant book needs the session. A failure used to be swallowed inside
     loadCatalog(), so the list showed "No merchants at this site yet · Add the
     first one" — staff would believe the site had no brands (review #8). */
  state.catalogError = null;
  if (!DATA.full && !CONFIG.demo) {
    try { await loadMerchantBook(); }
    catch (e) {
      if (e.expired) return;                  // on the PIN pad already; the re-login enters the app again
      state.catalogError = e.message;
      toast(`⚠ Could not load the merchant list (${e.message})`);
    }
  }
  resetRound();
  if (stay) showChecker(); else backToChecklist();
  hydrateToday();
  readNights();
  liveStart();
}
/* Another site, another person or a new business day: everything held for the round before goes.
   An answer that is still on its way for it is dropped when it arrives: hydrateToday() compares
   hydrateSeq, a past day finds that its read is forgotten, and a form on its way from the Checker
   compares state.history, which is a new object from here on. */
function resetRound() {
  state.merchants = siteMerchants(state.site.id);
  state.records = {};
  state.baselines = {};
  state.baselineMeta = {};
  state.history = {};
  state.amendments = [];        // the previous site's licensee corrections must not follow (review #14)
  Object.assign(lastNights, { read: null, rows: null, failed: '', all: false, tap: null });
  resetReview();
  hydrateSeq += 1;
  state.hydrating = false;
  state.hydrateError = null;
  state.salesDate = businessDate();
  $('hdr-site').textContent = `${state.site.name} · ${state.site.id}`;
  $('hdr-date').textContent = bizDayLabel(state.salesDate);
  $('hdr-staff').textContent = state.staff.name;
}

const numOrU = (v) => (v === '' || v === null || v === undefined ? undefined : Number(v));
const photoIdOf = (link) => (String(link || '').match(/\/d\/([A-Za-z0-9_-]{20,})/) || [])[1];

/* What a record held when it was last saved or read from the server, as one
   string. Anything typed, shot, declared or toggled since makes it differ —
   whatever path made the change — so the live refresh can tell a saved record
   that is being edited from one that is not (review 25 Sep, #12). */
function recSig(r) {
  // photos count by generation (bumped on every shot/retake/removal), not by
  // how they are held — a base64 copy turning into a Drive link after a save
  // is not a change; a non-Operated record carries no channels once saved
  const chans = r.status === 'Operated' ? (r.channels || {}) : {};
  return JSON.stringify([r.status, Object.keys(chans).sort().map((ch) => {
    const v = chans[ch] || {};
    return [ch, v.finalOrders ?? null, v.finalGmv ?? null, !!v.noSales, v.gen || 0,
      (v.extras || []).map((e) => [e.gmv ?? null, !!(e.photoLink || e.photoUrl)])];
  })]);
}

/* One server row (GET /api/records[…]) -> the local editable record shape.
   photoId feeds the /api/photo proxy so Drive evidence renders on phones. */
function serverRecToLocal(sr) {
  const rec = { status: sr.status || 'Operated', saved: true, serverSaved: true,
    recordId: sr.recordId, staffName: (sr.staff || '').replace(/\s*\([^)]*\)$/, ''),
    auditEdited: !!sr.edited, billingFlag: sr.billingFlag || '',
    savedAt: sr.timestamp || '',
    salesDate: sr.salesDate, row: sr, channels: {}, expanded: {} };
  Object.entries(sr.channels).forEach(([ch, c]) => {
    rec.channels[ch] = {
      aiOrders: numOrU(c.aiOrders), aiGmv: numOrU(c.aiGmv),
      finalOrders: numOrU(c.summaryOrders), finalGmv: numOrU(c.summaryGmv),
      photoLink: c.photoLink || undefined,
      photoId: c.photoId || photoIdOf(c.photoLink),
      noSales: !!c.noSales,
      extras: (c.extras || []).map((e) => ({ gmv: e.gmv, aiGmv: e.aiGmv ?? undefined,
        conf: e.conf ?? undefined, orderRef: e.orderRef || '', photoLink: e.photo,
        photoId: e.photoId || photoIdOf(e.photo) })),
    };
  });
  rec._savedSig = recSig(rec);
  return rec;
}

/* Pull today's already-saved rows from the sheet so a reloaded phone (or a
   second device) sees ✓ instead of re-capturing — re-captures would still be
   in-place updates (deterministic ids), but staff shouldn't redo the round. */
let hydrateSeq = 0;
async function hydrateToday(live = false) {
  const seq = ++hydrateSeq;   // logout/login during a slow fetch must not clear the new session's notice
  if (!live) {                                // a live refresh never flips the list into "checking…"
    state.hydrating = true;
    // paint it: the flag alone never reached the screen, so "⏳ Checking the
    // server…" was never shown during the first read (review 25 Sep, #20)
    if (!$('view-checklist').classList.contains('hidden')) renderChecklist();
  }
  try { return await hydrateTodayInner(live); }
  finally {
    if (seq === hydrateSeq && !live) {
      state.hydrating = false;
      if (!$('view-checklist').classList.contains('hidden')) renderChecklist();
    }
  }
}
/* Live round (field feedback 3 Sep): a merchant THIS phone is working on is
   never overwritten by what another phone saved — the checklist only fills in
   cards this phone has not touched (or already saved itself). */
const onForm = (m) => !!(state.current && state.current.m && state.current.m.id === m.id
  && !$('view-capture').classList.contains('hidden'));
function localBusy(m, baseline) {
  if (onForm(m)) return true;
  if (baseline) {
    const bm = state.baselineMeta[m.id] || {};
    return !!(bm.inFlight || bm.error || (!bm.saved && baselineHasShots(m)) || (bm.saved && baselineDirty(m.id)));
  }
  return recBusy(state.records[m.id]);
}
function recBusy(r) {                          // work on this record that the server does not have yet
  return !!(r && (r.inFlight || r.saveError || r.draft || (!r.saved && recHasChannelData(r))
    || editedSinceSave(r)));                 // saved, then edited here
}
async function hydrateTodayInner(live = false) {   // -> true when today's records were read
  // the catering entry is not a daily per-site round — nothing to rehydrate
  if (state.site && state.site.id === CATERING_SITE) return;
  const seq = hydrateSeq, known = answered;
  try {
    const r = await api(`/api/records/today?site=${state.site.id}&date=${state.salesDate}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { records, version } = await r.json();
    if (seq !== hydrateSeq) return;            // logged out or switched site while the read was in flight
    if (version !== undefined) liveVer = version;
    let waiting = [];
    try {   // pending tenant amendments for this facility — never blocks the round
      const ra = await api(`/api/amendments?site=${state.site.id}`);
      waiting = ra.ok ? ((await ra.json()).amendments || []) : [];
    } catch { /* none are shown */ }
    if (seq !== hydrateSeq) return;            // the same while this second read was
    if (known !== answered) return hydrateTodayInner(live);   // a save from here was answered meanwhile: these rows can be older than it
    state.amendments = waiting;
    // begun on this phone while the first read was on its way
    const begun = live ? [] : Object.entries(state.records).filter(([, rec]) => recBusy(rec));
    const open = !live && state.current && !$('view-capture').classList.contains('hidden') ? state.current : null;
    const arrived = [], theirs = [];
    let under = null, redraw = false;          // the entry that was found for the form on screen
    records.forEach((sr) => {
      const m = merchantForRow(sr);
      if (!m) return;
      const baseline = sr.recordType === 'baseline';
      // the readings the server has; a platform without a figure has none. Kept also while something else is entered here
      const has = baseline && Object.fromEntries(Object.entries(sr.channels).filter(([, c]) => numOrU(c.gmv) !== undefined));
      if (baseline) Object.assign(state.baselineMeta[m.id] = state.baselineMeta[m.id] || {}, { hasStatus: sr.status || 'Operated', has });
      if (open && !open.offset && open.m.id === m.id) {
        redraw = true;
        if (baseline === (open.mode === 'baseline')) under = sr;
      }
      if (live) {
        if (localBusy(m, baseline)) {
          const rec = baseline ? null : state.records[m.id];     // saved, then changed here: the rest of it follows the server
          const who = rec && rec.saved && !rec.inFlight && !onForm(m) ? onTopOf(rec, serverRecToLocal(sr)) : '';
          if (who) theirs.push(alreadySaved(m, who, sr.status || 'Operated', rec));
          return;
        }
        const had = baseline ? !!(state.baselineMeta[m.id] || {}).saved : merchantDone(m);
        if (!had) arrived.push({ m, who: (sr.staff || '').replace(/\s*\([^)]*\)$/, '') });
      }
      if (baseline) {
        const bm = state.baselineMeta[m.id] || {};
        if (bm.inFlight || bm.error || (bm.saved && baselineDirty(m.id))) return;
        state.baselineMeta[m.id] = { recordId: sr.recordId, saved: true,
          savedAt: sr.timestamp || '',
          status: sr.status || 'Operated', savedStatus: sr.status || 'Operated', hasStatus: sr.status || 'Operated', has };
        Object.entries(sr.channels).forEach(([ch, c]) => {
          const key = `${m.id}:${ch}`;
          const was = {
            finalOrders: numOrU(c.orders), finalGmv: numOrU(c.gmv),
            photoLink: c.photoLink, photoId: c.photoId || photoIdOf(c.photoLink) };
          state.baselines[key] = bm.saved ? was : entered(state.baselines[key], was);
        });
      } else {
        state.records[m.id] = serverRecToLocal(sr);
      }
    });
    begun.forEach(([mid, rec]) => {
      const was = state.records[mid];
      if (was === rec) return;                 // nothing on the server
      state.records[mid] = rec;
      if (!rec.inFlight) onTopOf(rec, was);
    });
    renderChecklist();
    if (redraw) redrawForm();
    if (under) {
      const shown = open.mode === 'baseline' ? state.baselineMeta[open.m.id] : state.records[open.m.id];
      toast(alreadySaved(open.m, (under.staff || '').replace(/\s*\([^)]*\)$/, ''), under.status || 'Operated', shown));
    }
    if (live && arrived.length && !checkerShown()) {
      const who = [...new Set(arrived.map((a) => a.who).filter((w) => w && w !== state.staff.name))];
      toast(`↻ ${arrived.map((a) => a.m.kitchen).join(', ')} recorded${who.length ? ' by ' + who.join(', ') : ''}`);
    }
    if (theirs.length) toast(theirs.join(' '));
    return records;
  } catch (e) {
    if (live) return;                           // a missed refresh is nothing to shout about — next poll
    if (e.expired) return;                      // api() already sent them to the PIN screen and said why
    state.hydrateError = e.message;
    renderChecklist();
    toast(`⚠ Could not check the server for today's saved records (${e.message})`);
  }
}
/* One channel that was begun here (v) before the server's entry (c) was known: what was typed corrects that
   entry, a new photo or "No sales" takes the place of its reading. Pending orders of both stay, one that both hold
   only once: the same photo, the same order number, or the same amount where a number could not be read.
   For an order here that has no amount yet (unsure) that cannot be told: countOnce() looks again when it has one */
const sameOrder = (a, b) => (a.photoId && a.photoId === b.photoId)
  || (a.orderRef && b.orderRef ? a.orderRef === b.orderRef : Number(a.gmv) === Number(b.gmv));
function countOnce(val, order) {
  const i = order.unsure ? val.extras.findIndex((e) => e.theirs && sameOrder(e, order)) : -1;
  if (i >= 0) { val.extras.splice(i, 1); order.unsure = false; }      // a second one of the same amount is another order
  return i >= 0;
}
function entered(v, c) {
  if (!v || v.noSales) return v || c;
  const mine = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  const here = v.extras || [], left = [...here];
  const theirs = (c.extras || []).filter((a) => {
    const i = left.findIndex((b) => sameOrder(a, b));
    return i < 0 || !left.splice(i, 1);
  }).map((a) => ({ ...a, theirs: true }));
  here.forEach((b) => { b.unsure = b.gmv === undefined && left.includes(b); });
  return { ...(v.photoUrl ? {} : c), ...(channelHasData(v) || here.length ? { noSales: false } : {}), ...mine,
    extras: [...theirs, ...here] };
}
/* What was entered here and never saved (rec), on top of the entry the server has by now (was): a channel that was not
   touched here shows that entry. -> who saved it, '' when this phone knew that entry already */
function onTopOf(rec, was) {
  const figures = (sig) => String(sig).replace(/(true|false),\d+,/g, '$1,');       // the count of photos is this phone's own
  const knew = figures(rec._savedSig) === figures(was._savedSig);                  // merged all the same: a photo can be another one
  const [status, chans] = JSON.parse(rec._savedSig || '[null,[]]');                // the entry as this phone knew it
  const parts = (list) => Object.fromEntries(list.map(([ch, ...x]) => [ch, JSON.stringify(x)]));
  const known = parts(chans), here = parts(JSON.parse(recSig({ ...rec, status: 'Operated' }))[1]);
  const touched = Object.entries(rec.channels).filter(([ch]) => here[ch] !== known[ch]);
  rec.channels = { ...was.channels, ...Object.fromEntries(touched.map(([ch, v]) =>
    [ch, rec.saved || !was.channels[ch] ? v : entered(v, was.channels[ch])])) };
  if (rec.saved && rec.status === status) rec.status = was.status;
  // begun before that entry was known: from here on it is a saved entry with a change that is not saved yet
  if (!rec.draft && !rec.saveError && rec.status === was.status) rec.saved = rec.serverSaved = true;
  if (rec.saved) Object.assign(rec, { savedAt: was.savedAt, billingFlag: was.billingFlag });
  rec.recordId = was.recordId;                 // saving corrects that entry
  rec._savedSig = was._savedSig;
  return knew ? '' : was.staffName || 'somebody else';
}
const alreadySaved = (m, who, status, rec) => `↻ ${m.brand} was already saved${who ? ' by ' + who : ''}`
  + (status === rec.status ? ' — that entry is shown now, with what you have entered here'
    : ` as “${status}” — saving replaces that with what is entered here`);
/* The form on screen, drawn again. The field somebody is typing in keeps its text and the cursor. */
function redrawForm() {
  const a = document.activeElement;
  const field = a && (a.order || /^rf-/.test(a.id)) && a.value ? { id: a.id, order: a.order, text: a.value, at: a.selectionStart } : null;
  renderStatusChips();
  renderBaselineBanner();
  renderChannelCards();
  updateSaveBtn();
  const b = field && (field.order ? [...document.querySelectorAll('.x-amt')].find((x) => x.order === field.order) : $(field.id));
  if (b) { b.value = field.text; b.focus(); b.setSelectionRange(field.at, field.at); }
}
/* The poll itself: the facility's save counter is an integer the server keeps
   in memory (no sheet read). Every 20 s while this phone sits on the checklist
   and the tab is visible; the day is reloaded only when the number moved. Any
   other view — capture, review, billing — pauses it, so a photo upload or an
   AI read never competes with it. Other facilities are not watched at all;
   entering one hydrates it as before. */
/* The business day turns at 06:00. It used to be computed once, at login, so a
   phone left logged in overnight filed the 10 am opening GMV on yesterday — and
   tonight's closing then found no opening for today (review 25 Sep, #4).
   Checked when the tab comes back, on every live tick and whenever a card is
   opened; a baseline for a stale day is refused at save time as well.
   No unsaved work -> the new day starts at once. Unsaved work -> the logout
   guard asks; "finish the old day first" keeps the old day until that work is
   saved, and the next check rolls over by itself. */
let dayDeferred = '';                        // the new day the user chose to put off
let dayStarted = null;                       // settles once the app stands on the new day
function dayStale() {
  return !!(state.staff && state.token && state.salesDate && businessDate() !== state.salesDate
    && $('view-login').classList.contains('hidden'));
}
function dayRisks() {
  const risks = logoutRisks();
  if (!$('view-capture').classList.contains('hidden') && state.current && !state.current.offset) {
    const { m, mode } = state.current;
    const open = mode === 'baseline'
      ? !(state.baselineMeta[m.id] || {}).saved && baselineHasShots(m)
      : (() => { const r = state.records[m.id]; return r && !r.saved && recHasChannelData(r); })();
    if (open && !risks.some((x) => x.m.id === m.id)) risks.push({ m, kind: 'draft' });
  }
  return risks;
}
function startNewDay() {
  dayDeferred = '';
  dayStarted = enterApp();
  toast(`New business day — ${bizDayLabel(state.salesDate)}`);
}
function ensureBusinessDate(intent) {       // -> 'current' | 'rolled' | 'asked' | 'deferred'
  if (!dayStale() || !state.site) return 'current';
  const today = businessDate();
  if (state.site.id === CATERING_SITE) {
    // not a daily round: every catering record carries its own sales date and
    // nothing is rehydrated, so the date simply moves on — no reset, no guard
    state.salesDate = today;
    $('hdr-date').textContent = bizDayLabel(today);
    return 'current';
  }
  const risks = dayRisks();
  if (!risks.length) { startNewDay(); return 'rolled'; }
  // "Finish the old day first" covers the old day's UNSAVED items only. At 10 am
  // the platforms' screens show today's sales, so any other kitchen opened now
  // would file today's figures on yesterday — ask again instead.
  if (dayDeferred === today && (!intent || risks.some((u) => u.m.id === intent.mid
      && (intent.mode === 'baseline') === (u.kind === 'baseline')))) return 'deferred';
  dayDeferred = today;
  showGuard(risks, `Start ${bizDayLabel(today)} — unsaved data will be lost`,
    `Finish ${bizDayLabel(state.salesDate)} first`, startNewDay);
  return 'asked';
}

const LIVE_MS = 20000;
let liveVer = null, liveTimer = null, liveBusy = false, answered = 0;      // answered: saves of tonight's round from this phone
let drawnOver = false;                      // openingOver() when the first page was drawn
/* The number that came with the answer of a save. One further on: only that save. Otherwise the next poll reads the
   day: others saved too, or a poll was faster than the answer and passed over the record that was on its way.
   Only for a record of the list that is here now: after another site and back, the list was read without it */
function noteVersion(resp) {
  answered += 1;
  if (!resp) return;
  if (resp.version === liveVer + 1) liveVer = resp.version;
  else if (resp.version <= liveVer) liveVer = -1;
}
async function liveTick() {
  if (CONFIG.demo || !state.staff || !state.site || state.site.id === CATERING_SITE) return;
  if (document.hidden || $('view-checklist').classList.contains('hidden') || state.hydrating || liveBusy) return;
  if (ensureBusinessDate() !== 'current') return;
  if (drawnOver !== openingOver()) renderChecklist();
  liveBusy = true;
  try {
    const r = await api(`/api/records/version?site=${state.site.id}`);
    if (!r.ok) return;
    const { version } = await r.json();
    if ($('view-checklist').classList.contains('hidden')) return;      // a form or the Checker by now: it reads the day itself
    if (liveVer === null) liveVer = version;
    else if (version !== liveVer) {
      liveVer = version;
      if (!lastNights.rows || openNights().length) readNights();      // perhaps one of them was filled in
      await hydrateToday(true);
    }
  } catch { /* offline for a moment — next tick */ }
  finally { liveBusy = false; }
}
function liveStart() { liveStop(); liveTimer = setInterval(liveTick, LIVE_MS); }
function liveStop() { if (liveTimer) clearInterval(liveTimer); liveTimer = null; liveVer = null; }
document.addEventListener('visibilitychange', () => { if (!document.hidden) {
  ensureBusinessDate(); liveTick();
  if (!$('view-capture').classList.contains('hidden')) { renderBaselineBanner(); updateSaveBtn(); }      // "tap Yesterday" was true the day before
} });
function merchantDone(m) {
  const r = state.records[m.id];
  if (!r || !r.saved) return false;
  return true;
}
function baselineReading(m) {
  return coreFor(m).some((ch) => state.baselines[`${m.id}:${ch}`]?.pendingAI);
}
function baselineHasShots(m) {
  return coreFor(m).some((ch) => channelHasData(state.baselines[`${m.id}:${ch}`]));
}
/* Confirmed by staff but not (yet) on the server — the record a licensee would
   never get billed for. These must stay loudly visible until saved. */
function saveFailed(rec) { return !!(rec && rec.saveError && !rec.inFlight); }
function unsavedRecords() {
  const list = [];
  state.merchants.forEach((m) => {     // disabled ones too: Review and the Checker can still correct their entries
    const r = state.records[m.id];
    if (r && (saveFailed(r) || r.inFlight)) list.push({ m, kind: 'record' });
    const bm = state.baselineMeta[m.id];
    if (bm && (bm.error || bm.inFlight)) list.push({ m, kind: 'baseline' });      // a correction that failed too
  });
  return list;
}
function renderChecklist() {
  drawnOver = openingOver();
  renderAutoNext();
  /* Disabled brands are hidden from capture but stay in state.merchants,
     so Review (history) and Manage brands still see them. */
  const all = state.merchants.filter((m) => !m.disabled);
  const overnight = all.filter((m) => m.overnight);
  const doneCount = all.filter(merchantDone).length;

  const failed = all.filter((m) => saveFailed(state.records[m.id])
    || state.baselineMeta[m.id]?.error).length;
  /* The arc already says how far the round has come, so the core answers the
     other question: how many kitchens are still ahead (design call, 9 Aug). */
  const left = all.length - doneCount;
  $('prog-left').textContent = doneCount === all.length && all.length ? '✓' : left;
  $('prog-left-word').textContent = doneCount === all.length && all.length ? 'done' : 'left';
  const frac = all.length ? doneCount / all.length : 0;
  $('ring-fg').style.strokeDashoffset = 194.8 * (1 - frac);
  $('prog-sub').textContent =
    state.hydrating ? '⏳ Checking the server for records already saved today…'
    : failed ? `❗ ${failed} record${failed > 1 ? 's' : ''} not saved — tap the red card to retry`
    : state.hydrateError ? '⚠ Could not check the server for saved records — reload before capturing'
    : all.length === 0 ? 'No delivery merchants at this site yet'
    : doneCount === all.length ? 'Round complete — every merchant recorded 🎉'
    : `${doneCount} of ${all.length} captured · tap to continue`;
  /* flags on today's saved rows (CHECK / NO_BASELINE): worth one glance now,
     not a dig through Review later. Wording "to check" — not "error": most
     flags turn out to be a wrong-day photo, nobody did anything wrong. */
  const flags = Object.values(state.records)
    .filter((r) => r && r.saved && r.billingFlag && r.billingFlag !== 'OK').length;
  const flagEl = $('prog-flag');
  flagEl.classList.toggle('hidden', flags === 0);
  flagEl.textContent = flags ? `⚑ ${flags} to check` : '';

  /* ---- Desktop dashboard (>=900px) ---------------------------------------
     The phone never sees any of this: the container carries an inline
     display:none and only the width query turns it on. Every figure below is
     computed from state.records with the SAME formula the table row uses, so
     the header cards can never disagree with the column underneath them.
     Nothing here is invented — no sparkline, no trend arrow, because the
     checklist does not load history. -------------------------------------- */
  const dash = $('ck-dash');
  if (dash) {
    const rowTotal = (r) => Object.values(r.channels || {}).reduce((sum, c) =>
      sum + Number(c.finalGmv ?? c.gmv ?? 0)
          + (c.extras || []).reduce((t, e) => t + Number(e.gmv || 0), 0), 0);
    const rowOrders = (r) => Object.values(r.channels || {}).reduce((sum, c) =>
      sum + Number(c.finalOrders ?? c.orders ?? 0), 0);

    const live = all.map((m) => ({ m, r: state.records[m.id] }))
      .filter((x) => x.r && x.r.saved && x.r.status === 'Operated');
    const gmv = live.reduce((s, x) => s + rowTotal(x.r), 0);
    const orders = live.reduce((s, x) => s + rowOrders(x.r), 0);

    /* per-platform split, keyed off whatever channels the site actually has */
    const byCh = {};
    live.forEach((x) => Object.entries(x.r.channels || {}).forEach(([k, c]) => {
      byCh[k] = (byCh[k] || 0) + Number(c.finalGmv ?? c.gmv ?? 0)
        + (c.extras || []).reduce((t, e) => t + Number(e.gmv || 0), 0);
    }));
    const chans = Object.entries(byCh).sort((a, b) => b[1] - a[1]);

    const card = (k, v, sub, cls) =>
      `<div class="kpi${cls ? ' ' + cls : ''}"><span class="kpi-k">${k}</span>` +
      `<b class="kpi-v">${v}</b><span class="kpi-s">${sub}</span></div>`;

    const pct = all.length ? Math.round(live.length / all.length * 100) : 0;
    const kpis =
      card('Tonight\u2019s GMV', money(gmv), `${live.length} of ${all.length} kitchens recorded`) +
      card('Round progress', pct + '%', left ? `${left} still to capture` : 'Round complete', left ? '' : 'is-done') +
      card('Orders', orders.toLocaleString('en-SG'), 'across recorded kitchens') +
      card('To check', String(flags), flags ? 'flagged rows in tonight\u2019s round' : 'nothing flagged', flags ? 'is-flag' : '');

    dash.innerHTML = `<div class="kpi-row">${kpis}</div>`;

    const side = $('ck-side');
    if (side) {
      const split = chans.length
        ? chans.map(([k, v]) => {
            const meta = CH_META[k] || { name: k, cls: 'other' };
            const share = gmv ? Math.round(v / gmv * 100) : 0;
            return `<div class="split-row ch-${meta.cls}">` +
              `<span class="split-k">${esc(meta.name)}</span>` +
              `<span class="split-bar"><i style="width:${share}%"></i></span>` +
              `<span class="split-v">${money(v)}<small>${share}%</small></span></div>`;
          }).join('')
        : '<p class="dash-empty">Platform split appears once a kitchen is recorded.</p>';

      const openList = all.filter((m) => !merchantDone(m)).slice(0, 8);
      const remaining = openList.length
        ? openList.map((m) => `<div class="rem-row"><span class="rem-k">${esc(m.kitchen || '')}</span>` +
            `<span class="rem-n">${esc(m.brand)}</span></div>`).join('')
        : '<p class="dash-empty">Every kitchen on this site has been recorded.</p>';

      side.innerHTML =
        '<section class="panel"><header class="panel-h"><h3>By platform</h3>' +
          '<span class="panel-sub">tonight</span></header>' +
          `<div class="panel-b">${split}</div></section>` +
        '<section class="panel"><header class="panel-h"><h3>Still to capture</h3>' +
          `<span class="panel-sub">${left}</span></header>` +
          `<div class="panel-b">${remaining}</div></section>`;
    }
  }

  // S12's dine-in arrives once a month as one sheet — its own entry, above the round
  /* Tenant amendment requests (portal): a card above the round, one tap to the
     inbox. Fetched beside today's records in hydrateTodayInner. */
  const amWrap = $('amend-entry');
  if (amWrap) {
    const pend = state.amendments || [];
    amWrap.classList.toggle('hidden', pend.length === 0);
    if (pend.length) {
      const first = pend[0];
      $('amend-entry-title').textContent = pend.length === 1
        ? `${first.brand} submitted an amendment request`
        : `${pend.length} amendment requests waiting`;
      $('amend-entry-sub').textContent = pend.length === 1
        ? `${first.kitchen} · ${first.salesDate} · ${CH_META[first.channel] ? CH_META[first.channel].name : first.channel} · tap to review`
        : pend.slice(0, 3).map((a) => a.brand).join(', ') + (pend.length > 3 ? '…' : '') + ' · tap to review';
      amWrap.onclick = openInbox;
    }
  }
  renderNights();
  const diWrap = $('dinein-entry');
  if (diWrap) {
    const show12 = state.site.id === 'S12';
    diWrap.classList.toggle('hidden', !show12);
    if (show12) diWrap.onclick = openDinein;
  }
  $('sec-morning-label').classList.toggle('hidden', overnight.length === 0);
  $('list-morning').innerHTML = overnight.map((m) => {
    const bm = state.baselineMeta[m.id] || {};
    const reading = baselineReading(m);
    /* Same word-and-time slot as the evening list (9 Aug): short, so the
       brand name never gets squeezed into an ellipsis. */
    const st = bm.saved ? ['done',
        bm.savedStatus === 'Not operated' ? '✓ Not operated'
        : bm.savedStatus === 'No Sales' ? '✓ no sales'
        : `✓ ${hhmm(bm.savedAt) || 'recorded'}`]
      : bm.inFlight ? ['pending', '⬆ saving…']
      : bm.error ? ['flagred', ic('bang') + ' not saved']
      : reading ? ['pending', ic('loader') + ' reading…']
      : baselineHasShots(m) ? ['flag', ic('dot') + ' confirm']
      : ['flag todo', drawnOver ? '○ 10 am photo?' : '○ shoot opening'];
    return `<div class="merchant-card ${bm.error ? 'failed' : ''}" data-id="${esc(m.id)}" data-mode="baseline">
      <div class="m-kitchen">${esc(m.kitchen)}</div>
      <div class="m-info"><div class="m-name">${esc(m.brand)}</div>
        <div class="m-tags"><span class="tag h24">24 HR</span></div></div>
      <div class="m-status ${st[0]}">${st[1]}</div>
    </div>`;
  }).join('');

  if (all.length === 0 && state.catalogError) {
    $('list-evening').innerHTML = `<div class="empty-note">${ic('alert')} Could not load the merchant list (${esc(state.catalogError)}).<br>
      <button class="btn-primary" id="btn-merchants-retry" style="margin-top:12px">Try again</button></div>`;
    $('btn-merchants-retry').onclick = retryMerchants;
    return;
  }
  if (all.length === 0) {
    $('list-evening').innerHTML = state.merchants.length
      ? `<div class="empty-note">${ic('tag')} All brands at this site are disabled.<br>
        <small>Re-enable them via ${ic('menu')} → Manage brands — nothing needs to be re-created.</small></div>`
      : `<div class="empty-note">${ic('archive')} No merchants at this site yet.<br>
        <small>Add the first one via ${ic('menu')} → Add new brand — it appears here right away.</small></div>`;
    return;
  }
  $('list-evening').innerHTML = all.map((m) => {
    const r = state.records[m.id];
    const done = merchantDone(m);
    /* Status column carries word AND time in one slot (design call, 9 Aug):
       a saved row shows WHEN it was captured — the audit trail made visible —
       while an open row shows the action word. Colour-blind safe by text. */
    let status = '<span class="m-status pending todo">○ capture</span>';
    if (r && r.inFlight) {
      status = '<span class="m-status pending">⬆ saving…</span>';
    } else if (r && saveFailed(r)) {
      // short: the long form squeezed the brand name to 66px at 390px, and it
      // is the failed rows whose name matters most (audit, 11 Aug)
      status = '<span class="m-status flagred">' + ic('bang') + ' not saved</span>';
    } else if (done && r.status === 'Operated') {
      const tot = Object.values(r.channels).reduce((s, c) =>
        s + Number(c.finalGmv ?? c.gmv ?? 0) + (c.extras || []).reduce((t, e) => t + Number(e.gmv || 0), 0), 0);
      const when = hhmm(r.savedAt);
      const flagMark = r.billingFlag && r.billingFlag !== 'OK' ? ' <i class="m-flag">⚑</i>' : '';
      status = `<div style="text-align:right"><div class="m-status done">✓ ${when || 'saved'}${flagMark}</div><div class="m-total">${money(tot)}</div></div>`;
    } else if (done) {
      status = `<span class="m-status done">✓ ${esc(r.status)}</span>`;
    } else if (r && r.draft) {
      status = (r.pending || 0) > 0
        ? '<span class="m-status pending">' + ic('loader') + ' reading…</span>'
        : '<span class="m-status flag">' + ic('dot') + ' confirm readings</span>';
    }
    const tags = [
      m.overnight ? '<span class="tag h24">24 HR</span>' : '',
      m.type === 'Cloud Retail' ? '<span class="tag retail">CLOUD RETAIL</span>' : '',
      m.aigens ? '<span class="tag aigens">AIGENS</span>' : '',
    ].join('');
    /* Yellow edge = in-progress work not yet saved (photo taken, reading, or
       waiting for confirm) — it stays lit until the row is actually committed,
       not just for the few seconds the AI is reading (Ernest, 10 Aug). */
    const workingOn = !!(r && r.draft);
    return `<div class="merchant-card ${done ? 'done' : ''} ${workingOn ? 'reading-now' : ''}" data-id="${esc(m.id)}" data-mode="evening">
      <div class="m-kitchen">${esc(m.kitchen)}</div>
      <div class="m-info"><div class="m-name">${esc(m.brand)}</div><div class="m-tags">${tags}</div></div>
      ${status}
    </div>`;
  }).join('');

  // its own cards only: this runs when a read lands, and Review's cards may be on screen by then
  $('view-checklist').querySelectorAll('.merchant-card[data-mode]').forEach((c) => c.onclick = () => openCapture(c.dataset.id, c.dataset.mode));
}

/* ---------- the nights before (Ernest, 27 Dec) ----------
   Who has no record from last night stands above tonight's list, and one tap opens that day's form. The opening
   readings of the morning stay first and keep their place when the names come in: they cannot wait. An earlier
   night of the week stays there as well until it is filled in. Missing means what it means in Review's month: the
   brand has a record on an earlier day of that week, so one that has only just joined is not. */
const lastNights = { read: null,              // the read that is on its way; the list never waits for it
                     rows: null,              // what the last answered one brought
                     failed: '',              // why the last one brought nothing
                     all: false,              // every name of a long night is shown
                     tap: null };             // the card whose day is being read
const NIGHTS_SHOWN = 4;                       // more names than that is a night nobody recorded: the rest opens on a tap
async function readNights() {
  if (state.site.id === CATERING_SITE) return;
  const read = lastNights.read = {};
  await readRows(read, dateForOffset(REVIEW_CHIP_DAYS), dateForOffset(1));
  if (lastNights.read !== read) return;                   // another site or day by now, or a newer read
  lastNights.read = null;
  lastNights.failed = read.error || '';
  if (read.rows) lastNights.rows = read.rows;
  renderNights();
}
function openNights() {                       // [offset, who has no record], last night first
  if (!lastNights.rows) return [];
  const on = recordDays(lastNights.rows);
  return [...Array(REVIEW_CHIP_DAYS)].map((_, i) => {
    // state.history: what this phone has saved or read since. Unsaved work stays in sight, because logging out asks about it
    const o = i + 1, here = state.history[o] || {};
    return [o, state.merchants.filter((m) => !m.disabled && !(here[m.id] || {}).saved
      && (isGap(m, dateForOffset(o), on[m.id] || []) || recBusy(here[m.id])))];
  }).filter(([, list]) => list.length);
}
/* The tablets open on today. GrabFood goes back day by day, the foodpanda screen only to yesterday, by the calendar. */
const wasYesterday = (offset) => daysBetween(nowStamp().slice(0, 10), dateForOffset(offset)) === 1;
function renderNights() {
  const wrap = $('nights');
  if (!wrap) return;                                      // the page of the version before, for some minutes after a release
  const days = openNights(), failed = !lastNights.rows && lastNights.failed, { tap } = lastNights;
  wrap.classList.toggle('hidden', !days.length && !failed);
  wrap.innerHTML = failed ? `<p class="ab-note">${ic('alert')} Could not check last night's records (${esc(failed)}).</p>
      <button type="button" class="chip" id="nights-retry"${lastNights.read ? ' disabled>Checking…' : '>Try again'}</button>`
    : days.map(([o, list]) => {
      const few = lastNights.all || list.length <= NIGHTS_SHOWN ? list : list.slice(0, NIGHTS_SHOWN - 1);
      const date = esc(bizDayLabel(dateForOffset(o))), count = `${list.length} not recorded`;
      return `<section class="ck-panel">
        <div class="section-label">${ic('alert')} ${o === 1 ? `Last night <span class="sec-hint">${date} · ${count}</span>` : `${date} <span class="sec-hint">${count}</span>`}</div>
        ${wasYesterday(o) && list.some((m) => coreFor(m).includes('fp')) ? `<p class="ab-note">Please do this today: tomorrow the foodpanda screen cannot show ${esc(dayLabel(o))} any more.</p>` : ''}
        <div class="merchant-list">${few.map((m) => {
          const r = (state.history[o] || {})[m.id];
          const st = tap && tap.mid === m.id && tap.offset === o ? ['pending', ic('loader') + ' loading…']
            : r && r.inFlight ? ['pending', '⬆ saving…']
            : saveFailed(r) ? ['flagred', ic('bang') + ' not saved']
            : recBusy(r) ? ['flag', ic('dot') + ' not saved yet']
            : ['flag', '＋ add'];
          return `<div class="merchant-card" data-id="${esc(m.id)}" data-night="${o}">
            <div class="m-kitchen">${esc(m.kitchen)}</div>
            <div class="m-info"><div class="m-name">${esc(m.brand)}</div><div class="m-tags"><span class="tag amend">${esc(dayLabel(o))}</span>${m.overnight ? '<span class="tag h24">24 HR</span>' : ''}${m.type === 'Cloud Retail' ? '<span class="tag retail">CLOUD RETAIL</span>' : ''}</div></div>
            <span class="m-status ${st[0]}">${st[1]}</span></div>`;
        }).join('')}</div>
        ${few.length < list.length ? `<button type="button" class="nights-all">Show all ${list.length}</button>` : ''}
      </section>`;
    }).join('');
  if (failed) $('nights-retry').onclick = () => { readNights(); renderNights(); };
  wrap.querySelectorAll('.merchant-card').forEach((c) => c.onclick = () => addNight(c.dataset.id, Number(c.dataset.night)));
  wrap.querySelectorAll('.nights-all').forEach((b) => b.onclick = () => { lastNights.all = true; renderNights(); });
}
/* The form opens only after that day was read again: an entry saved from another phone meanwhile would come up as an
   empty form, and saving that would replace it. */
async function addNight(mid, offset) {
  const tap = lastNights.tap = { mid, offset }, typed = recBusy(recordsFor(offset)[mid]);
  renderNights();
  resetReview();                                          // a day of a month left open there would take this read for its own
  const here = await loadDay(offset);
  if (lastNights.tap !== tap) return;                     // tapped again, here or on another card, or something else was opened
  lastNights.tap = null;
  renderNights();
  if (!here || $('view-checklist').classList.contains('hidden')) return;
  const m = findMerchant(mid), rec = recordsFor(offset)[mid], { error } = rv.reads[offset];
  if (error) toast(`⚠ ${bizDayLabel(dateForOffset(offset))} could not be read from the server (${error}). Try again in a moment`);
  else if (!rec || !rec.saved) openCapture(mid, 'evening', offset);
  // when somebody else's entry has replaced figures that were typed here, fillDay() has said so already
  else if (!typed || rec.staffName === state.staff.name) toast(`↻ ${m.brand} was already saved${rec.staffName ? ` by ${rec.staffName}` : ''}`);
}
$('btn-logout').onclick = () => attemptLogout();
function logout() {
  liveStop();
  setSession('');
  state.reauth = null;
  state.staff = null;   // else beforeunload guards a session the user discarded
  state.pin = '';
  state.pinFirst = '';
  state.history = {};
  resetReview();
  forgetChecker();
  paintPin();
  renderResume();       // the person who just logged out is now the top card
  loginStep('site');
  show('view-login');
}

/* ---------- menu ---------- */
$('btn-menu').onclick = () => {
  /* Sales reports are permissioned per person (Staff col H, granted by the
     manager). No permission -> no entry; the server 403s regardless. */
  ['menu-billing', 'menu-checker'].filter($).forEach((id) =>
    $(id).classList.toggle('hidden', !(state.staff && state.staff.reports)));
  $('menu-overlay').classList.remove('hidden');
};
$('menu-cancel').onclick = () => $('menu-overlay').classList.add('hidden');
$('menu-overlay').onclick = (e) => { if (e.target === $('menu-overlay')) $('menu-overlay').classList.add('hidden'); };
$('menu-logout').onclick = () => { $('menu-overlay').classList.add('hidden'); attemptLogout(); };
$('menu-pin').onclick = () => { $('menu-overlay').classList.add('hidden'); openPinChange(); };
$('menu-site').onclick = () => { $('menu-overlay').classList.add('hidden'); attemptSiteSwitch(); };

/* ---------- change my PIN (Ernest 30 Jul) ---------- */
function pcValid() {
  const o = $('pc-old').value, n = $('pc-new').value, n2 = $('pc-new2').value;
  const mismatch = n.length === 4 && n2.length === 4 && n !== n2;
  const sameAsOld = n.length === 4 && o.length === 4 && n === o;
  $('pc-note').textContent = mismatch ? "The two new PINs don't match"
    : sameAsOld ? 'The new PIN is the same as the current one' : '';
  $('pc-note').classList.toggle('hidden', !mismatch && !sameAsOld);
  return /^\d{4}$/.test(o) && /^\d{4}$/.test(n) && n === n2 && n !== o;
}
function openPinChange() {
  ['pc-old', 'pc-new', 'pc-new2'].forEach((id) => { $(id).value = ''; });
  $('pc-note').classList.add('hidden');
  $('pc-submit').disabled = true;
  $('pc-submit').textContent = 'Change PIN';
  $('pinchange-overlay').classList.remove('hidden');
}
['pc-old', 'pc-new', 'pc-new2'].forEach((id) => {
  $(id).oninput = () => { $('pc-submit').disabled = !pcValid(); };
});
$('pc-cancel').onclick = () => $('pinchange-overlay').classList.add('hidden');
$('pc-submit').onclick = async () => {
  if (!pcValid()) return;
  $('pc-submit').disabled = true;
  $('pc-submit').textContent = 'Changing…';
  try {
    const r = await api('/api/staff/pin/change', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ staffId: state.staff.id, oldPin: $('pc-old').value,
        newPin: $('pc-new').value }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    $('pinchange-overlay').classList.add('hidden');
    toast('PIN changed ✓ — use the new PIN from your next login');
  } catch (e) {
    $('pc-note').textContent = e.message;
    $('pc-note').classList.remove('hidden');
    $('pc-submit').disabled = false;
    $('pc-submit').textContent = 'Change PIN';
  }
};
$('menu-addbrand').onclick = () => { $('menu-overlay').classList.add('hidden'); openAddBrand(); };
$('menu-review').onclick = () => { $('menu-overlay').classList.add('hidden'); openReview(); };
$('menu-brands').onclick = () => { $('menu-overlay').classList.add('hidden'); openBrands(); };

/* ---------- manage brands (disable / re-enable, never delete) ---------- */
function openBrands() {
  $('mb-sub').textContent = `${state.site.name} · ${state.site.id}`;
  renderBrands();
  show('view-brands');
}
$('btn-brands-back').onclick = () => { backToChecklist(); };
function renderBrands() {
  const list = state.merchants;   // full roster incl. disabled, kitchen order
  $('mb-list').innerHTML = list.length ? list.map((m) => `
    <div class="mb-card ${m.disabled ? 'off' : ''}">
      <div class="mb-top">
        <div class="m-kitchen">${esc(m.kitchen)}</div>
        <div class="mb-name">${esc(m.brand)}</div>
        <button class="mb-state ${m.disabled ? 'off' : 'on'}" data-id="${esc(m.id)}"
          title="${m.disabled ? 'Disabled — tap to bring it back into capture' : 'Active — tap to hide it from new capture'}">${m.disabled ? 'Disabled' : 'Active'}</button>
      </div>
      <div class="mb-ctl">
        <div class="mb-switches">
          <button class="mb-ch ${m.grabOn !== false ? 'on' : ''}" data-ch="grab" data-id="${esc(m.id)}">Grab</button>
          <button class="mb-ch ${m.fpOn !== false ? 'on' : ''}" data-ch="fp" data-id="${esc(m.id)}">foodpanda</button>
          <button class="mb-ch ${m.catering ? 'on' : ''}" data-ch="catering" data-id="${esc(m.id)}">Catering</button>
          <button class="mb-moon ${m.overnight ? 'on' : ''}" data-id="${esc(m.id)}" title="Operates outside 10 am – 10 pm — needs a daily opening GMV shot">${ic('moon')} 24 h</button>
        </div>
      </div>
    </div>`).join('') : `<p class="ab-note">No brands at ${esc(state.site.name)} (${esc(state.site.id)}) yet — this list fills up once the first brand is added via ☰ → Add new brand.</p>`;

  /* Both toggles write the SFDC ID Map for real (col I Overnight / col J
     Disabled): optimistic flip, revert loudly if the server says no. */
  const patchFlag = async (m, body, revert) => {
    try {
      const r = await api('/api/merchants', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facility: m.site, kitchen: m.kitchen, brand: m.brand, sfdcId: m.sfdcId || '', ...body }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    } catch (e) {
      revert();
      toast(`❗ Change NOT saved — ${e.message}`);
    }
    renderBrands();
    renderChecklist();
  };
  $('mb-list').querySelectorAll('.mb-ch').forEach((b) => b.onclick = async () => {
    const m = findMerchant(b.dataset.id);
    const src2 = DATA.merchants.find((x) => x.site === m.site && x.kitchen === m.kitchen && x.brand === m.brand);
    const ch = b.dataset.ch;
    const key = ch === 'grab' ? 'grabOn' : ch === 'fp' ? 'fpOn' : 'catering';
    const next = ch === 'catering' ? !m.catering : !(m[key] !== false);
    if (ch !== 'catering') {
      const otherOn = ch === 'grab' ? m.fpOn !== false : m.grabOn !== false;
      if (!next && !otherOn) { toast('A brand needs at least one delivery channel — disable the brand instead'); return; }
    }
    m[key] = src2[key] = next;
    renderBrands();
    try {
      const r = await api('/api/merchants', { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facility: m.site, kitchen: m.kitchen, brand: m.brand, sfdcId: m.sfdcId || '', [ch]: next }) });
      if (!r.ok) throw new Error(detailText(await r.json().catch(() => ({})), `HTTP ${r.status}`));
      toast(`${m.brand}: ${ch === 'grab' ? 'GrabFood' : ch === 'fp' ? 'foodpanda' : 'Catering'} ${next ? 'on' : 'off'} ✓`);
    } catch (e) {
      m[key] = src2[key] = !next;
      renderBrands();
      toast(`❗ Could not update ${m.brand} — ${e.message}`);
    }
  });
  $('mb-list').querySelectorAll('.mb-moon').forEach((b) => b.onclick = () => {
    const m = findMerchant(b.dataset.id);
    const src = DATA.merchants.find((x) => x.site === m.site && x.kitchen === m.kitchen && x.brand === m.brand);
    const next = !m.overnight;
    m.overnight = src.overnight = next || undefined;
    renderBrands();
    toast(next ? `${m.brand} marked outside-hours 🌙 — daily opening GMV shot needed`
               : `${m.brand} back to normal hours`);
    patchFlag(m, { overnight: next }, () => { m.overnight = src.overnight = !next || undefined; });
  });
  $('mb-list').querySelectorAll('.mb-state').forEach((b) => b.onclick = () => {
    const m = findMerchant(b.dataset.id);
    const src = DATA.merchants.find((x) => x.site === m.site && x.kitchen === m.kitchen && x.brand === m.brand);
    const next = !m.disabled;
    m.disabled = src.disabled = next || undefined;
    renderBrands();
    toast(next ? `${m.brand} disabled — hidden from new capture, history kept` : `${m.brand} re-enabled ✓`);
    patchFlag(m, { disabled: next }, () => { m.disabled = src.disabled = !next || undefined; });
  });
}

/* ---------- review previous days (real GMV Raw Data rows) ---------- */
const REVIEW_CHIP_DAYS = 6;          // the week the chips cover
const REVIEW_MAX_DAYS = 30;          // matches the server's EDIT_WINDOW_DAYS
const rv = { offset: 0, unmatched: {},
             reads: {},              // offset -> the read that brings that day: nothing yet, then its rows or an error
             picked: null,           // a day past the chips, reached by the picker
             month: null,            // 'YYYY-MM' while a whole month is looked at, else one day at a time
             dayOpen: false,         // one day of that month is open, not its list
             months: {},             // 'YYYY-MM' -> the read of that month; stale once a record in it was saved
             top: 0 };               // where the month's list was left, to come back to
const thisMonth = () => state.salesDate.slice(0, 7);
const lastMonth = () => dateForOffset(Number(state.salesDate.slice(8))).slice(0, 7);
/* Older days may already be billed. The server refuses to change them, so here they are view only. */
const canEditDay = (ymd) => daysBetween(businessDate(), ymd) <= REVIEW_MAX_DAYS;
/* On every open, because another phone may have saved since, and when the app goes on to another site, person
   or day. A read that is still on its way finds itself forgotten and changes nothing. */
function resetReview() {
  Object.assign(rv, { offset: 0, month: null, reads: {}, months: {}, unmatched: {} });
}
function openReview() {
  resetReview();
  loadHistory();
  show('view-review');
}
$('btn-review-back').onclick = () => {
  if (rv.month && rv.dayOpen) showMonth(rv.month, rv.top); else backToChecklist();
};

/* This site's saved rows from one day to another, in ONE call: two sheet reads, however many days it covers. */
async function readRows(read, from, to) {
  try {
    const r = await api(`/api/records?site=${state.site.id}&from=${from}&to=${to}`);
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.records) throw new Error(detailText(d, r.ok ? 'incomplete answer' : `HTTP ${r.status}`));
    read.rows = d.records;
  } catch (e) { read.error = e.message; }
}
/* One day's rows become that day's store. Baseline rows are kept separately for
   display; rows whose brand no longer matches the catalog (renamed in the sheet)
   surface as read-only. Work on this phone that is not saved yet stays as it is,
   unless the record was saved elsewhere since this phone read it: it was entered
   on older figures then, and saving it would undo the other save. */
function fillDay(offset, rows) {
  const kept = Object.entries(state.history[offset] || {}).filter(([, rec]) => recBusy(rec)
    || (rec.channels && !rec.saved));                    // a form without figures: a photo can still be on its way into it
  const day = state.history[offset] = {};
  rv.unmatched[offset] = [];
  rows.forEach((sr) => {
    const m = merchantForRow(sr);
    if (!m) rv.unmatched[offset].push(sr);
    // '_baselines' can never collide with a merchant id, and only the review renderer reads it
    else if (sr.recordType === 'baseline') (day._baselines = day._baselines || {})[m.id] = sr;
    else day[m.id] = serverRecToLocal(sr);
  });
  kept.forEach(([mid, rec]) => {
    const was = day[mid], mine = was && was.staffName === state.staff.name;
    if (!recBusy(rec)) rec.status = 'Operated';          // one that was only tapped is not chosen for whoever comes next
    // saved elsewhere: neither the row this phone had read (rec.row), nor what it has saved itself since (amendedBy)
    const newer = was && !rec.inFlight
      && (!rec.saved || (JSON.stringify(rec.row) !== JSON.stringify(was.row) && !(rec.amendedBy && mine)));
    if (!newer) day[mid] = rec;
    else if (!mine && recBusy(rec)) toast(`↻ ${was.row.brand}: ${was.staffName} saved this record first. Your change was not saved — check the figures`);
  });
}
const rowsOn = (rows, offset) => rows.filter((sr) => sr.salesDate === dateForOffset(offset));

/* Pull the last 6 business days for this site in ONE call and bucket them by offset. */
async function loadHistory() {
  const read = {}, days = [];
  for (let o = 1; o <= REVIEW_CHIP_DAYS; o++) if (!(rv.reads[o] || {}).rows) days.push(o);
  days.forEach((o) => { rv.reads[o] = read; });
  renderReview();
  await readRows(read, dateForOffset(REVIEW_CHIP_DAYS), dateForOffset(1));
  const mine = days.filter((o) => rv.reads[o] === read);       // the month may have brought one of them first
  if (read.rows) mine.forEach((o) => fillDay(o, rowsOn(read.rows, o)));
  if (mine.length) renderReview();
}

/* One day beyond the chip week. loadHistory pulls the whole week in a single
   call because those days are read constantly; a picked day is one date, asked
   for on demand, and cached so flipping back to it costs nothing. */
async function loadDay(offset) {              // -> false when the phone has gone on to something else meanwhile
  const read = rv.reads[offset] = {};
  renderReview();
  await readRows(read, dateForOffset(offset), dateForOffset(offset));
  if (rv.reads[offset] !== read) return false;
  if (read.rows) fillDay(offset, read.rows);
  renderReview();
  return true;
}
function showDay(offset) {                    // by day; a read that failed is tried again
  rv.offset = offset;
  const read = rv.reads[offset];
  if (!offset || (read && !read.error)) renderReview();
  else if (offset > REVIEW_CHIP_DAYS) loadDay(offset);
  else loadHistory();
}

/* ---------- a whole month: this one up to yesterday, or the one before (Ernest, 23 Dec) ----------
   One call brings the month. Its list shows a line per day; a day opens out of the same answer, and a record
   opens as it does by day, or view only once the day is past the server's edit window. */
function monthDays(ym) {                      // its days that are over, newest first, as offsets
  const days = [];
  for (let o = 1; dateForOffset(o) >= `${ym}-01`; o++) if (dateForOffset(o).startsWith(ym)) days.push(o);
  return days;
}
function showMonth(ym, top = 0) {
  Object.assign(rv, { month: ym, dayOpen: false, top });
  drawMonth();
}
function showMonthDay(ym, offset) {
  Object.assign(rv, { month: ym, dayOpen: true, offset });
  drawMonth();
}
function drawMonth() {                        // the month's list, or its open day; read first where that is needed
  const mo = rv.months[rv.month];
  if (!mo || mo.stale || mo.error) { loadMonth(rv.month); return; }
  renderReview();
  window.scrollTo(0, rv.dayOpen ? 0 : rv.top);
}
/* The read starts one day early, on the last day of the month before. That day is not shown: a brand with a
   record there was already open, which makes a gap on the 1st visible as one. */
async function loadMonth(ym) {
  const mo = rv.months[ym] = {}, days = monthDays(ym);
  if (!days.length) mo.rows = [];             // on the 1st no day of this month is over yet
  renderReview();
  if (mo.rows) return;
  await readRows(mo, dateForOffset(days[days.length - 1] + 1), dateForOffset(days[0]));
  if (rv.months[ym] !== mo || rv.month !== ym || $('view-review').classList.contains('hidden')) return;
  renderReview();
  window.scrollTo(0, rv.dayOpen ? 0 : rv.top);
}
/* What a night counts for, the way Monthly billing adds it up: Grab and foodpanda after the opening GMV of a
   24-hour kitchen (the server's figure), the other channels as recorded. A reading the opening GMV could not be
   deducted from has no such figure. It is in no total, and the list says so. Text in a cell counts 0, as there. */
const notCounted = (sr) => CORE.filter((ch) => sr.recordType === 'closing'
  && sr.channels[ch] && sr.channels[ch].gmv !== '' && !sr.billables[ch]);
function nightFigures(sr) {
  const parts = [...Object.values(sr.billables),
    ...Object.entries(sr.channels).filter(([ch]) => !CORE.includes(ch)).map(([, c]) => c)];
  return { orders: parts.reduce((t, c) => t + (Number(c.orders) || 0), 0),
           gmv: parts.reduce((t, c) => t + (Number(c.gmv) || 0), 0) };
}
/* A day's closings the way the list counts them, and how many of them have a figure that is not counted. */
function dayFigures(rows) {
  const sums = rows.map(nightFigures);
  const total = (f) => sums.reduce((t, x) => t + x[f], 0);
  return { orders: total('orders'), gmv: total('gmv'), open: rows.filter((sr) => notCounted(sr).length).length };
}
/* The dine-in of a month, or a catering order, can be all that a row holds. The evening's own figures are missing
   then, which its total does not show. */
function noEvening(sr) {
  const m = sr.recordType === 'closing' && sr.status === 'Operated' && merchantForRow(sr);
  return !!m && coreFor(m).length > 0 && !CORE.some((ch) => sr.channels[ch]);
}
/* Who has no record on a day. A brand that joined later is not missing before its first one, and one that is
   disabled by now is not missing after its last. */
function recordDays(rows) {                   // merchant id -> the days it has a record on
  const on = {};
  rows.forEach((sr) => {
    const m = sr.recordType === 'closing' && merchantForRow(sr);
    if (m) (on[m.id] = on[m.id] || []).push(sr.salesDate);
  });
  return on;
}
const isGap = (m, ymd, on) => !on.includes(ymd) && on.some((d) => d < ymd)
  && (!m.disabled || on.some((d) => d > ymd));
const firstOn = (on) => dayLabel(offsetForDate([...on].sort()[0]));

function renderMonth(rows) {
  const name = esc(monthLabel(rv.month));
  const days = monthDays(rv.month);
  const nights = rows.filter((sr) => sr.recordType === 'closing' && sr.salesDate.startsWith(rv.month));
  if (!nights.length) {
    $('rv-list').innerHTML = `<p class="ab-note" style="margin-top:14px">${days.length ? `No records saved in ${name}.`
      : `${name} starts today. Its days show here from tomorrow.`}</p>`;
    return;
  }
  const on = recordDays(rows);
  const firstLocked = days.find((o) => !canEditDay(dateForOffset(o)));
  const names = (list) => `${esc(list.slice(0, 2).join(', '))}${list.length > 2 ? ` +${list.length - 2}` : ''}`;
  const list = days.map((o) => {
    const ymd = dateForOffset(o);
    const day = nights.filter((sr) => sr.salesDate === ymd), sum = dayFigures(day);
    const gaps = state.merchants.filter((m) => isGap(m, ymd, on[m.id] || [])).map((m) => m.brand);
    const bare = day.filter(noEvening).map((sr) => sr.brand);
    const [y, mo, d] = ymd.split('-').map(Number);
    return (o === firstLocked ? `<div class="roster-group" style="margin-top:16px">View only · more than ${REVIEW_MAX_DAYS} days ago</div>` : '')
      + `<div class="merchant-card" data-o="${o}"><div class="m-kitchen">${d}</div>
        <div class="m-info"><div class="m-name">${new Date(y, mo - 1, d).toLocaleDateString('en-SG', { weekday: 'long' })}</div>
          <div class="m-tags">${day.length ? `<span class="customer-meta">${day.length} record${day.length > 1 ? 's' : ''}</span>` : '<span class="rv-gap">nothing saved</span>'}
            ${day.some((sr) => sr.channels.dinein || sr.channels.promodinein) ? '<span class="tag retail">incl. dine-in</span>' : ''}
            ${sum.open ? `<span class="tag flagwarn">${ic('alert')} ${sum.open} not counted</span>` : ''}
            ${bare.length ? `<span class="rv-gap">no Grab / foodpanda: ${names(bare)}</span>` : ''}
            ${day.length && gaps.length ? `<span class="rv-gap">no record: ${names(gaps)}</span>` : ''}</div></div>
        <div style="text-align:right"><div class="m-status done">${day.length ? `${sum.orders} orders` : ''}</div>
          <div class="m-total">${day.length ? money(sum.gmv) : '—'}</div></div>
        <span class="rv-chev">›</span></div>`;
  }).join('');
  const never = state.merchants.filter((m) => !m.disabled && !on[m.id]).map((m) => m.brand);
  // joined then, or left out until then: the month cannot tell, so it says when they start
  const late = state.merchants.filter((m) => on[m.id] && on[m.id].every((d) => d > `${rv.month}-01`))
    .map((m) => `${m.brand} ${firstOn(on[m.id])}`);
  $('rv-list').innerHTML = `<div class="roster-group">${name}${rv.month === thisMonth() ? ' · up to yesterday' : ''}</div>
    <div class="list-head" style="display:none"><span>Date</span><span>Day</span><span>Orders</span><span>GMV</span><span></span></div>
    ${list}${never.length ? `<p class="ab-note">No record at all in ${name}: ${esc(never.join(', '))}.</p>` : ''}
    ${late.length ? `<p class="ab-note">First record in ${name}: ${esc(late.join(', '))}.</p>` : ''}`;
  $('rv-list').querySelectorAll('.merchant-card').forEach((c) => c.onclick = () => {
    rv.top = window.scrollY;
    showMonthDay(rv.month, Number(c.dataset.o));
  });
}
function renderReview() {
  $('rv-sub').textContent = `${state.site.name} · ${state.site.id}${!rv.month ? ''
    : ` · ${rv.dayOpen ? bizDayLabel(dateForOffset(rv.offset)) : monthLabel(rv.month)}`}`;
  // a month is read per site, and the catering entry is not one
  $('rv-modes').classList.toggle('hidden', state.site.id === CATERING_SITE);
  const modes = { day: null, this: thisMonth(), last: lastMonth() };
  $('rv-modes').querySelectorAll('button').forEach((b) => {
    const ym = modes[b.dataset.show];
    b.classList.toggle('active', rv.month === ym);
    b.setAttribute('aria-pressed', rv.month === ym);
    b.onclick = () => {
      if (ym) { showMonth(ym); return; }
      rv.month = null;
      showDay(0);
    };
  });
  ['rv-dates', 'rv-pick'].forEach((id) => $(id).classList.toggle('hidden', !!rv.month));
  const days = [...Array(REVIEW_CHIP_DAYS + 1)].map((_, i) => ({ offset: i, label: dayLabel(i) }));
  // a picked day sits at the end as its own chip, so the reader can see which
  // day they are on and tap back to it after visiting the week
  if (rv.picked && rv.picked > REVIEW_CHIP_DAYS) days.push({ offset: rv.picked, label: dayLabel(rv.picked) });
  $('rv-dates').innerHTML = days.map((d) =>
    `<button class="chip ${rv.offset === d.offset ? 'active' : ''}" data-o="${d.offset}">${esc(d.label)}</button>`).join('');
  $('rv-dates').querySelectorAll('.chip').forEach((b) => b.onclick = () => showDay(+b.dataset.o));

  const pick = $('rv-date');
  if (pick) {
    pick.max = dateForOffset(1);                  // yesterday; today is the round itself
    pick.min = [dateForOffset(REVIEW_MAX_DAYS), `${lastMonth()}-01`].sort()[0];
    pick.value = rv.offset ? dateForOffset(rv.offset) : '';
    pick.onchange = () => {
      if (!pick.value) return;
      const off = offsetForDate(pick.value);
      if (off < 1 || pick.value < pick.min) {
        toast(`Pick a date within the last ${REVIEW_MAX_DAYS} days or last month`);
        pick.value = rv.offset ? dateForOffset(rv.offset) : '';
        return;
      }
      if (!canEditDay(pick.value)) { showMonthDay(pick.value.slice(0, 7), off); return; }
      rv.picked = off > REVIEW_CHIP_DAYS ? off : null;
      showDay(off);
    };
  }

  const mo = rv.months[rv.month];                  // undefined while one day at a time is looked at
  const read = mo || rv.reads[rv.offset];
  if (mo || rv.offset) {                           // today's records are on this phone already
    if (read.error) {
      $('rv-list').innerHTML = `<p class="ab-note" style="margin-top:14px">⚠ Could not load history (${esc(read.error)}).</p>
        <button class="btn-primary" id="rv-retry" style="margin-top:10px">Try again</button>`;
      $('rv-retry').onclick = () => (mo ? drawMonth() : showDay(rv.offset));
      return;
    }
    if (!read.rows) {
      $('rv-list').innerHTML = '<p class="ab-note" style="margin-top:14px"><span class="spinner sm"></span> Loading saved records…</p>';
      return;
    }
  }
  if (mo && !rv.dayOpen) { renderMonth(mo.rows); return; }
  if (mo && rv.reads[rv.offset] !== mo) {          // the day out of the rows its list was made from
    rv.reads[rv.offset] = mo;
    fillDay(rv.offset, rowsOn(mo.rows, rv.offset));
  }

  /* Saved rows — tap to open and change (server logs every cell change). On a day
     that is view only they open to be looked at, and so do an opening reading and
     a brand that is no longer in the catalog on any day. */
  const ymd = dateForOffset(rv.offset);
  const locked = !canEditDay(ymd);
  const store = recordsFor(rv.offset);
  const isSaved = (m) => !!(store[m.id] && store[m.id].saved);
  /* Out of a month: the day's total as the month's list has it, and which card is not in it. The cards show what
     the screens said, before the opening GMV. A save here makes both old, until the month is read again. */
  const nights = mo && !mo.stale ? rowsOn(mo.rows, rv.offset).filter((sr) => sr.recordType === 'closing') : [];
  const sum = dayFigures(nights);
  const isOut = (sr) => nights.includes(sr) && notCounted(sr).length > 0;
  const isBare = (sr) => nights.includes(sr) && noEvening(sr);
  const look = [];
  const lookAt = (sr) => `data-look="${look.push(sr) - 1}"`;
  const card = (m, r, opens, note = '') => {
    const badges = note
      + (r.amendedBy ? `<span class="tag amend">✏️ amended by ${esc(r.amendedBy)}</span>`
        : r.auditEdited ? '<span class="tag amend">✏️ amended</span>' : '')
      + (isOut(r.row) ? `<span class="tag flagwarn">${ic('alert')} not counted</span>`
        : r.billingFlag && r.billingFlag !== 'OK' ? `<span class="tag flagwarn">${ic('alert')} ${esc(r.billingFlag)}</span>` : '')
      + (isBare(r.row) ? '<span class="rv-gap">no Grab / foodpanda</span>' : '')
      + (editedSinceSave(r) ? '<span class="tag flagwarn">not saved yet</span>' : '');
    const by = `<span class="customer-meta">by ${esc(r.staffName || state.staff.name)}</span>`;
    if (r.status !== 'Operated') {
      return `<div class="merchant-card done" ${opens}><div class="m-kitchen">${esc(m.kitchen)}</div>
        <div class="m-info"><div class="m-name">${esc(m.brand)}</div>
          <div class="m-tags">${by}${badges}</div></div>
        <span class="m-status done">✓ ${esc(r.status)}</span><span class="rv-chev">›</span></div>`;
    }
    const tot = Object.values(r.channels).reduce((s, c) =>
      s + Number(c.finalGmv ?? c.gmv ?? 0) + (c.extras || []).reduce((t, e) => t + Number(e.gmv || 0), 0), 0);
    const ords = Object.values(r.channels).reduce((s, c) =>
      s + Number(c.finalOrders ?? c.orders ?? 0) + (c.extras || []).length, 0);
    return `<div class="merchant-card" ${opens}><div class="m-kitchen">${esc(m.kitchen)}</div>
      <div class="m-info"><div class="m-name">${esc(m.brand)}</div>
        <div class="m-tags">${by}${badges}</div></div>
      <div style="text-align:right"><div class="m-status done">${ords} orders</div><div class="m-total">${money(tot)}</div></div>
      <span class="rv-chev">›</span>
    </div>`;
  };
  const cards = state.merchants.filter(isSaved).map((m) =>
    card(m, store[m.id], locked ? lookAt(store[m.id].row) : `data-mid="${esc(m.id)}"`)).join('');

  /* Morning baselines of that day — context for the deducted closings.
     View-only: a past baseline edit would re-open a billed comparison. */
  const strays = rv.offset ? (rv.unmatched[rv.offset] || []) : [];
  const openings = [...Object.values(store._baselines || {}), ...strays.filter((sr) => sr.recordType === 'baseline')];
  const baseCards = openings.map((sr) => {
    const chParts = Object.entries(sr.channels)
      .map(([ch, c]) => `${chName(ch)} ${c.orders || 0} · ${money(Number(c.gmv || 0))}`).join(' · ');
    const parts = [sr.status, chParts].filter(Boolean).join(' — ');
    return `<div class="merchant-card rv-base" ${lookAt(sr)}><div class="m-kitchen">${ic('sun')}</div>
      <div class="m-info"><div class="m-name">${esc(sr.brand)} — opening GMV</div>
        <div class="m-tags"><span class="customer-meta">${esc(parts)} · deducted that night · view only</span></div></div>
      <span class="rv-chev">›</span></div>`;
  }).join('');

  /* Rows whose brand no longer matches the catalog (renamed in the sheet). */
  const ghostCards = strays.filter((sr) => sr.recordType === 'closing').map((sr) =>
    card(sr, serverRecToLocal(sr), lookAt(sr), '<span class="tag off">not in the current brand list</span>')).join('');

  /* Merchants with NO record that day — one tap starts a back-fill, while the
     server still takes one and the brand is not disabled. With the month at hand
     it is known who had opened by then: a view-only day names only those, the
     others say why they are here. */
  const on = mo ? recordDays(mo.rows) : {};
  const gap = (m) => isGap(m, ymd, on[m.id] || []);
  const closed = (m) => locked || m.disabled;
  const missing = rv.offset ? state.merchants.filter((m) => !isSaved(m) && (gap(m) || !closed(m))) : [];
  const whyNone = (m) => (!mo || gap(m) ? 'nothing saved that day'
    : on[m.id] ? `first in ${monthLabel(rv.month)}: ${firstOn(on[m.id])}` : `no record in ${monthLabel(rv.month)}`);
  const missingHTML = missing.length
    ? `<div class="roster-group" style="margin-top:16px">No record for ${esc(dayLabel(rv.offset))}</div>`
      + missing.map((m) => `<div class="merchant-card rv-add ${closed(m) ? 'rv-none' : ''}" ${closed(m) ? '' : `data-mid="${esc(m.id)}"`}>
          <div class="m-kitchen">${esc(m.kitchen)}</div>
          <div class="m-info"><div class="m-name">${esc(m.brand)}</div>
            <div class="m-tags"><span class="customer-meta">${esc(whyNone(m))}</span></div></div>
          ${closed(m) ? '' : '<span class="m-status flag">＋ add record</span>'}</div>`).join('')
    : '';

  /* five cells, matching review's five-track row: the "saved by" line now sits
     under the brand rather than in its own column */
  const RV_HEAD = '<div class="list-head" style="display:none"><span>Kitchen</span><span>Brand</span><span>Orders</span><span>GMV</span><span></span></div>';
  const rvBody = cards + baseCards + ghostCards;
  $('rv-list').innerHTML = (mo ? `<div class="roster-group">${esc(bizDayLabel(ymd))}</div>` : '')
    + (nights.length ? `<p class="ab-note rv-sum">Day total <b>${sum.orders} orders · ${money(sum.gmv)}</b>${
      nights.some((sr) => sr.baselineRef && Object.keys(sr.billables).length) ? ', opening GMV deducted' : ''}${sum.open ? ` · ${sum.open} not counted` : ''}</p>` : '')
    + (locked ? viewOnly(TOO_OLD) : '')
    + (rvBody ? RV_HEAD + rvBody : (rv.offset
      ? '<p class="ab-note" style="margin-top:14px">No records saved for this day.</p>'
      : '<p class="ab-note" style="margin-top:14px">Nothing saved yet today — records appear here as you save them.</p>'))
    + missingHTML;
  $('rv-list').querySelectorAll('.merchant-card[data-mid]').forEach((c) =>
    c.onclick = () => openCapture(c.dataset.mid, 'evening', rv.offset, 'review'));
  $('rv-list').querySelectorAll('.merchant-card[data-look]').forEach((c) => c.onclick = () => {
    const sr = look[c.dataset.look];
    openRecord(sr, locked ? TOO_OLD : sr.recordType === 'baseline'
      ? "It was deducted from that night's closing. If it is wrong, tell your supervisor."
      : 'This brand is not in the current brand list. If a figure is wrong, tell your supervisor.');
  });
}

/* ---------- one saved record, to look at ----------
   Everything the server holds on it, as it holds it: figures, photos, who saved it and when, and the notes.
   Nothing on this screen changes a record. */
const TOO_OLD = `This day is more than ${REVIEW_MAX_DAYS} days ago and may already be billed. If a figure is wrong or missing, tell your supervisor.`;
const viewOnly = (why) => `<div class="baseline-banner">${ic('lock')} <b>View only.</b> ${esc(why)}</div>`;
function openRecord(sr, why) {
  const shots = [];
  const shot = (id, title, cls) => (id
    ? `<img class="${cls} tap" src="${esc(photoUrl(id))}" alt="${esc(title)}" title="Tap to view" data-shot="${shots.push([id, title]) - 1}">`
    : `<span class="${cls} none">No photo</span>`);
  const figure = (label, v, text) => `<div class="look-fig"><small>${label}</small><b>${v === '' ? '—' : text(Number(v) || 0)}</b></div>`;
  const cards = Object.entries(sr.channels).map(([ch, c]) => {
    const name = chName(ch), wm = (CH_META[ch] || {}).wm;
    const extras = c.extras || [];
    const counted = sr.baselineRef && sr.billables[ch];
    return `<div class="channel-card">
      <div class="ch-head">${wm ? `<img class="ch-wm" src="${wm}" alt="${esc(name)}">` : `<div class="ch-name">${esc(name)}</div>`}</div>
      <div class="ch-body">
        <div class="look-row">${shot(c.photoId, `${name} photo`, 'thumb')}
          ${figure('Orders', c.orders, String)}${figure('Sales', c.gmv, money)}</div>
        ${c.noSales ? `<div class="deduct-box">${ic('check')} Declared as no sales that day.</div>` : ''}
        ${extras.length ? `<p class="ab-note">Summary ${Number(c.summaryOrders)} · ${money(c.summaryGmv)} ＋ ${extras.length} pending · ${money(extras.reduce((t, e) => t + Number(e.gmv || 0), 0))}</p>`
          + extras.map((e, i) => `<div class="extra-row">${shot(e.photoId, `${name} pending order #${i + 1}`, 'x-thumb')}
            <span class="x-meta">#${i + 1}${e.orderRef ? ` · ${esc(e.orderRef)}` : ''}<em>1 order</em></span>
            <b class="look-amt">${money(e.gmv || 0)}</b></div>`).join('') : ''}
        ${counted ? `<div class="deduct-box">${ic('sun')} Opening GMV deducted: ${Number(c.orders) - Number(counted.orders)} orders · ${money(Number(c.gmv) - Number(counted.gmv))}.
          Counted: <b>${Number(counted.orders)} orders · ${money(counted.gmv)}</b></div>` : ''}
        ${notCounted(sr).includes(ch) ? `<div class="mismatch">${ic('alert')} Not counted in the day's GMV: the opening GMV could not be deducted.</div>` : ''}
      </div></div>`;
  }).join('');
  // after a correction the server holds the person who made it, next to the time of the first save
  const who = esc(sr.staff.replace(/\s*\([^)]*\)$/, ''));
  const at = `${esc(bizDayLabel(sr.timestamp.slice(0, 10)))}, ${esc(hhmm(sr.timestamp))}`;
  $('rec-brand').textContent = sr.brand;
  $('rec-sub').textContent = `${state.site.id} · ${sr.kitchen} · ${bizDayLabel(sr.salesDate)}${sr.recordType === 'baseline' ? ' · ☀️ opening GMV' : ''}`;
  $('rec-body').innerHTML = `${viewOnly(why)}
    <div class="m-tags look-tags">${sr.status ? `<span class="tag ${sr.status === 'Operated' ? 'on' : 'off'}">${esc(sr.status)}</span>` : ''}
      ${sr.edited ? '<span class="tag amend">✏️ amended</span>' : ''}
      ${sr.billingFlag && sr.billingFlag !== 'OK' ? `<span class="tag flagwarn">${ic('alert')} ${esc(sr.billingFlag)}</span>` : ''}</div>
    <p class="ab-note">${sr.edited ? `Last changed by ${who} · first saved ${at}` : `Saved by ${who} · ${at}`}</p>
    ${cards || `<p class="ab-note">No sales figures for “${esc(sr.status)}”.</p>`}
    ${sr.notes ? `<div class="roster-group">Notes</div><ul class="look-notes">${sr.notes.split('; ').map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}`;
  $('rec-body').querySelectorAll('[data-shot]').forEach((p) => p.onclick = () => {
    const [id, title] = shots[p.dataset.shot];
    showPhoto(photoUrl(id), title, { ch: null, pendingBox: null, lookOnly: true });
  });
  const y = window.scrollY;
  $('btn-record-back').onclick = () => { renderReview(); show('view-review'); window.scrollTo(0, y); };
  show('view-record');
}

/* ---------- capture ---------- */
const CH_META = {
  /* wm: official vendor wordmark (SVG in icons/, colours baked in) shown in
     the channel-card header instead of the letter block */
  grab:     { name: 'GrabFood',  cls: 'grab',   logo: 'G', hint: 'Net sales + Completed', wm: 'icons/grab-wordmark.svg', icon: 'icons/grab-icon.png' },
  fp:       { name: 'foodpanda', cls: 'fp',     logo: 'f', hint: 'All − Cancelled', wm: 'icons/foodpanda-wordmark.svg', icon: 'icons/foodpanda-icon.png' },
  others:   { name: 'Others',    cls: 'other',  logo: 'O', hint: 'AIGENS / other platforms' },
  catering: { name: 'Catering',  cls: 'cater',  logo: 'C', hint: 'Catering orders' },
  dinein:   { name: 'Dine-in',   cls: 'dinein', logo: 'D', hint: 'POS screenshot' },
  promodinein: { name: '(Promo) Dine-in', cls: 'dinein', logo: 'P', hint: 'POS screenshot' },
};
/* A channel key the server knows and this build does not (a platform added
   later) must not crash a render or a confirm sheet (review 25 Sep, #13). */
const chName = (ch) => (CH_META[ch] || { name: ch }).name;

function findMerchant(mid) { return state.merchants.find((x) => x.id === mid); }
/* A server row names its merchant by kitchen + brand. When the same brand sits
   twice in one kitchen (two contracts), the row's SFDC id decides — compared on
   the first 15 characters, since ids come as 15 or 18 digits (Oct 2026). A row
   billed to a renewal id matches neither anchor and falls back to the first.
   Brands compare without their invisible differences (a word joiner, a double
   space) and without capitals: a row that is not recognised opens as an empty
   form, and saving that makes a second row for the same day. */
const tidy = (brand) => String(brand).replace(/\u2060/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
function merchantsAt(kitchen, brand) {
  return state.merchants.filter((x) => x.kitchen === kitchen && tidy(x.brand) === tidy(brand));
}
function merchantForRow(sr) {
  const same = merchantsAt(sr.kitchen, sr.brand);
  if (same.length > 1 && sr.sfdcId) {
    const exact = same.find((x) => String(x.sfdcId || '').slice(0, 15) === String(sr.sfdcId).slice(0, 15));
    if (exact) return exact;
  }
  return same[0];
}

/* ---------- Tenant amendment inbox (portal, 1 Sep) ----------
   A licensee sent a new photo for a day already recorded. Staff open it in the
   SAME capture screen: the request's photo and AI reading are overlaid on that
   day's saved record for ONE channel, staff correct the reading like any fresh
   capture, then Approve (server overlays that channel on the row and saves it
   through the normal edit path) or Reject with a reason. Backing out restores
   the saved figures so the day's history never shows an unapproved overlay. */
const normKitchen = (k) => (String(k || '').toUpperCase() === 'CLOUDRETAIL' ? 'CR' : String(k || ''));
function daysBetween(a, b) {   // a, b 'YYYY-MM-DD' -> a − b in days
  const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(a) - p(b)) / 86400000);
}
function openInbox() {
  const list = state.amendments || [];
  $('inbox-sub').textContent = `${state.site.name} · ${list.length} waiting`;
  $('inbox-list').innerHTML = list.length ? list.map((a) => `
    <button class="inbox-card" data-id="${esc(a.id)}">
      <div class="ib-top"><b>${esc(a.brand)}</b><span class="ib-k">${esc(normKitchen(a.kitchen))}</span></div>
      <div class="ib-mid">${esc(a.salesDate)} · ${esc(CH_META[a.channel] ? CH_META[a.channel].name : a.channel)}
        · AI read ${a.aiOrders === '' || a.aiOrders == null ? '—' : esc(String(a.aiOrders)) + ' orders'}${a.aiGmv === '' || a.aiGmv == null ? '' : ' · ' + money(Number(a.aiGmv))}
        ${a.aiConfidence ? `<span class="tag ${a.aiConfidence === 'high' ? 'h24' : 'amend'}">${esc(a.aiConfidence)}</span>` : ''}</div>
      <div class="ib-sub">from ${esc(a.tenantEmail || a.account || 'licensee')}${a.filedBy ? ` · filed by ${esc(a.filedBy)}` : ''} · ${esc(a.submittedAt || '')}</div>
    </button>`).join('') : '<p class="ab-note">Nothing waiting.</p>';
  $('inbox-list').querySelectorAll('.inbox-card').forEach((b) => {
    b.onclick = () => openAmendment(list.find((a) => a.id === b.dataset.id));
  });
  show('view-inbox');
}
$('btn-inbox-back').onclick = () => backToChecklist();

async function openAmendment(a) {
  if (!a) return;
  const m = state.merchants.find((x) => normKitchen(x.kitchen) === normKitchen(a.kitchen) && x.brand === a.brand);
  if (!m) { toast('That brand is not in this site\'s list — refresh and try again'); return; }
  const offset = daysBetween(state.salesDate, a.salesDate);
  if (offset < 0) { toast('That request is for a future date — check the phone\'s date'); return; }
  if (offset > 0) {
    toast('Loading that day…');
    if (!await loadDay(offset) || $('view-inbox').classList.contains('hidden')) return;      // or another form was opened meanwhile
  }
  const rec = recordsFor(offset)[m.id];
  if (!rec || !rec.saved) { toast(`No saved record for ${a.brand} on ${a.salesDate}`); return; }
  const ch = a.channel;
  rec._amendPrev = { ch, before: rec.channels[ch] ? JSON.parse(JSON.stringify(rec.channels[ch])) : null };
  rec.channels[ch] = {
    ...(rec.channels[ch] || {}),
    aiOrders: numOrU(a.aiOrders), aiGmv: numOrU(a.aiGmv),
    finalOrders: numOrU(a.aiOrders), finalGmv: numOrU(a.aiGmv),
    conf: a.aiConfidence || undefined, screen: '',
    photoLink: a.photoLink || undefined, photoId: a.photoId || photoIdOf(a.photoLink),
    editedOrders: false, editedGmv: false, marks: [], extras: (rec.channels[ch] || {}).extras || [],
    noSales: false, zero: false,
  };
  rec.expanded = { ...(rec.expanded || {}), [ch]: true };
  openCapture(m.id, 'evening', offset, 'inbox');
  state.current.amend = a;      // openCapture resets state.current; the button needs the request
  updateSaveBtn();
  toast(`Licensee photo for ${chName(ch)} — check the reading, then approve or reject`);
}
function restoreAmendOverlay() {
  const cur = state.current; if (!cur || !cur.amend) return;
  const rec = recordsFor(cur.offset)[cur.m.id];
  if (rec && rec._amendPrev) {
    if (rec._amendPrev.before) rec.channels[rec._amendPrev.ch] = rec._amendPrev.before;
    else delete rec.channels[rec._amendPrev.ch];
    delete rec._amendPrev;
  }
}
async function decideAmend(decision, extra) {
  const cur = state.current; const a = cur.amend; if (!a || cur.deciding) return;
  cur.deciding = true; updateSaveBtn();
  try {
    const r = await api(`/api/amendments/${encodeURIComponent(a.id)}/decide`, {
      method: 'POST', body: JSON.stringify({ decision, staffName: state.staff.name, staffId: state.staff.id, ...extra }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    state.amendments = (state.amendments || []).filter((x) => x.id !== a.id);
    const rec = recordsFor(cur.offset)[cur.m.id];
    if (decision === 'approve') {
      if (rec) {
        // what was approved is on the server. The record counts as saved, unless something else on the form is not
        const approved = rec.channels[a.channel];
        restoreAmendOverlay();
        const clean = !editedSinceSave(rec);
        rec.channels[a.channel] = approved;
        if (clean) rec._savedSig = recSig(rec);
        rec.auditEdited = true; rec.billingFlag = (d.save || {}).billing || rec.billingFlag;
      }
    } else restoreAmendOverlay();
    toast(decision === 'approve' ? `${a.brand} — ${a.salesDate} overwritten ✓ (audit logged)` : `${a.brand} — request rejected`);
    cur.deciding = false; cur.amend = null;
    if ((state.amendments || []).length) openInbox(); else backToChecklist();
  } catch (e) {
    cur.deciding = false; updateSaveBtn();
    toast(`❗ Not applied — ${e.message}`);
  }
}
function approveAmend() {
  const cur = state.current; const a = cur.amend; if (!a) return;
  const v = ((recordsFor(cur.offset)[cur.m.id] || {}).channels || {})[a.channel] || {};
  if (v.finalOrders == null || v.finalGmv == null) { toast('Confirm the reading first'); return; }
  askConfirm(`Approve and overwrite ${a.salesDate}?`,
    `${a.brand} · ${CH_META[a.channel] ? CH_META[a.channel].name : a.channel} becomes ${v.finalOrders} orders · ${money(Number(v.finalGmv))}. The previous figures and photo stay in the audit log.`,
    'Approve', () => decideAmend('approve', {
      finalOrders: v.finalOrders, finalGmv: v.finalGmv,
      edited: !!(v.editedOrders || v.editedGmv || (v.marks || []).length),
      conf: v.conf ?? null, screen: (v.screen || '').slice(0, 400) }));
}
function rejectAmend() {
  const a = state.current && state.current.amend; if (!a) return;
  const reason = window.prompt(`Reject ${a.brand}'s request for ${a.salesDate}?\nReason (the licensee will see this):`, '');
  if (reason === null) return;
  decideAmend('reject', { reason: reason.trim().slice(0, 300) });
}
$('btn-reject').onclick = rejectAmend;

function openCapture(mid, mode, offset = 0, from = 'checklist') {
  if (!offset && dayStale()) {
    // 'asked': the guard is up — let them choose first. 'deferred': this is one
    // of the old day's unsaved items. 'rolled': the list was rebuilt for the new
    // day; ids are stable, so the same card opens for today.
    if (ensureBusinessDate({ mid, mode }) === 'asked') return;
  }
  const m = findMerchant(mid);
  if (!m) return;
  lastNights.tap = null;      // a name that was still being read was left for this form
  state.current = { m, mode, offset, from };
  const store = recordsFor(offset);
  if (!store[mid]) store[mid] = { status: 'Operated', channels: {}, expanded: {} };

  const cateringMode = state.site.id === CATERING_SITE;
  if (cateringMode && !store[mid].salesDate) store[mid].salesDate = state.salesDate;
  $('cap-merchant').textContent = m.brand;
  $('cap-sub').textContent = (cateringMode
      ? `Catering · ${m.site === CATERING_SITE ? 'third party' : m.site + ' ' + m.kitchen}`
      : `${state.site.id} · ${m.kitchen} · ${m.type}`)
    + (mode === 'baseline' ? ' · ☀️ opening GMV' : '')
    + (offset ? ` · ✏️ editing ${dayLabel(offset)}` : '');

  renderStatusChips();
  renderCateringDate(cateringMode);
  renderBaselineBanner();
  renderChannelCards();
  updateSaveBtn();
  show('view-capture');
}
$('btn-capture-back').onclick = () => {
  if (state.current && state.current.from === 'inbox') { restoreAmendOverlay(); openInbox(); return; }
  if (state.current && state.current.from === 'checker') { showChecker(); return; }
  if (state.current && state.current.from === 'review') { renderReview(); show('view-review'); }
  else { backToChecklist(); }
};

function baseStatus(mid) { return state.baselineMeta[mid]?.status || 'Operated'; }

/* Catering is logged for a staff-chosen sales date — it may be recorded days
   later, or at month end (Ernest 3 Aug), so the date is an explicit field. */
function renderCateringDate(on) {
  const el = $('catering-date-row');
  if (!on) { el.classList.add('hidden'); return; }
  const rec = curRec();
  el.classList.remove('hidden');
  $('cat-date').value = rec.salesDate || state.salesDate;
  $('cat-date').max = state.salesDate;
  $('cat-date').min = dateForOffset(45);        // the server accepts catering up to 45 days back
  $('cat-date').onchange = () => {
    const v = $('cat-date').value;
    if (!v) return;
    rec.salesDate = v;
    delete rec.recordId;          // the id embeds the date
    updateSaveBtn();
  };
}
function renderStatusChips() {
  const { m, mode } = state.current;
  // Catering asks no kitchen-status question: it is one logged figure for a
  // chosen sales date, not a statement about how the kitchen traded that day.
  if (state.site && state.site.id === CATERING_SITE) {
    $('status-row').classList.add('hidden');
    return;
  }
  $('status-row').classList.remove('hidden');
  const isBase = mode === 'baseline';
  const meta = isBase ? (state.baselineMeta[m.id] = state.baselineMeta[m.id] || {}) : null;
  const cur = isBase ? (meta.status || 'Operated') : curRec().status;
  /* Opening statuses (Ernest 30 Jul): No Sales = zero overnight sales (0/0
     opening recorded); Not operated = closed today, tonight auto-closes too.
     A merely locked kitchen at 10 am = just skip the opening; tonight flags. */
  const opts = isBase ? ['Operated', 'No Sales', 'Not operated']
                      : ['Operated', 'No Sales', 'Not operated', 'Locked'];
  $('status-chips').innerHTML = opts.map((o) =>
    `<button class="chip ${cur === o ? 'active' + (o === 'Operated' ? ' good' : '') : ''}" data-s="${o}">${o}</button>`).join('');
  $('status-chips').querySelectorAll('.chip').forEach((b) => b.onclick = () => {
    if (isBase) meta.status = b.dataset.s;
    else curRec().status = b.dataset.s;
    renderStatusChips();
    renderBaselineBanner();
    renderChannelCards();
    updateSaveBtn();
  });
}

const thatDay = () => (state.current.offset ? `on ${dayLabel(state.current.offset)}` : 'today');
function renderBaselineBanner() {
  const { m, mode, offset } = state.current;
  const el = $('baseline-banner');
  if (offset) {                                          // past-day edits: plain edit, no baseline logic
    const rec = curRec(), before = rec.saved && JSON.parse(rec._savedSig)[0];      // the status that is saved
    el.classList.toggle('hidden', rec.status !== 'Operated' || before === 'Operated');
    el.innerHTML = [`${ic('calendar')} <b>This is for ${esc(bizDayLabel(dateForOffset(offset)))}, not today.</b> Show that day on the tablet, take the photo, then set the tablet back to today.`,
      ...coreFor(m).map((ch) => (ch === 'grab' ? `GrabFood tablet: tap ‹ until it says ${esc(dayLabel(offset))}.`
        : wasYesterday(offset) ? 'foodpanda tablet: tap Yesterday.'
          : 'foodpanda: its screen only goes back to yesterday. Do not enter 0, tell your supervisor.')),
      ...(m.overnight ? ['24-hour kitchen: the screen of a finished day also counts the orders after 10 pm. Save it, then tell your supervisor.'] : [])].join('<br>');
    return;
  }
  if (mode === 'baseline') {
    if (baseStatus(m.id) !== 'Operated') { el.classList.add('hidden'); return; }
    const empty = coreFor(m).some((ch) => state.baselines[`${m.id}:${ch}`]?.finalGmv === undefined);
    el.innerHTML = openingOver()
      ? `${ic('alert')} <b>Only sales up to about 10 am on ${esc(bizDayLabel(state.salesDate))} go in here.</b> ${empty
        ? "If photos were taken then, tap Upload, then save. If not, leave it empty and do tonight's closing as usual. Type 0 only if no order came before 10 am. " : ''}Never tonight's total: the bill would be too low.`
      : `${ic('sun')} <b>${esc(m.brand)} runs 24 hours.</b> Shoot each screen now — stored as today's opening GMV and deducted automatically tonight. Nothing is billed from this shot.`;
    el.classList.remove('hidden');
  } else if (m.overnight) {
    const bm = state.baselineMeta[m.id] || {};
    const none = bm.has && bm.hasStatus === 'Operated' && coreFor(m).find((ch) => !bm.has[ch]);
    const its = none ? `${chName(none)} ` : '';
    el.innerHTML = bm.inFlight
      ? `${ic('loader')} <b>Opening GMV is saving right now.</b> Give it a moment — the save button unlocks as soon as it lands.`
      : bm.has && bm.hasStatus === 'Not operated'
      ? `${ic('alert')} <b>This morning was saved as “Not operated”.</b> If the shop did open, tonight's reading cannot auto-deduct — it will be flagged for supervisor review.`
      : bm.has && !none
      ? `${ic('moon')} 24-hr merchant — tonight's reading auto-deducts this morning's opening GMV. Both photos are kept as evidence.`
      : `${ic('alert')} <b>No ${its}opening GMV today.</b> Tonight's ${its}reading cannot auto-deduct — it will be flagged for supervisor review. ${dayStale() ? "Just do that day's closing here."
        : openingOver() ? "If photos were taken at about 10 am, go back and upload them first. If not, just do tonight's closing here."
          : 'You can also go back and shoot the opening GMV first.'}`;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function channelValue(ch) {
  const { m, mode } = state.current;
  return mode === 'baseline' ? state.baselines[`${m.id}:${ch}`] : curRec().channels[ch];
}
function setChannelValue(ch, val) {
  const { m, mode } = state.current;
  if (mode === 'baseline') state.baselines[`${m.id}:${ch}`] = val;
  else curRec().channels[ch] = val;
}

function renderChannelCards() {
  const { m, mode } = state.current;
  const rec = curRec();
  const wrap = $('channel-cards');
  if (mode === 'evening' && rec.status !== 'Operated') {
    wrap.innerHTML = `<div class="baseline-banner" style="margin-top:16px">No sales fields needed for “${esc(rec.status)}”. Just confirm below — date, site, merchant and your name are recorded automatically.</div>`;
    return;
  }
  if (mode === 'baseline' && baseStatus(m.id) !== 'Operated') {
    wrap.innerHTML = `<div class="baseline-banner" style="margin-top:16px">${
      baseStatus(m.id) === 'No Sales'
        ? 'No overnight sales — a 0/0 opening is recorded, so tonight’s reading is billed in full. Just confirm below.'
        : `Not operating today — tonight’s record for ${esc(m.brand)} is closed off as “Not operated” automatically. If the shop opens later, open tonight’s card and change its status.`
    }</div>`;
    return;
  }
  const off = (ch) => CORE.includes(ch) && !coreFor(m).includes(ch);
  const chans = (mode === 'baseline' ? coreFor(m) : m.channels.filter((ch) => !off(ch)));
  const bm = (mode === 'evening' && !state.current.offset && m.overnight && state.baselineMeta[m.id]) || {};
  const opening = (bm.inFlight ? bm.sent : bm.has) || {};      // what is deducted tonight, not what is changed here without a save
  wrap.innerHTML = chans.map((ch) => {
    const meta = CH_META[ch];
    const val = channelValue(ch) || {};
    // In the catering entry the catering card IS the form — never collapsed.
    const optional = OPTIONAL.includes(ch) && mode !== 'baseline'
      && !(state.site && state.site.id === CATERING_SITE && ch === 'catering');
    const collapsed = optional && !rec.expanded[ch] && !channelHasData(val);
    if (collapsed) {
      return `<button class="channel-collapsed" data-expand="${ch}">
        <div class="ch-logo ${meta.cls}">${meta.logo}</div>
        <span>${meta.name} — none ${thatDay()}</span><b>＋ Add</b>
      </button>`;
    }
    const head = meta.wm
      ? `<img class="ch-wm" src="${meta.wm}" alt="${meta.name}">`
      : `<div class="ch-logo ${meta.cls}">${meta.logo}</div>
        <div class="ch-name">${meta.name}</div>`;
    return `<div class="channel-card" id="card-${ch}">
      <div class="ch-head">
        ${head}
        <div class="ch-hint">${m.aigens && ch === 'others' ? 'AIGENS line on X-Reading' : meta.hint}</div>
      </div>
      <div class="ch-body">${channelBodyHTML(ch, val, opening[ch], mode)}</div>
    </div>`;
  }).join('');

  wrap.querySelectorAll('[data-expand]').forEach((b) => b.onclick = () => {
    rec.expanded[b.dataset.expand] = true;
    renderChannelCards();
    updateSaveBtn();
  });
  chans.forEach((ch) => { const card = document.getElementById(`card-${ch}`); if (card) wireChannel(card, ch); });
}

function channelHasData(val) {
  return val && (val.photoUrl || val.finalOrders !== undefined || val.finalGmv !== undefined || val.orders !== undefined);
}

function extrasTotals(val) {
  const list = val.extras || [];
  return { n: list.length,
           gmv: +list.reduce((s, e) => s + Number(e.gmv || 0), 0).toFixed(2) };
}

/* Pending rider pickup: orders done but not on the summary screen yet — one
   photo per order, one order per photo (that is the evidence contract). */
function extrasHTML(ch, val, rec) {
  const list = val.extras || [];
  const collapsed = list.length > 3 && !rec.expandedExtras?.[ch];
  const rowHTML = (e, i) => {
    const thumb = e.thumbUrl || e.photoUrl
      || (e.photoId ? photoUrl(e.photoId) : null);
    const stateIcon = e.pendingAI ? '<span class="spinner sm"></span>'
      : e.dup ? ic('alert') : e.conf === 'high' && !e.edited ? '✓' : e.edited ? '✎' : ic('alert');
    return `<div class="extra-row ${e.edited ? 'edited' : ''} ${e.dup ? 'dup' : ''}">
      ${thumb ? `<img class="x-thumb tap" src="${esc(thumb)}" alt="order ${i + 1}" data-xview="${i}" title="Tap to view the order photo">` : '<span class="x-thumb file">' + ic('file') + '</span>'}
      <span class="x-meta">#${i + 1}${e.orderRef ? ' · ' + esc(e.orderRef) : ''}<em>1 order</em></span>
      <span class="x-state">${stateIcon}</span>
      <input class="x-amt" inputmode="decimal" placeholder="0.00" data-x="${i}"
        value="${e.gmv !== undefined && e.gmv !== null ? Number(e.gmv).toFixed(2) : ''}">
      <button class="x-del" data-xdel="${i}" title="Remove this order">✕</button>
    </div>`;
  };
  const done = list.filter((e) => !e.pendingAI && e.gmv !== undefined && e.gmv !== null);
  const open = list.map((e, i) => [e, i]).filter(([e]) => !done.includes(e));
  const body = collapsed
    ? `<button class="extras-expand" data-xexpand="1">${done.length} order${done.length > 1 ? 's' : ''} added · ${money(extrasTotals(val).gmv)} — view all ›</button>`
      + open.map(([e, i]) => rowHTML(e, i)).join('')
    : list.map((e, i) => rowHTML(e, i)).join('');
  /* Platform asymmetry (Ernest 29 Jul): Grab's Net sales excludes BOTH
     locker orders and out-for-delivery orders; foodpanda's All already
     includes out-for-delivery — adding those would double-bill. */
  const head = ch === 'grab' ? ic('loader') + ' Not in the summary yet' : ic('loader') + ' Pending rider pickup';
  const hint = ch === 'grab'
    ? "In the locker or out for delivery? Grab's Net sales does not include those yet — shoot each order's details page, one photo per order. Shoot the summary first."
    : "Waiting for a rider? Shoot each order's details page — one photo per order. Orders already out for delivery ARE counted in foodpanda's All, so don't add them.";
  return `<div class="extras-sec">
    <div class="extras-head">${head}
      <span class="extras-hint">${hint}</span></div>
    ${body}
    <div class="extras-add-row">
      <button class="extras-add" data-xadd="cam">${ic('camera')} Shoot one</button>
      <button class="extras-add" data-xadd="lib">${ic('image')} Add from gallery</button>
    </div>
  </div>`;
}

function totalStripHTML(ch, val) {
  const x = extrasTotals(val);
  if (!x.n) return '';
  const so = Number(val.finalOrders || 0), sg = Number(val.finalGmv || 0);
  return `<div class="total-strip">Recorded total: <b>${so + x.n} orders · ${money(sg + x.gmv)}</b>
    <small>Summary ${so} · ${money(sg)} ＋ ${x.n} pending · ${money(x.gmv)}</small></div>`;
}

function channelBodyHTML(ch, val, base, mode) {
  if (val.noSales) {
    /* Declared zero day: the platform is on but took no orders — 0/0 saved,
       photo waived. Distinct from a photographed empty screen. */
    return `<div class="deduct-box">${ic('check')} <b>No sales ${thatDay()}</b> — saved as 0 orders · $0.00, no photo needed.
        If orders show up later, undo this and record the reading.</div>
      <div class="extras-add-row"><button class="extras-add ns-undo">Undo — record sales instead</button></div>`;
  }
  const o = val.finalOrders ?? val.orders;
  const g = val.finalGmv ?? val.gmv;
  const fields = `<div class="reading-fields full">
      <div class="rf ${val.editedOrders ? 'edited' : ''} ${val.invalidOrders ? 'bad' : ''}"><label for="rf-${ch}-o">Orders</label><input id="rf-${ch}-o" inputmode="numeric" placeholder="0" value="${o !== undefined ? Number(o) : ''}" data-f="orders"></div>
      <div class="rf ${val.editedGmv ? 'edited' : ''} ${val.invalidGmv ? 'bad' : ''}"><label for="rf-${ch}-g">Sales (S$)</label><input id="rf-${ch}-g" inputmode="decimal" placeholder="0.00" value="${g !== undefined ? Number(g).toFixed(2) : ''}" data-f="gmv"></div>
    </div>`;
  const aiChannel = AI_CHANNELS.includes(ch);
  const statusLine = !aiChannel
    ? '<span class="screen-note">' + ic('file') + ' Evidence photo attached — numbers entered manually</span>'
    : val.pendingAI ? '<span class="screen-note"><span class="spinner sm"></span> AI reading in background — you can move on and confirm later</span>'
    : val.conf === 'high' ? '<span class="ok">✓ AI read · high confidence</span>'
    : '<span class="warn">' + ic('alert') + ' AI read · please double-check</span>';
  const photo = val.photoUrl
    ? `<div class="photo-row"><img class="thumb tap" src="${val.photoUrl}" alt="evidence" title="Tap to mark the correct number on the photo">
        <div class="ai-note-col">
          ${statusLine}
          ${aiChannel ? `<span class="screen-note">${esc(val.screen || '')}</span>` : ''}
          <span class="tap-hint">${ic('hand')} Tap photo to mark the correct number</span>
        </div>
        <div class="photo-btns"><button class="retake">Retake</button><button class="ch-remove" title="Remove photo and readings">✕ Remove</button></div></div>`
    : val.photoLink && val.photoId
    ? `<div class="photo-row"><img class="thumb tap" src="${esc(photoUrl(val.photoId))}" alt="evidence" title="Tap to view or mark the correct number">
        <div class="ai-note-col">
          <span class="screen-note">${ic('archive')} Photo on record — saved to Drive earlier.</span>
          <span class="tap-hint">${ic('hand')} Tap to view or mark the correct number</span>
        </div>
        <div class="photo-btns"><button class="retake">Retake</button><button class="ch-remove" title="Remove photo and readings">✕ Remove</button></div></div>`
    : val.photoLink
    ? `<div class="photo-row"><span class="photo-chip">${ic('archive')} Photo on record</span>
        <div class="ai-note-col"><span class="screen-note">Saved to Drive earlier — retake only if it was wrong.</span></div>
        <div class="photo-btns"><button class="retake">Retake</button><button class="reupload">Upload</button><button class="ch-remove" title="Remove photo and readings">✕ Remove</button></div></div>`
    : `<div class="photo-choice">
         <button class="photo-slot cam-btn"><span class="cam">${ic('camera')}</span> Take photo</button>
         <button class="photo-slot up-btn"><span class="cam">${ic('image')}</span> Upload</button>
       </div>
       <div class="no-photo-note">${aiChannel
         ? mode === 'baseline' && openingOver() ? 'Typed numbers need a photo too: one that shows the sales up to about 10 am. 0 needs no photo.'
           : 'You can type the numbers first — but a photo is required as evidence before saving.'
         : 'This channel is manual — type the numbers. A photo is optional here.'}</div>`
       + (aiChannel && mode === 'evening' && CORE.includes(ch) && !state.current.m.overnight
         ? `<div class="extras-add-row"><button class="extras-add ns-btn">${ic('dot')} No sales on ${CH_META[ch].name} ${thatDay()}</button></div>`
         : '');
  let extra = '';
  if (mode === 'baseline' && channelHasData(val)) {
    extra = `<div class="deduct-box">${ic('sun')} Stored as today's opening GMV — deducted tonight. Not billed.</div>`;
  } else if (base && channelHasData(val)) {
    const x = extrasTotals(val);
    const bOrders = Number(base.orders);
    const bGmv = Number(base.gmv);
    const bo = (o ?? 0) + x.n - bOrders;
    const bg = (g ?? 0) + x.gmv - bGmv;
    extra = `<div class="deduct-box">${ic('sun')} Opening GMV this morning: ${bOrders} orders · ${money(bGmv)}<br>
      ${ic('receipt')} <b>Billable 10 am–10 pm: ${bo} orders · ${money(bg)}</b></div>`;
  }
  const mism = val.mismatch ? `<div class="mismatch">${ic('alert')} ${esc(val.mismatch)}</div>` : '';
  /* Pending-pickup must stay addable AFTER saving and in Review edits too —
     field feedback 30 Jul: the section vanished once the day was submitted.
     The first entry for a day that is over has none: its orders are all in the
     summary by then, and what waits for a rider now belongs to today. */
  const extras = mode === 'evening' && AI_CHANNELS.includes(ch) && (!state.current.offset || curRec().saved)
    ? extrasHTML(ch, val, curRec()) + totalStripHTML(ch, val) : '';
  return fields + mism + extra + photo + extras;
}

function wireChannel(card, ch) {
  card.querySelectorAll('.reading-fields input').forEach((inp) => inp.oninput = () => {
    let val = channelValue(ch);
    if (!val) { val = {}; setChannelValue(ch, val); }
    const raw = inp.value.trim();
    const n = Number(raw);
    const invalid = raw !== '' && (!isFinite(n) || n < 0);
    // An emptied field is not an edit: it hands the field back to the AI. Left
    // "edited", the next reading was displayed (value falls back to the AI
    // figure) but never adopted, and Save stayed locked (review 25 Sep, #11).
    if (inp.dataset.f === 'orders') {
      val.invalidOrders = invalid;
      if (!invalid) { val.finalOrders = raw === '' ? undefined : Math.round(n); val.editedOrders = raw !== ''; }
    } else {
      val.invalidGmv = invalid;
      if (!invalid) { val.finalGmv = raw === '' ? undefined : n; val.editedGmv = raw !== ''; }
    }
    val.edited = true;
    val._dirty = true;                 // baseline "update & save" tracking
    inp.closest('.rf').classList.toggle('bad', invalid);
    if (!invalid) inp.closest('.rf').classList.toggle('edited', raw !== '');
    updateSaveBtn();
  });
  const camBtn = card.querySelector('.photo-slot.cam-btn');
  if (camBtn) camBtn.onclick = () => openCamera(ch);
  const upBtn = card.querySelector('.photo-slot.up-btn');
  if (upBtn) upBtn.onclick = () => openPicker(ch);
  const rt = card.querySelector('.retake');
  if (rt) rt.onclick = () => openCamera(ch);       // retake = shoot it again
  const reup = card.querySelector('.reupload');
  if (reup) reup.onclick = () => openPicker(ch);   // ...or swap in a gallery shot
  const img = card.querySelector('img.thumb');
  if (img) img.onclick = () => openViewer(ch);

  /* ✕ Remove: wipe this channel's photo + readings + marks + extras. The
     generation bump makes any in-flight AI read settle into the void instead
     of resurrecting deleted data. */
  const rm = card.querySelector('.ch-remove');
  if (rm) rm.onclick = () => {
    const m = state.current.m;
    askConfirm(`Remove ${CH_META[ch].name} data?`,
      `The photo and the numbers entered for ${CH_META[ch].name} at ${m.brand} will be cleared here. `
      + `If this was already saved, the row is updated when you save again — earlier values stay in the audit log.`,
      'Yes, clear it', () => {
        const prev = channelValue(ch) || {};
        setChannelValue(ch, { gen: (prev.gen || 0) + 1 });
        const rec = state.current.mode === 'baseline' ? null : curRec();
        if (rec) rec.expanded[ch] = false;
        renderChannelCards();
        updateSaveBtn();
        toast(`${CH_META[ch].name} cleared`);
      });
  };

  /* Per-channel no-sales declaration (Ernest 3 Aug): the platform is in use
     but genuinely took no orders today — 0/0 recorded, photo waived. The gen
     bump kills any in-flight AI read, same as ✕ Remove. */
  const nsBtn = card.querySelector('.ns-btn');
  if (nsBtn) nsBtn.onclick = () => {
    const m = state.current.m;
    askConfirm(`No sales on ${CH_META[ch].name} ${thatDay()}?`,
      `${m.brand} will be saved with 0 orders · $0.00 on ${CH_META[ch].name} — no photo needed. `
      + 'If orders show up later, open the card again and undo it.',
      `Yes — no sales ${thatDay()}`, () => {
        const prev = channelValue(ch) || {};
        setChannelValue(ch, { noSales: true, finalOrders: 0, finalGmv: 0, gen: (prev.gen || 0) + 1 });
        renderChannelCards();
        updateSaveBtn();
        toast(`${CH_META[ch].name} — no sales recorded`);
      });
  };
  const nsUndo = card.querySelector('.ns-undo');
  if (nsUndo) nsUndo.onclick = () => {
    const prev = channelValue(ch) || {};
    setChannelValue(ch, { gen: (prev.gen || 0) + 1 });
    renderChannelCards();
    updateSaveBtn();
  };

  /* Pending-pickup extras wiring */
  card.querySelectorAll('[data-xadd]').forEach((b) => b.onclick = () =>
    (b.dataset.xadd === 'cam' ? openExtrasCamera(ch) : openExtrasPicker(ch)));
  const xexpand = card.querySelector('[data-xexpand]');
  if (xexpand) xexpand.onclick = () => {
    const rec = curRec();
    (rec.expandedExtras = rec.expandedExtras || {})[ch] = true;
    renderChannelCards();
  };
  card.querySelectorAll('.x-amt').forEach((inp) => {
    const e = inp.order = channelValue(ch).extras[Number(inp.dataset.x)];
    inp.oninput = () => {
      const raw = inp.value.trim();
      const n = Number(raw);
      const invalid = raw !== '' && (!isFinite(n) || n <= 0);
      inp.closest('.extra-row').classList.toggle('bad', invalid);
      e.invalid = invalid;
      if (!invalid) { e.gmv = raw === '' ? undefined : n; e.edited = true; }
      const strip = card.querySelector('.total-strip');
      if (strip) strip.outerHTML = totalStripHTML(ch, channelValue(ch));
      updateSaveBtn();
    };
    inp.onchange = () => {
      const val = channelValue(ch);
      if (!countOnce(val, e)) return;
      markDupRefs(val);
      renderChannelCards();
      updateSaveBtn();
      toast('That order was in the entry already — it counts once');
    };
  });
  card.querySelectorAll('[data-xview]').forEach((im) => im.onclick = () => openViewer(ch, Number(im.dataset.xview)));
  card.querySelectorAll('[data-xdel]').forEach((b) => b.onclick = () => {
    const val = channelValue(ch);
    const i = Number(b.dataset.xdel);
    const e = val.extras?.[i];
    if (!e) return;
    askConfirm('Remove this pending order?',
      `Order photo #${i + 1}${e.orderRef ? ' (' + e.orderRef + ')' : ''} and its amount will be removed from the total.`,
      'Yes, remove it', () => {
        val.extras.splice(i, 1);
        markDupRefs(val);
        renderChannelCards();
        updateSaveBtn();
        toast('Pending order removed');
      });
  });
}

/* Flag extras whose order number was already added (same order shot twice). */
function markDupRefs(val) {
  const seen = {};
  (val.extras || []).forEach((e) => {
    const ref = (e.orderRef || '').trim();
    e.dup = !!(ref && seen[ref]);
    if (ref) seen[ref] = true;
  });
}

/* ---------- async extraction ("snap & go") ----------
   Staff never wait for the AI: the photo attaches instantly, the read runs in
   the background, and results land on the right merchant even if the user has
   moved on. Context is FROZEN at call time — resolving into state.current
   would write numbers onto whichever kitchen happens to be open. On backend
   failure the fields stay manual: a billing tool never invents numbers. */
function readVal(ctx, ch) {
  return ctx.mode === 'baseline' ? state.baselines[`${ctx.m.id}:${ch}`]
    : recordsFor(ctx.offset)[ctx.m.id].channels[ch];
}
function writeVal(ctx, ch, val) {
  if (ctx.mode === 'baseline') state.baselines[`${ctx.m.id}:${ch}`] = val;
  else recordsFor(ctx.offset)[ctx.m.id].channels[ch] = val;
}
function viewingCtx(ctx) {
  return state.current && state.current.m.id === ctx.m.id
    && state.current.mode === ctx.mode && state.current.offset === ctx.offset
    && !$('view-capture').classList.contains('hidden');
}

/* The kitchen a frozen context points at can be gone by the time a photo has
   decoded: a new business day, another site or another person reset the store. */
function ctxAlive(ctx) {
  return ctx.mode === 'baseline' || !!recordsFor(ctx.offset)[ctx.m.id];
}
function runExtraction(ctx, ch, jpeg) {     // ctx frozen when the picker opened (see pendingPick)
  if (!ctxAlive(ctx)) {
    toast('The round was reloaded while the photo was decoding — please shoot it again');
    return;
  }
  // Non-AI channels: photo = evidence only, numbers stay manual.
  if (!AI_CHANNELS.includes(ch)) {
    const prev = readVal(ctx, ch) || {};
    writeVal(ctx, ch, { ...prev, photoUrl: jpeg, photoDirty: true, photoLink: undefined,
      screen: 'Photo saved as evidence — enter the numbers manually for this channel.' });
    if (viewingCtx(ctx)) { renderChannelCards(); updateSaveBtn(); }
    return;
  }

  const rec = ctx.mode === 'baseline' ? null : recordsFor(ctx.offset)[ctx.m.id];
  if (rec) rec.pending = (rec.pending || 0) + 1;
  const prevVal = readVal(ctx, ch) || {};
  // A RETAKE replaces the evidence, so everything tied to the old photo goes
  // with it: typed corrections, marks drawn on it, its corrections log, its
  // mismatch note. Kept, those made settle() ignore the new reading and drew the
  // old boxes on the new photo (review 25 Sep, #10). Pending-pickup orders are
  // separate photos and stay. The FIRST photo after typing keeps what was typed.
  const retake = !!(prevVal.photoUrl || prevVal.photoLink);
  const base = retake ? { extras: prevVal.extras } : prevVal;
  // gen bump: a retake must invalidate any older in-flight read, or its stale
  // settle would resurrect the superseded photo/link/numbers (review 29 Jul).
  // _dirty: after a saved opening GMV, a retake must re-arm "Update & save" —
  // the piggyback's photoDirty:false alone no longer implies "nothing to post".
  writeVal(ctx, ch, { ...base, photoUrl: jpeg, photoDirty: true,
    photoLink: undefined, photoId: undefined, pendingAI: true,
    _dirty: true, gen: (prevVal.gen || 0) + 1 });
  const gen = (readVal(ctx, ch) || {}).gen || 0;   // ✕ Remove also bumps this
  if (viewingCtx(ctx)) { renderChannelCards(); updateSaveBtn(); }

  const settle = (patch) => {
    if (!ctxAlive(ctx)) return;                    // another site or day by now
    const prev = readVal(ctx, ch) || {};
    if ((prev.gen || 0) !== gen) {                 // channel was cleared mid-read
      if (rec) rec.pending = Math.max(0, (rec.pending || 1) - 1);
      return;
    }
    const val = { ...prev, ...patch, photoUrl: jpeg, pendingAI: false };
    // Respect anything the staff member typed while the read was in flight —
    // a value, not an emptied field.
    if (prev.editedOrders && prev.finalOrders !== undefined) val.finalOrders = prev.finalOrders;
    else { val.finalOrders = patch.orders; val.editedOrders = false; }
    if (prev.editedGmv && prev.finalGmv !== undefined) val.finalGmv = prev.finalGmv;
    else { val.finalGmv = patch.gmv; val.editedGmv = false; }
    val.aiOrders = patch.orders; val.aiGmv = patch.gmv;
    writeVal(ctx, ch, val);
    if (rec) rec.pending = Math.max(0, (rec.pending || 1) - 1);
    if (viewingCtx(ctx)) redrawForm();
    else if (!$('view-checklist').classList.contains('hidden')) renderChecklist();
    if (rec && rec.draft && !rec.pending) toast(`${ctx.m.brand} readings ready — tap to confirm 🟡`);
    if (ctx.mode === 'baseline' && !viewingCtx(ctx) && !$('view-checklist').classList.contains('hidden')) renderChecklist();
  };

  /* Piggyback storage (30 Jul save-latency fix): the photo travels to the
     server for reading anyway — the server stores it to Drive in the same
     request and returns the link, so the save later is kilobytes, not MBs. */
  const isBaseline = ctx.mode === 'baseline';
  const sdate = isBaseline ? state.salesDate : dateForOffset(ctx.offset || 0);
  const kindBase = ch === 'grab' ? 'Grab Photo' : 'Foodpanda Photo';
  api('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: jpeg, channel: ch,
      mode: isBaseline ? 'baseline' : 'closing',
      brand: ctx.m.brand, aigens: !!ctx.m.aigens,
      recordId: recordIdFor(ctx.m, isBaseline ? 'baseline' : 'closing', sdate),
      salesDate: sdate,
      photoKind: isBaseline ? kindBase.replace(' Photo', ' Baseline Photo') : kindBase }),
  })
    .then(async (r) => {
      if (!r.ok) throw new Error(detailText(await r.json().catch(() => ({})), `HTTP ${r.status}`));
      return r.json();
    })
    .then((d) => {
      const notes = [];
      if (d.wrong_channel) notes.push(`⚠ This looks like a ${d.platform} screen, not ${CH_META[ch].name} — check the photo`);
      if (d.confidence !== 'high' && d.notes) notes.push(d.notes);
      settle({
        orders: d.orders ?? undefined, gmv: d.gmv ?? undefined,
        conf: d.confidence, screen: d.screen_summary,
        mismatch: notes.join(' · ') || undefined,
        zero: d.zero_sales,
        ...(d.photoLink ? { photoLink: d.photoLink, photoId: d.photoId, photoDirty: false } : {}),
      });
    })
    .catch((e) => settle({ orders: undefined, gmv: undefined, conf: 'low', screen: '',
      mismatch: `AI reading failed (${e.message}) — type the numbers manually, the photo is kept as evidence.` }));
}

/* Pending-pickup order: read ONE order-details page. One photo = one order —
   the AI only fills the amount; a failed read leaves it for manual typing. */
function runExtraExtraction(ctx, ch, entry) {
  const apply = (patch) => {
    const val = ctxAlive(ctx) && readVal(ctx, ch);
    if (!val || !val.extras || !val.extras.includes(entry)) return;   // removed meanwhile
    if ((val.gen || 0) !== (entry.gen || 0)) return;                  // channel cleared
    Object.assign(entry, patch, { pendingAI: false });
    if (!entry.edited && patch.aiGmv !== undefined && patch.aiGmv !== null) entry.gmv = patch.aiGmv;
    countOnce(val, entry);
    markDupRefs(val);
    if (viewingCtx(ctx)) redrawForm();
  };

  api('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: entry.photoUrl, channel: ch, mode: 'closing',
      shot: 'single_order', brand: ctx.m.brand,
      recordId: recordIdFor(ctx.m, 'closing', dateForOffset(ctx.offset || 0)),
      salesDate: dateForOffset(ctx.offset || 0),
      photoKind: ch === 'grab' ? 'Grab Extra' : 'FP Extra' }),
  })
    .then(async (r) => {
      if (!r.ok) throw new Error(detailText(await r.json().catch(() => ({})), `HTTP ${r.status}`));
      return r.json();
    })
    .then((d) => apply({ aiGmv: d.gmv ?? null, conf: d.confidence,
      orderRef: (d.order_ref || '').trim(),
      ...(d.photoLink ? { photoLink: d.photoLink, photoId: d.photoId, photoDirty: false } : {}),
      aiNote: d.wrong_channel ? `looks like ${d.platform}, not ${CH_META[ch].name}` : '' }))
    .catch((e) => apply({ aiGmv: null, conf: 'low', aiFail: true,
      aiNote: `AI reading failed (${e.message}) — type the amount from the photo` }));
}

/* ---------- photo viewer: tap-to-correct ---------- */
/* Candidate numbers are overlaid on the photo; tapping one assigns it to a field
   and logs the correction — this is the data the AI learns from over time. */
/* x = a pending order's index: its photo opens look-only (zoom, no boxes) —
   a mark is written to the channel's summary figures, not to the order
   (field feedback 17 Nov: order photos could not be opened to check them). */
function openViewer(ch, x) {
  const val = channelValue(ch);
  const shot = x === undefined ? val : val && (val.extras || [])[x];
  const src = shot && (shot.photoUrl
    || (shot.photoId ? photoUrl(shot.photoId) : null));
  if (!src) return;
  showPhoto(src, x === undefined ? 'Draw a box around the correct number' : `Pending order #${x + 1}`,
    { ch, pendingBox: null, lookOnly: x !== undefined });
}
function showPhoto(src, title, viewer) {
  state.viewer = viewer;
  const img = $('viewer-img');
  img.style.transform = '';
  img.dataset.zoom = '';
  $('viewer-boxes').style.display = '';
  $('viewer-stage').classList.toggle('look', viewer.lookOnly);
  $('viewer-title').textContent = title;
  $('viewer-hint').textContent = viewerHint();
  img.onload = placeViewerBoxes;
  img.src = src;
  $('viewer-choice').classList.add('hidden');
  $('viewer-overlay').classList.remove('hidden');
  if (img.complete) placeViewerBoxes();
}
const viewerHint = (zoomed) => (state.viewer.lookOnly
  ? (zoomed ? '🔍 Zoomed — double-tap to zoom out.' : 'Double-tap to zoom.')
  : (zoomed ? '🔍 Zoomed — double-tap to zoom out and draw a box.'
    : 'Drag on the photo to box the correct number, then type it in. Double-tap to zoom.'));

/* Geometry of the letterboxed image (object-fit: contain) inside the stage. */
function imageRect() {
  const img = $('viewer-img');
  const stage = $('viewer-stage');
  const sw = stage.clientWidth, sh = stage.clientHeight;
  const scale = Math.min(sw / img.naturalWidth, sh / img.naturalHeight) || 1;
  const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
  return { ox: (sw - dw) / 2, oy: (sh - dh) / 2, dw, dh };
}

/* Show the marks the staff member has drawn on this photo (stored in image-%). */
function placeViewerBoxes() {
  const marks = state.viewer.lookOnly ? [] : (channelValue(state.viewer.ch) || {}).marks || [];
  const { ox, oy, dw, dh } = imageRect();
  $('viewer-boxes').innerHTML = marks.map((mk) =>
    `<div class="vbox mark" style="left:${(ox + mk.box.x / 100 * dw).toFixed(0)}px;top:${(oy + mk.box.y / 100 * dh).toFixed(0)}px;width:${(mk.box.w / 100 * dw).toFixed(0)}px;height:${(mk.box.h / 100 * dh).toFixed(0)}px">
      <small>${mk.kind === 'gmv' ? 'SALES' : 'ORDERS'}</small>${mk.kind === 'gmv' ? money(mk.value) : esc(String(mk.value))}</div>`).join('');
}
window.addEventListener('resize', () => {
  if (!$('viewer-overlay').classList.contains('hidden')) placeViewerBoxes();
});

/* Drag-to-mark: staff box the correct number themselves, then type it.
   Marks (box in image-% + value + field) are stored in the corrections log —
   this is the ground-truth data the AI learns from over time. */
(() => {
  const stage = $('viewer-stage');
  const band = $('rubber-band');
  let start = null;
  stage.addEventListener('pointerdown', (e) => {
    if ($('viewer-overlay').classList.contains('hidden')) return;
    if (!$('viewer-choice').classList.contains('hidden')) return;
    if ($('viewer-img').dataset.zoom === '1' || state.viewer.lookOnly) return;   // zoomed or an order photo = look mode, no drawing
    const r = stage.getBoundingClientRect();
    start = { x: e.clientX - r.left, y: e.clientY - r.top };
    band.style.left = `${start.x}px`;
    band.style.top = `${start.y}px`;
    band.style.width = '0px';
    band.style.height = '0px';
    band.classList.remove('hidden');
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!start) return;
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    band.style.left = `${Math.min(start.x, x)}px`;
    band.style.top = `${Math.min(start.y, y)}px`;
    band.style.width = `${Math.abs(x - start.x)}px`;
    band.style.height = `${Math.abs(y - start.y)}px`;
  });
  stage.addEventListener('pointerup', (e) => {
    if (!start) return;
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const box = { left: Math.min(start.x, x), top: Math.min(start.y, y),
                  w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
    start = null;
    if (box.w < 14 || box.h < 10) { band.classList.add('hidden'); return; }
    const { ox, oy, dw, dh } = imageRect();
    state.viewer.pendingBox = {
      x: Math.max(0, (box.left - ox) / dw * 100),
      y: Math.max(0, (box.top - oy) / dh * 100),
      w: Math.min(100, box.w / dw * 100),
      h: Math.min(100, box.h / dh * 100),
    };
    $('vc-input').value = '';
    $('viewer-choice').classList.remove('hidden');
    setTimeout(() => $('vc-input').focus(), 50);
  });
})();
/* Double-tap the photo to toggle a 2.5x zoom at the tap point — tablet digits
   are unreadable at fit-to-screen. While zoomed: look only (marks hidden,
   drawing off); double-tap again to zoom out and draw. */
(() => {
  const stage = $('viewer-stage');
  let down = null, last = { t: 0, x: 0, y: 0 };
  stage.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; }, true);
  stage.addEventListener('pointerup', (e) => {
    if (!$('viewer-choice').classList.contains('hidden')) return;   // typing a value — no zoom
    const wasTap = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12;
    down = null;
    if (!wasTap) { last.t = 0; return; }
    const now = Date.now();
    const isDouble = now - last.t < 350 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 48;
    last = isDouble ? { t: 0, x: 0, y: 0 } : { t: now, x: e.clientX, y: e.clientY };
    if (!isDouble) return;
    const img = $('viewer-img');
    if (img.dataset.zoom === '1') {
      img.style.transform = '';
      img.dataset.zoom = '';
      $('viewer-boxes').style.display = '';
      $('viewer-hint').textContent = viewerHint(false);
    } else {
      const r = img.getBoundingClientRect();
      img.style.transformOrigin =
        `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
      img.style.transform = 'scale(2.5)';
      img.dataset.zoom = '1';
      $('viewer-boxes').style.display = 'none';
      $('rubber-band').classList.add('hidden');
      $('viewer-hint').textContent = viewerHint(true);
    }
  });
})();

function applyMark(kind) {
  const { ch, pendingBox } = state.viewer || {};
  const raw = $('vc-input').value.trim().replace(/[^0-9.]/g, '');
  const value = Number(raw);
  if (!pendingBox || raw === '' || Number.isNaN(value)) { $('vc-input').focus(); return; }
  const val = channelValue(ch);
  if ((val.marks || []).length >= 20) {        // the server keeps at most 20 marks per channel
    toast('Up to 20 marks per photo — remove the photo and retake it if more are needed');
    $('viewer-choice').classList.add('hidden');
    return;
  }
  if (kind === 'orders') { val.finalOrders = Math.round(value); val.editedOrders = true; }
  else { val.finalGmv = value; val.editedGmv = true; }
  val.edited = true;
  (val.marks = val.marks || []).push({ box: pendingBox, value, kind });
  (val.corrections = val.corrections || []).push({ type: 'manual_mark', box: pendingBox, value, as: kind });
  state.viewer.pendingBox = null;
  $('rubber-band').classList.add('hidden');
  $('viewer-choice').classList.add('hidden');
  placeViewerBoxes();
  renderChannelCards();
  updateSaveBtn();
  toast('Marked ✓ — value updated, AI will learn from this');
}
$('vc-orders').onclick = () => applyMark('orders');
$('vc-gmv').onclick = () => applyMark('gmv');
$('vc-cancel').onclick = () => {
  state.viewer.pendingBox = null;
  $('rubber-band').classList.add('hidden');
  $('viewer-choice').classList.add('hidden');
};
$('viewer-close').onclick = closeViewer;
function closeViewer() {
  $('rubber-band').classList.add('hidden');
  $('viewer-overlay').classList.add('hidden');
  $('viewer-img').removeAttribute('src');   // or the next photo opens with this one until it has loaded
  state.viewer = null;
}

/* ---------- save ---------- */
function recHasChannelData(rec) {
  return Object.values(rec.channels || {}).some((v) => channelHasData(v) || (v.extras || []).length);
}
function extrasBlockers(rec) {
  const out = [];
  Object.entries(rec.channels || {}).forEach(([ch, v]) => {
    const n = (v.extras || []).filter((e) => e.pendingAI || e.invalid || !(Number(e.gmv) > 0)).length;
    if (n) out.push(`${chName(ch)}: ${n} pending order${n > 1 ? 's need amounts' : ' needs an amount'}`);
  });
  return out;
}
function invalidFields(rec) {
  return Object.values(rec.channels || {}).some((v) => v.invalidOrders || v.invalidGmv);
}
function coreReady() {
  const { mode } = state.current;
  const rec = curRec();
  if (mode === 'baseline') return false;   // baselines use their own flow below
  if (rec.status !== 'Operated') return true;
  if (invalidFields(rec) || extrasBlockers(rec).length) return false;
  return coreFor(state.current.m).every((ch) => {
    const v = rec.channels[ch];
    return v && v.finalOrders !== undefined && v.finalGmv !== undefined;
  });
}
function missingPhotos() {
  const rec = curRec();
  return coreFor(state.current.m).filter((ch) => rec.channels[ch] && !rec.channels[ch].photoUrl
    && !rec.channels[ch].photoLink && !rec.channels[ch].noSales);
}
function photosCaptured() {
  /* All CORE screens photographed (reads may still be in flight); a declared
     no-sales channel needs no shot, so it counts as covered. */
  const rec = curRec();
  return rec.status === 'Operated' && coreFor(state.current.m).every((ch) => rec.channels[ch]?.noSales
    || rec.channels[ch]?.photoUrl || rec.channels[ch]?.photoLink);
}
function baselineShots(mid) {
  return coreFor(findMerchant(mid)).map((ch) => state.baselines[`${mid}:${ch}`]).filter(Boolean);
}
function baselineSettled(mid) {
  return baselineShots(mid).filter((b) => !b.pendingAI
    && b.finalOrders !== undefined && b.finalGmv !== undefined);
}
function baselineDirty(mid) {
  return baselineShots(mid).some((b) => b._dirty || b.photoDirty);
}

/* Channel-readiness ring in the capture header — the checklist's ring language
   carried through: the yellow arc closes as screens come in, full = save. */
function updateCapRing() {
  const el = $('cap-ring');
  if (!el || !state.current) return;
  const { m, mode } = state.current;
  const hide = () => el.classList.add('hidden');
  if (!m || (state.site && state.site.id === CATERING_SITE)) return hide();
  const chans = coreFor(m);
  if (!chans.length) return hide();
  let ready = 0;
  if (mode === 'baseline') {
    if (baseStatus(m.id) !== 'Operated') return hide();
    ready = baselineSettled(m.id).length;
  } else {
    const rec = curRec();
    if (rec.status !== 'Operated') return hide();
    ready = chans.filter((ch) => {
      const v = rec.channels[ch];
      return v && ((v.finalOrders !== undefined && v.finalGmv !== undefined) || v.noSales);
    }).length;
  }
  el.classList.remove('hidden');
  el.style.background =
    `conic-gradient(var(--kb-yellow) ${Math.round((ready / chans.length) * 360)}deg, #2B2B2B 0deg)`;
  $('cap-ring-label').textContent = `${ready}/${chans.length}`;
}

function updateSaveBtn() {
  updateCapRing();
  const { m, mode, offset } = state.current;
  const btn = $('btn-save');
  const rj = $('btn-reject');
  if (rj) rj.classList.toggle('hidden', !(state.current.from === 'inbox'));
  if (state.current.from === 'inbox') {
    const a = state.current.amend || {};
    const v = ((recordsFor(offset)[m.id] || {}).channels || {})[a.channel] || {};
    const ready = v.finalOrders !== undefined && v.finalOrders !== null && v.finalGmv !== undefined && v.finalGmv !== null;
    btn.disabled = !ready || !!state.current.deciding;
    btn.textContent = state.current.deciding ? '⬆ Applying…'
      : ready ? `Approve — overwrite ${a.salesDate}` : 'Confirm the reading to approve';
    return;
  }
  if (mode === 'baseline') {
    const meta = state.baselineMeta[m.id] || {};
    const bs = meta.status || 'Operated';
    if (bs !== 'Operated') {
      if (meta.inFlight) { btn.disabled = true; btn.textContent = '⬆ Saving…'; }
      else if (meta.error) { btn.disabled = false; btn.textContent = '❗ Retry save'; }
      else if (meta.saved && meta.savedStatus === bs) { btn.disabled = false; btn.textContent = `Saved as “${bs}” ✓ — back to list`; }
      else { btn.disabled = false; btn.textContent = `Save opening as “${bs}”`; }
      return;
    }
    const settled = baselineSettled(m.id);
    const reading = baselineReading(m);
    if (meta.inFlight) { btn.disabled = true; btn.textContent = '⬆ Saving opening GMV…'; }
    else if (meta.error) { btn.disabled = false; btn.textContent = '❗ Retry opening GMV save'; }
    else if (meta.saved && !baselineDirty(m.id)
             && (meta.savedStatus || 'Operated') === 'Operated') { btn.disabled = false; btn.textContent = 'Opening GMV recorded ✓ — back to list'; }
    else if (settled.length) {
      btn.disabled = false;
      btn.textContent = meta.saved ? 'Update opening GMV & save'
        : `Confirm opening GMV & save${settled.length < coreFor(m).length ? ' (partial)' : ''}`;
    }
    else if (reading) { btn.disabled = true; btn.textContent = 'Reading… hang on a moment'; }
    else { btn.disabled = true; btn.textContent = openingOver() ? 'Upload the 10 am photos to start' : 'Shoot the screens to start'; }
    return;
  }
  const rec = curRec();
  if (rec.inFlight) { btn.disabled = true; btn.textContent = '⬆ Saving…'; return; }
  if (state.site && state.site.id === CATERING_SITE) {
    const v = rec.channels.catering || {};
    const ready = Number.isFinite(Number(v.finalOrders)) && Number.isFinite(Number(v.finalGmv));
    btn.disabled = !ready;
    btn.textContent = rec.saveError ? '❗ Retry catering save'
      : !Number.isFinite(Number(v.finalGmv)) ? 'Enter the catering figures'
      : rec.serverSaved ? 'Save changes' : `Save catering for ${rec.salesDate || state.salesDate}`;
    return;
  }
  // Hold tonight's save while this merchant's opening GMV is mid-save: letting
  // it through would briefly write a false NO_BASELINE flag (review 29 Jul).
  if (!offset && m.overnight && state.baselineMeta[m.id]?.inFlight) {
    btn.disabled = true; btn.textContent = 'Opening GMV saving… one moment'; return;
  }
  const blockers = rec.status === 'Operated' ? extrasBlockers(rec) : [];
  if (blockers.length) { btn.disabled = true; btn.textContent = blockers[0]; return; }
  if (rec.status === 'Operated' && invalidFields(rec)) {
    btn.disabled = true; btn.textContent = 'Fix the highlighted numbers'; return;
  }
  if (coreReady()) {
    btn.disabled = false;
    btn.textContent = offset ? (rec.saveError ? '❗ Retry save' : `Save changes for ${dayLabel(offset)}`)
      : rec.saveError ? '❗ Retry save'
      : rec.status !== 'Operated' ? `Save as “${rec.status}”`
      : rec.serverSaved ? 'Save changes' : 'Confirm & save';
  } else if (!offset && photosCaptured()) {
    btn.disabled = false;
    btn.textContent = 'Photos captured — next kitchen ➜';
  } else {
    btn.disabled = true;
    btn.textContent = rec.status === 'Operated' ? 'Confirm & save' : `Save as “${rec.status}”`;
  }
}

function channelSummaryText(rec) {
  return Object.entries(rec.channels)
    .filter(([, v]) => channelHasData(v) || (v.extras || []).length)
    .map(([ch, v]) => {
      const x = extrasTotals(v);
      return `${chName(ch)} ${Number(v.finalOrders || 0) + x.n} · ${money(Number(v.finalGmv || 0) + x.gmv)}`;
    }).join(', ');
}

/* Build the /api/records payload for one record. salesDate is the record's own
   business date — today's round or a Review day within the edit window; the
   server validates the window and logs every changed cell to Corrections. */
function buildPayload(m, rec, salesDate) {
  const channels = {};
  rec._sent = {};
  if (rec.status === 'Operated') {
    Object.entries(rec.channels).forEach(([ch, v]) => {
      const hasExtras = (v.extras || []).length > 0;
      if (!channelHasData(v) && !hasExtras) return;
      const c = {
        aiOrders: v.aiOrders ?? null, aiGmv: v.aiGmv ?? null,
        finalOrders: v.finalOrders ?? null, finalGmv: v.finalGmv ?? null,
        edited: !!(v.editedOrders || v.editedGmv || (v.marks || []).length),
        conf: v.conf ?? null, screen: (v.screen || '').slice(0, 400),
        zero: !!v.zero, noSales: !!v.noSales, marks: v.marks || [],
      };
      if (v.photoDirty && v.photoUrl) c.photo = v.photoUrl;
      else if (v.photoLink) c.photoLink = v.photoLink;
      if (hasExtras) {
        c.extras = v.extras.map((e) => {
          const x = { gmv: Number(e.gmv), aiGmv: e.aiGmv ?? null,
                      conf: e.conf ?? null, orderRef: e.orderRef || '' };
          if (e.photoDirty && e.photoUrl) x.photo = e.photoUrl;
          else if (e.photoLink) x.photoLink = e.photoLink;
          return x;
        });
      }
      channels[ch] = c;
      rec._sent[ch] = { val: v, extras: v.extras || [] };
    });
  }
  return { recordId: rec.recordId, recordType: 'closing', salesDate,
    confirmedAt: rec.confirmedAt, staffName: state.staff.name, staffId: state.staff.id || '',
    site: m.site, siteName: state.site.name, kitchen: m.kitchen, brand: m.brand,
    sfdcId: m.sfdcId, merchantType: m.type || '', kitchenStatus: rec.status,
    channels, notes: '' };
}

/* After a confirmed save, swap uploaded photos to their Drive links and drop
   the base64 copies — 25 kitchens of full-size dataURLs is exactly what gets
   a mobile Safari tab evicted mid-round. */
function adoptLinks(rec, resp) {
  /* A channel whose photo went up earlier (the AI read stores it and returns the
     link) is sent as photoLink only; the thumbnail can come from the /api/photo
     proxy, so its base64 copy goes once the save is confirmed — whether or not
     the server echoes that link back (review 25 Sep, #19). */
  Object.values(rec._sent || {}).forEach(({ val, extras }) => {
    if (val && val.photoLink && !val.photoDirty) val.photoUrl = undefined;
    (extras || []).forEach((e) => { delete e.theirs; if (e.photoLink && !e.photoDirty) e.photoUrl = undefined; });
  });
  Object.entries(resp.photoLinks || {}).forEach(([ch, link]) => {
    const v = (rec._sent[ch] && rec._sent[ch].val) || rec.channels[ch];
    if (v && link) { v.photoLink = link; v.photoId = photoIdOf(link); v.photoDirty = false; v.photoUrl = undefined; }
  });
  Object.entries(resp.extrasLinks || {}).forEach(([ch, links]) => {
    const sent = rec._sent[ch] ? rec._sent[ch].extras : [];
    links.forEach((link, i) => {
      const e = sent[i];
      if (e && link) { e.photoLink = link; e.photoId = photoIdOf(link); e.photoDirty = false; e.photoUrl = undefined; }
    });
  });
}

function refreshAfterSave(mid) {
  if (state.current && state.current.m.id === mid && !$('view-capture').classList.contains('hidden')) {
    renderChannelCards();
    updateSaveBtn();
  }
  if (!$('view-checklist').classList.contains('hidden')) renderChecklist();
  if (checkerShown()) showChecker();       // it asks for newer figures at once
}

/* Every record write goes through here: a 90s abort so a stalled upload can't
   leave the button spinning forever, and a single place that turns a non-2xx
   into a thrown message the callers surface verbatim. */
function backToChecklist() {          // the one way back to tonight's round
  renderChecklist();
  show('view-checklist');
}

/* Auto-next after save (field feedback 3 Sep). Save used to mean: back to the
   list, find the next card, tap. Now Save opens the next kitchen still waiting,
   in list order and wrapping round; the list is one tap away (back). A
   per-device switch on the checklist, default on — some nights brands close
   late and staff record out of order. Only the nightly round and the morning
   opening round: Review edits, inbox approvals and catering return to where
   they came from, as before. */
const AUTONEXT_KEY = 'smartgmv.autonext';
function autoNextOn() { try { return localStorage.getItem(AUTONEXT_KEY) !== 'off'; } catch { return true; } }
function renderAutoNext() {
  const b = $('autonext-toggle');
  const on = autoNextOn();
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on ? 'true' : 'false');
  b.querySelector('span').textContent = on ? 'Auto-next after save' : 'Auto-next after save · off';
}
$('autonext-toggle').onclick = () => {
  try { localStorage.setItem(AUTONEXT_KEY, autoNextOn() ? 'off' : 'on'); } catch {}
  renderAutoNext();
};
function nextWaiting(mid, mode) {
  const list = state.merchants.filter((m) => !m.disabled && (mode !== 'baseline' || m.overnight));
  const i = list.findIndex((m) => m.id === mid);
  const waiting = (m) => {
    if (mode === 'baseline') {
      const bm = state.baselineMeta[m.id] || {};
      return !(bm.saved || bm.inFlight || bm.error || baselineHasShots(m));
    }
    const r = state.records[m.id];
    return !(merchantDone(m) || (r && (r.inFlight || r.draft || r.saveError)));
  };
  for (let k = 1; k <= list.length; k++) {           // the ones after it first, then wrap
    const m = list[(i + k) % list.length];
    if (m.id !== mid && waiting(m)) return m;
  }
  return null;
}
function afterSaveGo(mid, mode, said, alwaysSay = false) {
  renderChecklist();
  // on a business day that has ended the next kitchen would be today's work:
  // back to the list — the next check rolls the day over once nothing is left
  const nxt = autoNextOn() && !dayStale() ? nextWaiting(mid, mode) : null;
  if (!nxt) { if (alwaysSay && said) toast(said); show('view-checklist'); return; }
  openCapture(nxt.id, mode);
  if (said) toast(`${said} · next: ${nxt.kitchen} ${nxt.brand}`);
}

async function postRecord(payload, path = '/api/records') {
  if (payload.recordType === 'baseline' && payload.salesDate !== businessDate()) {
    throw new Error(`a new business day started (${bizDayLabel(businessDate())}) — go back to the list; the opening GMV belongs to today`);
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 90000);
  try {
    const r = await api(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: ctrl.signal });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    return d;
  } finally { clearTimeout(t); }
}

/* The server finds the opening that is deducted from a closing by the closing's id. So that id follows the
   opening's, which may have been saved under another spelling of the brand. */
function closingId(m, offset) {
  const opening = offset ? ((state.history[offset] || {})._baselines || {})[m.id] : state.baselineMeta[m.id];
  return opening && opening.recordId ? opening.recordId.replace(/B$/, 'C')
    : recordIdFor(m, 'closing', dateForOffset(offset));
}

async function saveRecord(mid) {
  const m = findMerchant(mid);
  const rec = state.records[mid];
  if (!rec || rec.inFlight) return;
  if (!rec.recordId) rec.recordId = closingId(m, 0);
  if (!rec.confirmedAt) rec.confirmedAt = nowStamp();   // frozen across retries
  rec.staffName = rec.staffName || state.staff.name;
  rec.inFlight = true;
  rec.saveError = null;
  refreshAfterSave(mid);

  const finish = (err, resp, sentSig) => {
    rec.inFlight = false;
    if (err) {
      rec.saveError = err;
      toast(`❗ ${m.brand} NOT saved — ${err}. It stays on your list; tap the red card to retry.`);
    } else {
      rec.saved = true; rec.serverSaved = true; rec.draft = false; rec.saveError = null;
      rec.savedAt = nowStamp();          // feeds the ✓ HH:MM status column
      const bflag = resp && (typeof resp.billing === 'string' ? resp.billing : resp.billing && resp.billing.flag);
      if (bflag) rec.billingFlag = bflag;
      adoptLinks(rec, resp || {});
      if (state.records[mid] === rec) noteVersion(resp);
      if (rec.status !== 'Operated') rec.channels = {};
      rec._savedSig = sentSig;             // edits made while the save was in flight stay "unsaved"
      if (resp && resp.billing === 'NO_BASELINE') {
        toast(`${m.brand} saved — ⚠ a 10 am reading is missing · flagged for supervisor`);
      }
      else if (resp && resp.warnings && resp.warnings.length) toast(`${m.brand} saved — ⚠ ${resp.warnings[0]}`);
      else if (resp && resp.billing === 'CHECK') toast(`${m.brand} saved — ⚑ your supervisor will check tonight's and the 10 am reading`);
      else toast(`${m.brand} saved ✓`);
    }
    refreshAfterSave(mid);
  };

  try {
    const payload = buildPayload(m, rec, state.salesDate);
    const sentSig = recSig(rec);
    finish(null, await postRecord(payload), sentSig);
  } catch (e) {
    finish(e.name === 'AbortError' ? 'timed out after 90s' : e.message, null);
  }
}

/* Review write-back: same POST, the record's own past date. The server matches
   the deterministic Record ID, updates the row in place and logs every changed
   cell (who/when/old/new) — or appends a fresh row when back-filling a missed
   day. On failure we stay on the capture screen so the retry is one tap. */
async function saveAmend(mid, offset, from) {
  const m = findMerchant(mid);
  const rec = recordsFor(offset)[mid];
  if (!rec || rec.inFlight) return;
  const date = dateForOffset(offset), day = dayLabel(offset);      // the day can turn before the answer is here
  if (!rec.recordId) rec.recordId = closingId(m, offset);
  if (!rec.confirmedAt) rec.confirmedAt = nowStamp();
  rec.staffName = rec.staffName || state.staff.name;
  rec.inFlight = true;
  rec.saveError = null;
  const asked = pendingPick;             // a photo that is asked for from here on is not in it
  updateSaveBtn();
  try {
    const payload = buildPayload(m, rec, date);
    const sentSig = recSig(rec);           // what goes up; edits during the request stay unsaved
    const resp = await postRecord(payload);
    rec.inFlight = false;
    rec.saved = true;
    rec.serverSaved = true;
    rec.saveError = null;
    rec.amendedBy = payload.staffName;
    rec.auditEdited = rec.auditEdited || !!resp.edited;
    const bflag = typeof resp.billing === 'string' ? resp.billing : (resp.billing && resp.billing.flag) || '';
    rec.billingFlag = bflag;
    adoptLinks(rec, resp || {});
    if (rec.status !== 'Operated') rec.channels = {};
    rec._savedSig = sentSig;
    // its form is still on screen, not a licensee's request for it
    const here = viewingCtx({ m, mode: 'evening', offset }) && recordsFor(offset)[mid] === rec && state.current.from !== 'inbox';
    const goesOn = here && (editedSinceSave(rec) || invalidFields(rec)        // changed meanwhile, or a new photo is being taken
      || (pendingPick !== asked && viewingCtx(pendingPick.ctx)));
    toast(goesOn ? `⚠ ${m.brand} — your last change is not saved yet. Tap Save again`
      : `${m.brand} — ${day} saved ✓, audit logged`
      + (bflag === 'NO_BASELINE' ? ' · ⚠ no opening GMV that day' : '')
      + (resp.warnings && resp.warnings.length ? ` · ⚠ ${resp.warnings[0]}` : '')
      + (from === 'checklist' && rec.status === 'Operated' ? ' · set the tablet back to today' : ''));
    Object.values(rv.months).forEach((mo) => { mo.stale = true; });     // their lists are read again
    // that form closes once nothing on it is left to save. Whatever else is on screen by now stays there, with the new figures
    if (goesOn) updateSaveBtn();
    else if (checkerShown() || (here && from === 'checker')) showChecker();
    else if (here && from === 'checklist') backToChecklist();
    else if (here || !$('view-review').classList.contains('hidden')) {
      if (rv.month && !rv.dayOpen) drawMonth(); else renderReview();
      if (here) show('view-review');
    }
    renderNights();
  } catch (e) {
    rec.inFlight = false;
    rec.saveError = e.name === 'AbortError' ? 'timed out after 90s' : e.message;
    toast(`❗ ${m.brand} NOT saved — ${rec.saveError}`);
    if (viewingCtx({ m, mode: 'evening', offset })) updateSaveBtn();
    else renderNights();
  }
}

async function saveBaseline(mid) {
  const m = findMerchant(mid);
  const meta = state.baselineMeta[mid] = state.baselineMeta[mid] || {};
  if (meta.inFlight) return;
  const bs = meta.status || 'Operated';
  if (!meta.recordId) meta.recordId = recordIdFor(m, 'baseline');
  const channels = {};
  const sent = {}, has = {};
  if (bs === 'Operated') {
    coreFor(m).forEach((ch) => {
      const b = state.baselines[`${mid}:${ch}`];
      if (!b || b.pendingAI || b.finalOrders === undefined || b.finalGmv === undefined) return;
      const c = { aiOrders: b.aiOrders ?? null, aiGmv: b.aiGmv ?? null,
        finalOrders: b.finalOrders, finalGmv: b.finalGmv,
        edited: !!(b.editedOrders || b.editedGmv), conf: b.conf ?? null,
        screen: (b.screen || '').slice(0, 400), zero: !!b.zero, marks: b.marks || [] };
      if (b.photoDirty && b.photoUrl) c.photo = b.photoUrl;
      else if (b.photoLink) c.photoLink = b.photoLink;
      channels[ch] = c;
      sent[ch] = b;
      has[ch] = { orders: b.finalOrders, gmv: b.finalGmv };
    });
    if (!Object.keys(channels).length) { toast(openingOver() ? 'Upload at least one 10 am photo first' : 'Shoot at least one screen first'); return; }
  }
  // the time goes with the readings: a try that failed keeps it when it is sent again, what is put in or changed after it does not
  const tried = JSON.stringify([bs, has]);
  if (meta.tried !== tried) { meta.tried = tried; meta.confirmedAt = nowStamp(); }
  meta.inFlight = true;
  meta.error = null;
  meta.sent = has;
  // Non-blocking (supervisor feedback 30 Jul): head back to the list right
  // away — the morning card shows ⬆ saving… and flips ✓/❗ when the server answers.
  const onBaselineView = !$('view-capture').classList.contains('hidden')
    && state.current && state.current.mode === 'baseline' && state.current.m.id === m.id;
  if (onBaselineView) afterSaveGo(m.id, 'baseline', `Saving ${m.brand} opening`);
  else if (!$('view-checklist').classList.contains('hidden')) renderChecklist();

  const finish = (err, resp) => {
    meta.inFlight = false;
    if (err) {
      meta.error = err;
      toast(`❗ ${m.brand} opening GMV NOT saved — ${err}. Tap the red card to retry.`);
    } else {
      meta.saved = true; meta.error = null;
      meta.savedAt = nowStamp();
      meta.savedStatus = bs;
      meta.has = has; meta.hasStatus = bs;
      if (state.baselineMeta[mid] === meta) noteVersion(resp);
      // A closing saved before this opening was flagged NO_BASELINE; the server
      // has just re-billed it against this reading — the card shows that now,
      // not at the next reload.
      const rc = resp.recomputed;
      const closing = rc && state.records[mid];
      if (closing && closing.saved && (!rc.closingId || rc.closingId === closing.recordId) && rc.flag !== undefined) {
        closing.billingFlag = rc.flag || '';
      }
      if (bs !== 'Operated') {
        // any shots on the phone are superseded by the status save
        coreFor(m).forEach((ch) => { delete state.baselines[`${mid}:${ch}`]; });
        const autoSet = resp.autoClosing && resp.autoClosing.created;
        if (autoSet) {
          state.records[mid] = { status: 'Not operated', saved: true, serverSaved: true,
            recordId: resp.autoClosing.closingId, staffName: state.staff.name,
            channels: {}, expanded: {} };
        }
        toast(bs === 'No Sales'
          ? `${m.brand}: no overnight sales recorded ✓ — tonight is billed in full${rc && rc.flag === 'CHECK' ? ' · ⚑ your supervisor will check it' : ''}`
          : autoSet
          ? `${m.brand} closed for today ✓ — tonight's record set to “Not operated”`
          : `${m.brand} opening saved as “Not operated” ✓ — tonight's record already exists, please check it`);
      } else {
        Object.entries(resp.photoLinks || {}).forEach(([ch, link]) => {
          const b = sent[ch];
          if (b && link) { b.photoLink = link; b.photoDirty = false; b.photoUrl = undefined; b._dirty = false; }
        });
        Object.values(sent).forEach((b) => { b._dirty = false; });
        toast(rc && rc.flag === 'CHECK' ? `${m.brand} opening GMV recorded — ⚑ your supervisor will check it`
          : `${m.brand} opening GMV recorded ✓ — deducted automatically tonight`);
      }
    }
    if (!$('view-checklist').classList.contains('hidden')) renderChecklist();
    else if (!$('view-capture').classList.contains('hidden')) {
      updateSaveBtn();
      // If they're already inside tonight's capture for this merchant, refresh
      // the banner so "saving right now" flips to the deduct message.
      if (state.current && state.current.m.id === mid
          && !$('view-capture').classList.contains('hidden')) renderBaselineBanner();
    }
  };

  const payload = { recordId: meta.recordId, recordType: 'baseline', salesDate: state.salesDate,
    confirmedAt: meta.confirmedAt, staffName: state.staff.name, staffId: state.staff.id || '',
    site: m.site, siteName: state.site.name, kitchen: m.kitchen, brand: m.brand,
    sfdcId: m.sfdcId, merchantType: m.type || '', kitchenStatus: bs,
    channels, notes: '' };
  try {
    finish(null, await postRecord(payload));
  } catch (e) {
    finish(e.name === 'AbortError' ? 'timed out after 90s' : e.message, null);
  }
}

$('btn-save').onclick = () => {
  const { m, mode, offset, from } = state.current;
  if (from === 'inbox') { approveAmend(); return; }
  if (mode === 'baseline') {
    const meta = state.baselineMeta[m.id] || {};
    const bs = meta.status || 'Operated';
    if (bs !== 'Operated') {
      if (meta.saved && meta.savedStatus === bs && !meta.error) { backToChecklist(); return; }
      const go = () => saveBaseline(m.id);
      if (baselineHasShots(m)) {
        askConfirm(`Save opening as “${bs}”?`,
          `The screens shot this morning for ${m.brand} will be cleared. Previous values stay in the audit log.`,
          `Yes, save as ${bs}`, go);
        return;
      }
      go();
      return;
    }
    if (meta.saved && !baselineDirty(m.id) && !meta.error
        && (meta.savedStatus || 'Operated') === 'Operated') { backToChecklist(); return; }
    saveBaseline(m.id);
    return;
  }
  const rec = curRec();
  if (state.site.id === CATERING_SITE) { saveCatering(m.id); return; }
  // an amount typed a moment ago: Save can be tapped with the cursor still in its field
  Object.values(rec.channels).forEach((v) => [...(v.extras || [])].forEach((e) => countOnce(v, e)));
  if (offset) {
    if (!coreReady()) return;
    const doAmend = () => saveAmend(m.id, offset, from);
    if (rec.status !== 'Operated' && recHasChannelData(rec)) {
      askConfirm(`Save as “${rec.status}”?`,
        `The readings recorded for ${m.brand} on ${dayLabel(offset)} (${channelSummaryText(rec)}) will be cleared. `
        + 'Previous values stay in the audit log, and replaced photos go to the Drive trash.',
        `Yes, save as ${rec.status}`, doAmend);
      return;
    }
    doAmend();
    return;
  }
  // Opened from Review's "Today" chip: the edit returns to Review like any other
  // Review edit, never auto-next into tonight's round (review 25 Sep, #15).
  // The same goes for the Checker.
  const goOn = (said, alwaysSay) => {
    if (from === 'review') { renderReview(); show('view-review'); if (said) toast(said); }
    else if (from === 'checker') { showChecker(); if (said) toast(said); }
    else afterSaveGo(m.id, 'evening', said, alwaysSay);
  };
  if (!coreReady() && photosCaptured()) {
    // Snap & go: photos in, reads still running — park as draft and move on.
    rec.draft = true;
    goOn(`${m.brand} parked ⏳ — confirm when readings are ready`, true);
    return;
  }
  if (!coreReady()) return;
  const noPhoto = rec.status === 'Operated' ? missingPhotos() : [];
  const doSave = () => {
    saveRecord(m.id);
    if (noPhoto.length) toast(`Saving — flagged: no photo for ${noPhoto.map((c) => CH_META[c].name).join(', ')}`);
    goOn(noPhoto.length ? '' : `Saving ${m.brand}`);
  };
  if (rec.status !== 'Operated' && recHasChannelData(rec)) {
    askConfirm(`Save as “${rec.status}”?`,
      `Tonight's readings (${channelSummaryText(rec)}) will be cleared from ${m.brand}'s record. `
      + 'Previous values stay in the audit log, and replaced photos go to the Drive trash.',
      `Yes, save as ${rec.status}`, doSave);
    return;
  }
  doSave();
};

/* ---------- confirm sheet + logout guard ---------- */
function askConfirm(title, detail, yesLabel, onYes) {
  $('convert-title').textContent = title;
  $('convert-detail').textContent = detail;
  $('convert-yes-label').textContent = yesLabel;
  $('convert-overlay').classList.remove('hidden');
  $('convert-yes').onclick = () => { $('convert-overlay').classList.add('hidden'); onYes(); };
  $('convert-cancel').onclick = () => $('convert-overlay').classList.add('hidden');
}

const editedSinceSave = (r) => !!(r && r.saved && r._savedSig !== undefined && recSig(r) !== r._savedSig);
function logoutRisks() {
  const list = unsavedRecords();
  state.merchants.forEach((m) => {
    const opens = (x) => x.saved || !m.disabled;      // a disabled licensee is only shown where it has an entry
    const r = state.records[m.id];
    if (r && !r.inFlight && !saveFailed(r) && opens(r)) {
      if (r.draft && !r.saved) list.push({ m, kind: 'draft' });
      // typed but never saved, or saved and changed since — both vanished
      // silently on logout, site switch or a new day
      else if ((!r.saved && recHasChannelData(r)) || editedSinceSave(r)) list.push({ m, kind: 'record' });
    }
    const bm = state.baselineMeta[m.id];
    if (bm && !bm.inFlight && !bm.error && (bm.saved ? baselineDirty(m.id) : opens(bm) && baselineHasShots(m))) list.push({ m, kind: 'baseline' });
    Object.entries(state.history).forEach(([off, store]) => {   // Review edits not written back yet
      const h = store && store[m.id];
      if (h && opens(h)
          && (h.inFlight || saveFailed(h) || (!h.saved && recHasChannelData(h)) || editedSinceSave(h))) {
        list.push({ m, kind: 'record', day: dayLabel(Number(off)) });
      }
    });
  });
  return list;
}
/* The guard fronts anything that would destroy unsaved captures. Logging out
   and switching site wipe the same in-memory state, so they share one gate —
   only the verb on the danger button and the action behind it change. */
let guardProceed = logout, guardStay = () => {};
function showGuard(risks, dangerLabel, cancelLabel, proceed, stay = () => {}) {
  guardStay();                               // replaced by another question: that is not a "go on"
  guardProceed = proceed;
  guardStay = stay;
  $('guard-danger-label').textContent = dangerLabel;
  $('guard-cancel').textContent = cancelLabel;
  $('guard-list').textContent = risks.map((u) =>
    `${u.m.kitchen} ${u.m.brand}${u.day ? ' · ' + u.day : ''}${u.kind === 'baseline' ? ' (opening GMV)' : u.kind === 'draft' ? ' (not confirmed yet — open it and confirm)' : ''}`
  ).join('  ·  ');
  $('guard-retry').classList.toggle('hidden', !unsavedRecords().length);      // it repeats saves that failed: with none of those it would close the question and do nothing
  $('guard-overlay').classList.remove('hidden');
}
const ticksOnWay = () => (window.Checker ? window.Checker.onWay() : 0);      // ticks and reasons the server has not answered yet
function attemptLogout() {
  const risks = logoutRisks(), ticks = ticksOnWay();
  if (!risks.length && !ticks) { logout(); return; }
  showGuard(risks, 'Log out anyway — unsaved data will be lost', 'Stay logged in', logout);
  if (ticks) $('guard-list').append(`${risks.length ? '  ·  ' : ''}Checker: ${ticks} ${ticks > 1 ? 'ticks' : 'tick'} still being saved`);
}
function attemptSiteSwitch() {
  const risks = logoutRisks();
  if (!risks.length) { openSiteSwitch(); return; }
  showGuard(risks, 'Switch anyway — unsaved data will be lost', 'Stay on this site', openSiteSwitch);
}
function openSiteSwitch() {
  $('site-switch-grid').innerHTML = DATA.sites.map((st) => {
    const n = st.id === CATERING_SITE
      ? DATA.merchants.filter((m) => m.catering && !m.disabled).length
      : DATA.merchants.filter((m) => m.site === st.id && !m.disabled).length;
    const here = state.site && st.id === state.site.id;
    return `<button class="site-btn" data-site="${esc(st.id)}" ${here ? 'disabled style="opacity:.45"' : ''}>${esc(st.name)}<small>${esc(st.id)} · ${here ? 'you are here' : n + ' merchants'}</small></button>`;
  }).join('');
  $('site-switch-grid').querySelectorAll('.site-btn:not([disabled])').forEach((btn) => btn.onclick = () => {
    $('site-overlay').classList.add('hidden');
    state.site = DATA.sites.find((st) => st.id === btn.dataset.site);
    enterApp();               // the login path's own reset: merchants, records,
                              // history, review caches, header, hydrateToday
    toast(`Now on ${state.site.name}`);
  });
  $('site-overlay').classList.remove('hidden');
}
$('site-switch-cancel').onclick = () => $('site-overlay').classList.add('hidden');
$('guard-cancel').onclick = () => { $('guard-overlay').classList.add('hidden'); guardStay(); };
$('guard-retry').onclick = () => {
  $('guard-overlay').classList.add('hidden');
  unsavedRecords().forEach((u) => (u.kind === 'baseline' ? saveBaseline(u.m.id) : saveRecord(u.m.id)));
  guardStay();
};
$('guard-logout').onclick = () => { $('guard-overlay').classList.add('hidden'); guardProceed(); };

/* ---------- add new brand (two pages) ---------- */
const ab = { customer: null };
function openAddBrand() {
  ab.customer = null;
  ab.thirdParty = false;
  $('ab-search').value = '';
  $('ab-brand').value = '';
  $('ab-overnight').checked = false;
  abPage(1);
  if (state.site.id === CATERING_SITE) {
    $('ab-sub').textContent = 'Catering · add an existing brand, or a third-party partner';
    $('ab-search').placeholder = 'Search brand or kitchen…';
    renderCateringPicker('');
  } else {
    $('ab-sub').textContent = `${state.site.name} · creates a new SFDC ID Map record`;
    $('ab-search').placeholder = 'Search company name…';
    renderCustomers('');
  }
  show('view-addbrand');
}

/* Catering roster building (Ernest 3 Aug): our own tenants are ALREADY in the
   ID Map — adding them to catering is a tick, not a new row (any facility, so
   the list spans all sites). Third-party partners have no SFDC ID at all and do
   get their own row under the CATERING pseudo-facility. */
function renderCateringPicker(q) {
  const needle = q.trim().toLowerCase();
  const hit = (m) => !needle || m.brand.toLowerCase().includes(needle)
    || m.kitchen.toLowerCase().includes(needle) || String(m.site).toLowerCase().includes(needle);
  const rows = DATA.merchants
    .filter((m) => m.site !== CATERING_SITE && !m.disabled && hit(m))
    .sort((a, b) => kitchenOrder(a.kitchen) - kitchenOrder(b.kitchen)
      || a.brand.localeCompare(b.brand));
  const partners = DATA.merchants.filter((m) => m.site === CATERING_SITE && hit(m));
  // The avatar already carries the kitchen and the group heading the facility —
  // a subtitle would just repeat them (Ernest 3 Aug).
  const card = (m) => `<button class="staff-btn" data-cat-site="${esc(m.site)}"
      data-cat-kitchen="${esc(m.kitchen)}" data-cat-brand="${esc(m.brand)}" ${m.catering ? 'data-on="1"' : ''}>
      <span class="avatar kav">${esc(m.kitchen)}</span>
      <span class="cname">${esc(m.brand)}</span>
      ${m.catering ? '<span class="tag on" style="margin-left:auto">IN CATERING</span>' : ''}
    </button>`;
  // The partner option exists ONLY in the Catering entry: elsewhere every brand
  // must map to a contracted kitchen (Ernest 3 Aug).
  // Grouped by facility, kitchens in K1→Kxx order then CR (Ernest 3 Aug): a flat
  // 67-row list is a scroll; the heading tells you where you are at a glance.
  const byFacility = new Map();
  rows.forEach((m) => {
    if (!byFacility.has(m.site)) byFacility.set(m.site, []);
    byFacility.get(m.site).push(m);
  });
  const facilityOrder = [...byFacility.keys()].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }));
  const groups = facilityOrder.map((sid) => {
    const site = DATA.sites.find((s) => s.id === sid);
    return `<div class="roster-group">${esc(site ? site.name : sid)} · ${esc(sid)}</div>`
      + byFacility.get(sid).map(card).join('');
  }).join('');
  $('ab-customers').innerHTML =
    `<button class="staff-btn" id="ab-thirdparty">
       <span class="avatar kav">${ic('plus')}</span>
       <span class="cname">Third-party partner<div class="customer-meta">Outside company, no SFDC ID — catering only</div></span>
     </button>`
    + (partners.length ? `<div class="roster-group">Partners</div>`
        + partners.map(card).join('') : '')
    + (rows.length ? groups : `<p class="ab-note">No brand matches “${esc(q)}”.</p>`);

  $('ab-thirdparty').onclick = () => {
    ab.thirdParty = true;
    ab.customer = null;
    $('ab-picked').innerHTML = `<span class="avatar kav">${ic('plus')}</span>
      <span><div class="cname">Third-party catering partner</div>
      <div class="customer-meta">No SFDC ID — logged in the catering tab only, never billed as a licensee</div></span>`;
    $('ab-brand').value = '';
    abPage(2);
    updateCreateBtn();
  };
  $('ab-customers').querySelectorAll('[data-cat-brand]').forEach((b) => b.onclick = async () => {
    const m = DATA.merchants.find((x) => x.site === b.dataset.catSite
      && x.kitchen === b.dataset.catKitchen && x.brand === b.dataset.catBrand);
    if (!m) return;
    const next = !m.catering;
    b.disabled = true;
    try {
      const r = await api('/api/merchants', { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ facility: m.site, kitchen: m.kitchen, brand: m.brand, sfdcId: m.sfdcId || '', catering: next }) });
      if (!r.ok) throw new Error(detailText(await r.json().catch(() => ({})), `HTTP ${r.status}`));
      m.catering = next;
      state.merchants = siteMerchants(state.site.id);
      renderCateringPicker($('ab-search').value);
      toast(next ? `${m.brand} added to catering ✓` : `${m.brand} removed from catering`);
    } catch (e) {
      b.disabled = false;
      toast(`❗ Could not update ${m.brand} — ${e.message}`);
    }
  });
}
function abPage(n) {
  $('ab-step1').classList.toggle('hidden', n !== 1);
  $('ab-step2').classList.toggle('hidden', n !== 2);
  window.scrollTo(0, 0);
}
$('btn-addbrand-back').onclick = () => { backToChecklist(); };
$('ab-back1').onclick = () => abPage(1);

/* Kitchen sort: K1…K99 in numeric order, CR last. */
function kitchenOrder(k) {
  if (k === 'CR') return 10000;
  const n = parseInt(k.slice(1), 10);
  return Number.isNaN(n) ? 9999 : n;
}
function renderCustomers(q) {
  /* Page 1: this site's contracted kitchens, sorted K1→K99 then CR. */
  const list = DATA.customers
    .filter((c) => c.site === state.site.id)
    .filter((c) => c.company.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => kitchenOrder(a.kitchen) - kitchenOrder(b.kitchen) || a.company.localeCompare(b.company));
  /* One card per LICENSEE, not per contract: a company that has renewed used to
     appear two or three times (Ernest's screenshot, 10 Aug). The server groups
     the terms and picks the Opportunity covering the day the brand is created,
     so staff choose a company and never an ID. */
  $('ab-customers').innerHTML = list.map((c) =>
    `<button class="staff-btn" data-opp="${esc(c.oppId)}">
      <span class="avatar kav">${esc(c.kitchen)}</span>
      <span class="cname">${esc(c.company)}${(c.terms || []).length > 1
        ? `<small class="customer-meta">${c.terms.length} contract terms on record</small>` : ''}</span>
    </button>`).join('') || '<p class="ab-note">No contracted customers found for this site.</p>';
  $('ab-customers').querySelectorAll('.staff-btn').forEach((b) => b.onclick = () => {
    ab.customer = DATA.customers.find((c) => c.oppId === b.dataset.opp);
    $('ab-picked').innerHTML = `<span class="avatar kav">${esc(ab.customer.kitchen)}</span>
      <span><div class="cname">${esc(ab.customer.company)}</div>
      <div class="customer-meta">${esc(state.site.name)} · the contract covering today is used${
        (ab.customer.terms || []).length > 1 ? ', and a signed renewal is carried over automatically' : ''}</div></span>`;
    abPage(2);
    updateCreateBtn();
  });
}
$('ab-search').oninput = () => (state.site.id === CATERING_SITE
  ? renderCateringPicker($('ab-search').value)
  : renderCustomers($('ab-search').value));
$('ab-brand').oninput = updateCreateBtn;
function updateCreateBtn() {
  const named = $('ab-brand').value.trim().length >= 2;
  $('ab-create').disabled = !((ab.customer || ab.thirdParty) && named);
  $('ab-create').textContent = ab.thirdParty ? 'Add catering partner' : 'Create brand record';
}
$('ab-create').onclick = async () => {
  const brand = $('ab-brand').value.trim();
  const overnight = $('ab-overnight').checked;
  const btn = $('ab-create');
  btn.disabled = true;
  btn.textContent = 'Creating…';
  /* Appends a real SFDC ID Map row: B–E values, F–H formulas copied from the
     row above, I = the outside-hours checkbox. Same row the sheet-side flow uses. */
  try {
    const r = await api('/api/merchants', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: ab.thirdParty
        ? JSON.stringify({ facility: CATERING_SITE, kitchen: '3P', brand, sfdcId: '',
                           overnight: false, catering: true })
        : JSON.stringify({ facility: state.site.id, kitchen: ab.customer.kitchen,
                           brand, sfdcId: ab.customer.oppId, overnight }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    DATA.merchants.push({
      site: d.merchant.facility, kitchen: d.merchant.kitchen, brand: d.merchant.brand,
      sfdcId: d.merchant.sfdcId, overnight: d.merchant.overnight || undefined,
      aigens: d.merchant.aigens || undefined,
      type: d.merchant.kitchen === 'CR' ? 'Cloud Retail' : 'Kitchen',
    });
    state.merchants = siteMerchants(state.site.id);
    toast(`${brand} added ✓ — row ${d.row} in SFDC ID Map${overnight ? ' · 🌙 morning GMV required' : ''}`);
    renderChecklist();
    show('view-checklist');
  } catch (e) {
    toast(`❗ Brand NOT created — ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create brand record';
  }
};

/* ---------- boot ---------- */
{
  const hl = $('hero-live');
  if (hl) hl.textContent = CONFIG.demo ? 'PREVIEW' : 'LIVE';
  const b = $('mode-badge');
  if (CONFIG.demo) {
    /* The word PREVIEW carries the warning; the sentence explains it. Splitting
       them lets the desktop set one small yellow chip against muted text
       instead of a 1440px yellow shout — yellow stays a signal, not a field. */
    b.innerHTML = '<b>Preview</b><span>invented data, nothing is saved anywhere — the live app is untouched</span>';
  } else {
    /* The hero's yellow LIVE badge carries the mode now — the old green strip
       said the same thing again and broke the black hero in two (Ernest, 10 Aug). */
    b.classList.add('hidden');
  }
}
renderPinPad();
show('view-login');
loadCatalog().catch(() => {});          // a failure is painted on the site step, with Try again

/* ---------- OS back gesture: act like in-app back, never nuke the night ----------
   The app is a hidden-class SPA — without this, Android's back gesture leaves
   the site and destroys every unsaved capture in memory. Trap pattern: one
   sentinel history entry; each back pop closes the topmost layer and re-arms.
   Leaving is still possible via browser UI; beforeunload guards unsaved work. */
/* Esc closes the top sheet or viewer (desktop and paired keyboards). It never
   leaves a screen — that stays the back button's job. Heard before the Checker
   hears it: one Esc must not close a photo and the panel under it. */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && closeTopOverlay()) { e.preventDefault(); e.stopPropagation(); }
}, true);
function closeTopOverlay() {
  const overlays = [
    ['viewer-overlay', 'viewer-close'], ['pinchange-overlay', 'pc-cancel'],
    ['guard-overlay', 'guard-cancel'], ['convert-overlay', 'convert-cancel'],
    ['dup-overlay', 'dup-cancel'], ['menu-overlay', 'menu-cancel'], ['site-overlay', 'site-switch-cancel'],
  ];
  for (const [ov, btn] of overlays) {
    const el = $(ov);
    if (el && !el.classList.contains('hidden')) {
      // Inside the viewer, the number panel is its own layer: back should
      // cancel the panel, not throw away the drawn box with the whole viewer.
      if (ov === 'viewer-overlay' && !$('viewer-choice').classList.contains('hidden')) {
        $('vc-cancel').click();
        return true;
      }
      $(btn).click();
      return true;
    }
  }
  return false;
}
function closeTopLayer() {
  if (closeTopOverlay()) return true;
  if (!$('view-capture').classList.contains('hidden')) { $('btn-capture-back').click(); return true; }
  if (!$('view-inbox').classList.contains('hidden')) { backToChecklist(); return true; }
  if (!$('view-record').classList.contains('hidden')) { $('btn-record-back').click(); return true; }
  if (!$('view-review').classList.contains('hidden')) { $('btn-review-back').click(); return true; }
  if (!$('view-billing').classList.contains('hidden')) { $('btn-billing-back').click(); return true; }
  if (checkerShown()) {
    if (!(window.Checker && window.Checker.back())) leaveChecker();
    return true;
  }
  if (!$('view-brands').classList.contains('hidden')) { $('btn-brands-back').click(); return true; }
  if (!$('view-addbrand').classList.contains('hidden')) { $('btn-addbrand-back').click(); return true; }
  if (!$('view-login').classList.contains('hidden')) {
    const step = [...document.querySelectorAll('#view-login .login-step')]
      .find((s) => !s.classList.contains('hidden'));
    const bl = step && step.querySelector('.back-link');
    if (bl) { bl.click(); return true; }
  }
  return false;   // checklist or site-picker root — stay put
}
history.scrollRestoration = 'manual';   // else the browser moves the page to its own old height after closeTopLayer() has put it right
history.replaceState({ smartgmv: 'root' }, '');
history.pushState({ smartgmv: 'trap' }, '');
/* After a swipe back, Safari on an iPhone keeps a picture over the page, a blank one as a rule, for up to 3 seconds, until two things
   are true: something has happened in the entry it went to before a new one is pushed, hence the replaceState(); and the page has more
   than half as many boxes as when that entry was left, maybe on a much longer screen, hence 30,000 that nobody sees. They are not
   display:none, which makes no boxes, and stay for two animation frames: after one, Safari has not drawn them yet. What holds them
   stays for good: put in anew on every way back, with the keyboard still going down, it left the title bar in the middle of the screen. */
const unseen = document.createElement('div');
unseen.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;content-visibility:hidden';
document.body.append(unseen);
window.addEventListener('popstate', () => {
  closeTopLayer();
  history.replaceState({ smartgmv: 'root' }, '');
  history.pushState({ smartgmv: 'trap' }, '');
  const boxes = document.createElement('div');
  boxes.innerHTML = '<i></i>'.repeat(30000);
  unseen.append(boxes);
  requestAnimationFrame(() => requestAnimationFrame(() => boxes.remove()));
});
window.addEventListener('beforeunload', (e) => {
  if (state.staff && typeof logoutRisks === 'function' && (logoutRisks().length || ticksOnWay())) {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ---------- monthly billing (menu-only view — capture stays the app's core) ---------- */
const bl = { month: null, custom: false, from: '', to: '', q: '', data: null };
function monthLabel(ym) {
  const [y, mo] = ym.split('-');
  return new Date(Number(y), Number(mo) - 1, 1)
    .toLocaleDateString('en-SG', { month: 'long', year: 'numeric' });
}
function billingMonths() {
  const now = new Date(Date.now() - 6 * 3600 * 1000);   // business day
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return [cur, `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`];
}
function openBilling() {
  bl.month = billingMonths()[0];
  bl.custom = false;
  bl.q = '';
  renderBillingShell();
  show('view-billing');
  loadBilling();
}
function renderBillingShell() {
  $('bl-sub').textContent = `${state.site.name} · ${state.site.id}`;
  $('bl-months').innerHTML = billingMonths().map((m) =>
    `<button class="chip ${!bl.custom && bl.month === m ? 'active' : ''}" data-m="${m}">${esc(monthLabel(m))}</button>`).join('')
    + `<button class="chip ${bl.custom ? 'active' : ''}" data-m="custom">Custom range</button>`;
  $('bl-months').querySelectorAll('.chip').forEach((c) => c.onclick = () => {
    if (c.dataset.m === 'custom') { bl.custom = true; renderBillingShell(); return; }
    bl.custom = false;
    bl.month = c.dataset.m;
    renderBillingShell();
    loadBilling();
  });
  $('bl-range').classList.toggle('hidden', !bl.custom);
  if (bl.custom && !$('bl-from').value) {
    $('bl-from').value = bl.from || `${bl.month}-01`;
    $('bl-to').value = bl.to || dateForOffset(0);
  }
}
$('bl-apply').onclick = () => {
  const f = $('bl-from').value, t = $('bl-to').value;
  if (!f || !t || f > t) { toast('Pick a valid range — from must be on or before to'); return; }
  bl.from = f; bl.to = t;
  loadBilling();
};
async function loadBilling() {
  $('bl-body').innerHTML = '<p class="ab-note"><span class="spinner sm"></span> Adding up the month…</p>';
  try {
    const qs = bl.custom ? `from=${bl.from || $('bl-from').value}&to=${bl.to || $('bl-to').value}`
                         : `month=${bl.month}`;
    const r = await api(`/api/billing?site=${state.site.id}&${qs}`);
    const d = await r.json().catch(() => ({}));
    if (r.status === 403) {
      // permission, not a glitch — retrying will not change the answer
      $('bl-body').innerHTML = `<p class="ab-note">${ic('lock')} ${esc(d.detail || 'Sales reports need permission from the manager.')}</p>`;
      return;
    }
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    renderBilling(d);
  } catch (e) {
    $('bl-body').innerHTML = `<p class="ab-note">${ic('alert')} Could not load the summary (${esc(e.message)}).</p>
      <button class="chip" id="bl-retry">Try again</button>`;
    $('bl-retry').onclick = loadBilling;
  }
}
function renderBilling(d) {
  bl.data = d;
  const label = d.label && d.label.includes('→') ? d.label : monthLabel(d.month || d.label);
  if (!d.merchants.length) {
    $('bl-body').innerHTML = `<div class="empty-note">No closing records for ${esc(label)} yet.</div>`;
    return;
  }
  const q = bl.q.trim().toLowerCase();
  const shown = q ? d.merchants.filter((m) =>
    m.brand.toLowerCase().includes(q) || m.kitchen.toLowerCase().includes(q)) : d.merchants;
  const t = d.totals;
  /* Counts carry a unit and a thousands separator — a bare 1104 beside an
     amount did not say 1,104 orders. */
  const qty = (n) => `<span class="bl-q">${Number(n).toLocaleString()} <span class="bl-u">${n === 1 ? 'order' : 'orders'}</span></span>`;
  /* One platform's share of a row: the app's own icon (a bare G / F read as a
     code), the count, the amount — separate elements laid out as a small
     ledger. A platform with nothing that month is dimmed so the eye lands on
     the one that sold. */
  const blCh = (ch, orders, gmv) =>
    `<span class="bl-ch${!orders && !gmv ? ' is-zero' : ''}"><img src="${CH_META[ch].icon}" alt="${CH_META[ch].name}"> ${qty(orders)} <span class="bl-a">${money(gmv)}</span></span>`;
  /* The site total's breakdown, one unit per source. A unit never breaks
     inside itself — on a phone the old single line wrapped between a platform
     and its own amount. Hand-typed channels (others, catering, dine-in) share
     one unit, marked with a hand. */
  const blUnit = (mark, name, orders, gmv) =>
    `<span class="bl-su${!orders && !gmv ? ' is-zero' : ''}"><span class="bl-su-k">${mark}<span>${name}</span></span> ${qty(orders)} <span class="bl-a">${money(gmv)}</span></span>`;
  const handOrders = t.othersOrders + t.cateringOrders + t.dineinOrders + t.promoDineinOrders;
  const handGmv = t.othersGmv + t.cateringGmv + t.dineinGmv + t.promoDineinGmv;
  const rows = shown.map((m) => `<div class="merchant-card" style="cursor:default">
      <div class="m-kitchen">${esc(m.kitchen)}</div>
      <div class="m-info"><div class="m-name">${esc(m.brand)}</div>
        <div class="m-tags"><span class="bl-days">${Number(m.days)} day${Number(m.days) > 1 ? 's' : ''} recorded</span></div></div>
      <div style="text-align:right"><div class="bl-orders">${Number(m.totalOrders).toLocaleString()} order${Number(m.totalOrders) === 1 ? '' : 's'}</div>
        <div class="m-total">${money(m.totalGmv)}</div>
        <div class="bl-mini">${blCh('grab', m.billableGrabOrders, m.billableGrabGmv)}${blCh('fp', m.billableFpOrders, m.billableFpGmv)}</div></div>
    </div>`).join('');
  const flags = d.flags.length
    ? `<div class="section-label" style="margin-top:22px">${ic('alert')} Needs review <span class="sec-hint">${d.flags.length} record${d.flags.length > 1 ? 's' : ''} — clear these before invoicing</span></div>
       ${d.flags.map((f) => `<div class="bl-flag">${esc(f.date.slice(5))} · ${esc(f.kitchen)} ${esc(f.brand)}${f.flag ? ` — <b>${esc(f.flag)}</b>` : ''}${f.edited ? `${f.flag ? ' ·' : ' —'} edited` : ''}</div>`).join('')}`
    : `<p class="ab-note" style="margin-top:18px">${ic('check')} No flags this month — every record is clean.</p>`;
  $('bl-body').innerHTML = `
    <div class="progress-card" style="display:block">
      <span class="bl-cap">Site total · ${esc(label)} · billable</span>
      <div class="bl-big">${Number(t.totalOrders).toLocaleString()} orders · ${money(t.totalGmv)}</div>
      <div class="bl-mini bl-split">${blUnit(`<img src="${CH_META.grab.icon}" alt="">`, 'Grab', t.billableGrabOrders, t.billableGrabGmv)} ${blUnit(`<img src="${CH_META.fp.icon}" alt="">`, 'foodpanda', t.billableFpOrders, t.billableFpGmv)} ${blUnit(`<i class="bl-man">${ic('hand')}</i>`, 'Manual', handOrders, handGmv)}</div>
    </div>
    <input class="search-input" id="bl-search" placeholder="Filter merchants…" value="${esc(bl.q)}" style="margin-top:14px">
    <div class="merchant-list" style="margin-top:10px"><div class="list-head" style="display:none"><span>Kitchen</span><span>Brand</span><span>Days</span><span>Orders</span><span>Billable GMV</span><span>Grab · foodpanda</span></div>${rows}</div>
    ${q && !shown.length ? '<p class="ab-note">No merchant matches the filter.</p>' : ''}
    ${flags}`;
  $('bl-search').oninput = () => {
    bl.q = $('bl-search').value;
    const pos = $('bl-search').selectionStart;
    renderBilling(bl.data);
    const el = $('bl-search');
    el.focus();
    el.setSelectionRange(pos, pos);
  };
}
$('menu-billing').onclick = () => { $('menu-overlay').classList.add('hidden'); openBilling(); };
$('btn-billing-back').onclick = () => { backToChecklist(); };

/* ---------- Checker (menu-only view, same permission as Monthly billing) ----------
   Every licensee's figures at all sites, for managers. The page is its own files (js/checker-core.js,
   js/checker.js, css/checker.css), fetched the first time somebody opens it. It gets everything it needs
   from checkerCtx, and an entry is only ever changed in this app's own capture screen. */
const ck = { home: null,           // the site the person came from, once a correction led to another one
             staffId: '' };        // whose figures the page holds
const checkerShown = () => !!$('view-checker') && !$('view-checker').classList.contains('hidden');
/* The app also starts over underneath an open Checker, or the form it opened: on a new business day, and
   after an expired session. Only the same person at the same site finds it again. */
function checkerStays() {
  const r = state.reauth;
  const view = r ? r.view : document.querySelector('.view:not(.hidden)').id;
  return (view === 'view-checker' || (view === 'view-capture' && state.current.from === 'checker'))
    && (!r || (r.staffId === state.staff.id && r.siteId === state.site.id));
}
function openChecker() {
  ck.home = null;
  ck.staffId = state.staff.id;
  showChecker();
}
const checkerFiles = {};
function checkerFile(name) {          // a file that has arrived is never run twice, one that has not is asked for again
  return checkerFiles[name] || (checkerFiles[name] = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = `js/${name}.js?v=${APP_BUILD}`;
    el.onload = resolve;
    el.onerror = () => { delete checkerFiles[name]; el.remove(); reject(new Error(`${name} did not load`)); };
    document.head.appendChild(el);
  }));
}
async function showChecker() {
  const host = $('view-checker');
  if (!checkerShown()) show('view-checker');
  if (!window.Checker) {
    const say = (html) => {
      host.innerHTML = `<header class="app-header">
          <button class="icon-btn" id="btn-checker-back" aria-label="Back">${ic('chevL')}</button>
          <div class="header-center"><div class="header-site">GMV Checker</div></div>
          <span class="header-spacer"></span>
        </header><div class="capture-body">${html}</div>`;
      $('btn-checker-back').onclick = leaveChecker;
    };
    say('<p class="ab-note"><span class="spinner sm"></span> Opening the Checker…</p>');
    try {
      await checkerFile('checker-core');
      await checkerFile('checker');
    } catch {
      say(`<p class="ab-note">${ic('alert')} The Checker could not be loaded. Check the connection and try again.</p>
        <button class="btn-primary" id="ck-retry">Try again</button>`);
      $('ck-retry').onclick = showChecker;
      return;
    }
    if (!checkerShown()) return;      // gone back while it was loading
    host.innerHTML = '';
  }
  window.Checker.open(host, checkerCtx);
}
function forgetChecker() {
  ck.home = null;
  ck.staffId = '';
  if (window.Checker) window.Checker.forget();
}
/* Leaving ends at the checklist of the site the person came from. */
async function leaveChecker() {
  state.history = { ...state.history };        // a form that is still being opened is not wanted any more
  if (!ck.home) { backToChecklist(); liveTick(); return; }
  if (state.site.id !== ck.home.id) {
    if (!await maySwitchSite() || !checkerShown()) return;
    state.site = ck.home;
    rememberUser();
    resetRound();
  }
  ck.home = null;
  backToChecklist();
  hydrateToday();                              // a visit read only the day it corrected. Unsaved work stays
  readNights();
  liveStart();
}
function maySwitchSite() {            // unsaved work: the same question as Switch site
  const risks = logoutRisks();
  return !risks.length || new Promise((answer) => {
    showGuard(risks, 'Switch anyway — unsaved data will be lost', 'Stay on this site',
      () => answer(true), () => answer(false));
  });
}
/* The capture screen at one licensee's day. It opens only after that day was read from the server: an
   entry nobody told this phone about would come up as an empty form and be saved a second time.
   -> true: the form is on screen, false: the person stayed. Throws a sentence for the person. */
async function editFromChecker({ site, kitchen, brand, date, wanted }) {
  const day = ensureBusinessDate();
  if (day === 'asked') return false;
  if (day === 'rolled') await dayStarted;
  const today = businessDate();
  let offset = offsetForDate(date);
  if (offset < 0) throw new Error(`This phone is still on ${bizDayLabel(state.salesDate)}, a later day cannot be opened yet`);
  if (offset > REVIEW_MAX_DAYS) throw new Error(`Only entries of the last ${REVIEW_MAX_DAYS} days can be corrected`);
  if (state.catalogError) throw new Error('The licensee list has not been loaded — go back to the checklist and tap Try again');
  if (site !== state.site.id) {
    const target = DATA.sites.find((s) => s.id === site);
    if (!target) throw new Error(`${site} is not in the list of sites`);
    if (!await maySwitchSite() || !checkerShown()) return false;
    ck.home = ck.home || state.site;
    state.site = target;
    resetRound();
    offset = offsetForDate(date);     // the round left behind may still have been the day before's
  } else {
    // what Review or an earlier tap is still waiting for must not replace the day under the form
    state.history = { ...state.history };
    resetReview();
  }
  const book = state.history;
  const read = { error: 'no answer' };
  let t;
  const tooLong = new Promise((done) => { t = setTimeout(done, 90000); });
  await Promise.race([offset ? readRows(read, date, date) : hydrateToday(!state.hydrating).then((rows) => { read.rows = rows; }), tooLong]);
  clearTimeout(t);
  if (state.history !== book || businessDate() !== today) return false;   // the app went on to something else
  if (!state.token) throw expiredError();
  if (!checkerShown() || !wanted()) return false;
  const { rows } = read;
  if (!rows) throw new Error(`${bizDayLabel(date)} could not be read from the server${offset ? ` (${read.error})` : ''}. Try again in a moment`);
  if (offset) fillDay(offset, rows);
  const saved = recordsFor(offset);
  const same = merchantsAt(kitchen, brand);
  const m = same.find((x) => saved[x.id] && saved[x.id].saved) || same.find((x) => !x.disabled) || same[0];
  if (!m) throw new Error(`${brand} is not in the app's list for ${state.site.name}, so this entry cannot be opened here`);
  const mine = saved[m.id], row = rows.filter((sr) => sr.recordType !== 'baseline' && merchantForRow(sr) === m).pop();
  const who = row && recBusy(mine) && !mine.inFlight ? onTopOf(mine, serverRecToLocal(row)) : '';
  openCapture(m.id, 'evening', offset, 'checker');
  if (who) toast(alreadySaved(m, who, row.status || 'Operated', mine));
  return !$('view-capture').classList.contains('hidden');
}
async function checkerCall(path, opts) {
  const lost = (e) => { throw e && e.expired ? e : new Error('No answer from the server. Check the connection and try again'); };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 90000);      // as postRecord: nothing waits for good
  try {
    const r = await api(path, { ...opts, signal: ctrl.signal }).catch(lost);
    const d = await r.json().catch(() => (r.ok ? lost() : {}));
    if (!r.ok) throw Object.assign(new Error(detailText(d, `HTTP ${r.status}`)), { status: r.status });
    return d;
  } finally { clearTimeout(t); }
}
const checkerCtx = {
  build: APP_BUILD,
  load: ({ v = '', old = '' }) => checkerCall(`/api/checker?v=${encodeURIComponent(v)}&old=${encodeURIComponent(old)}`),
  photos: async ({ licensee, date }) =>
    (await checkerCall(`/api/checker/photos?licensee=${encodeURIComponent(licensee)}&date=${date}`)).entries,
  photoUrl,
  photo: (url, title) => showPhoto(url, title, { pendingBox: null, lookOnly: true }),
  edit: editFromChecker,
  mark: (mark) => checkerCall('/api/checker/marks', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mark) }),
  home: leaveChecker,
  say: toast,                                                                     // seen over every view of the app
  saving: () => Object.values(state.records).some((r) => r.inFlight),             // an entry of tonight is on its way
};
if ($('menu-checker')) $('menu-checker').onclick = () => { $('menu-overlay').classList.add('hidden'); openChecker(); };

/* ---------- catering save (own endpoint: log tab + scoped merge) ---------- */
async function saveCatering(mid) {
  const m = findMerchant(mid);
  const rec = state.records[mid];
  if (!rec || rec.inFlight) return;
  const v = rec.channels.catering || {};
  const orders = Number(v.finalOrders);
  const gmv = Number(v.finalGmv);
  if (!Number.isFinite(orders) || !Number.isFinite(gmv)) { toast('Enter the catering orders and sales first'); return; }
  const date = rec.salesDate || state.salesDate;
  if (!rec.recordId) rec.recordId = recordIdFor(m, 'closing', date);
  if (!rec.confirmedAt) rec.confirmedAt = nowStamp();
  rec.staffName = rec.staffName || state.staff.name;
  rec.inFlight = true;
  rec.saveError = null;
  renderChecklist();
  show('view-checklist');

  const payload = {
    recordId: rec.recordId, salesDate: date, confirmedAt: rec.confirmedAt,
    staffName: state.staff.name, staffId: state.staff.id || '',
    site: m.site, siteName: m.siteName || '', kitchen: m.kitchen,
    brand: m.brand, sfdcId: m.sfdcId || '',
    orders, gmv,
    aiOrders: v.aiOrders ?? null, aiGmv: v.aiGmv ?? null,
    notes: '',
  };
  if (v.photoDirty && v.photoUrl) payload.photo = v.photoUrl;
  else if (v.photoLink) payload.photoLink = v.photoLink;

  try {
    const d = await postRecord(payload, '/api/records/catering');
    rec.inFlight = false;
    rec.saved = true;
    rec.serverSaved = true;
    rec.saveError = null;
    if (d.photoLink) {
      v.photoLink = d.photoLink;
      v.photoId = photoIdOf(d.photoLink);
      v.photoDirty = false;
      v.photoUrl = undefined;
    }
    toast(d.thirdParty
      ? `${m.brand} catering saved ✓ — logged for ${date} (partner, no licensee row)`
      : `${m.brand} catering saved ✓ — ${date} row updated, other channels untouched`);
  } catch (e) {
    rec.inFlight = false;
    rec.saveError = e.name === 'AbortError' ? 'timed out after 90s' : e.message;
    toast(`❗ ${m.brand} catering NOT saved — ${rec.saveError}. Tap the red card to retry.`);
  }
  renderChecklist();
}

/* ---------- S12 monthly dine-in: one screenshot for the whole site ----------
   Ernest 3 Aug: the food-hall accounting sheet arrives once a month. Read it,
   confirm row by row, then merge each brand's figures into its 1st-of-month row
   without touching that row's delivery numbers. */
const di = { photo: null, read: null, rows: [], busy: false };

function openDinein() {
  di.photo = null; di.read = null; di.rows = []; di.busy = false;
  $('di-sub').textContent = `${state.site.name} · ${state.site.id}`;
  renderDinein();
  show('view-dinein');
}
$('btn-dinein-back').onclick = () => { backToChecklist(); };

function renderDinein() {
  if (di.busy) {
    $('di-body').innerHTML = `<p class="ab-note"><span class="spinner sm"></span> Reading the screenshot — one moment.</p>`;
    return;
  }
  if (!di.read) {
    $('di-body').innerHTML = `
      <p class="ab-note">Upload the monthly dine-in sheet for ${esc(state.site.name)}. The month in the
        heading decides the date — “July '26” is recorded as 1 July 2026, and every brand's figures go
        into that day's row. Nothing else on those rows is touched.</p>
      <div class="photo-slot" id="di-pick"><span class="cam">${ic('camera')}</span> Upload the monthly dine-in screenshot</div>`;
    $('di-pick').onclick = () => dineinInput.click();
    return;
  }
  const r = di.read;
  const cc = r.crossCheck || {};
  const money2 = (v) => (v === null || v === undefined || v === '' ? '—' : money(Number(v)));
  // every figure here comes from the AI's read of an uploaded image — escape it like any text
  const num = (v) => (v === null || v === undefined || v === '' ? '—' : esc(String(v)));
  const attr = (v) => esc(v ?? '');
  // a figure that is not a number (typed, or read that way) blocks Save — see saveDinein()
  const badNum = (v) => v !== null && v !== undefined && v !== '' && !Number.isFinite(Number(v));
  const cls = (v) => (badNum(v) ? ' class="bad"' : '');
  const rows = di.rows.map((x, i) => `
    <div class="di-row">
      <div class="di-head"><b>${esc(x.matchedBrand)}</b><span class="bl-mini">${esc(x.kitchen)}</span></div>
      <div class="di-grid">
        <label>Dine-in orders<input inputmode="numeric" data-di="${i}" data-f="dineinOrders" value="${attr(x.dineinOrders)}"${cls(x.dineinOrders)} placeholder="—"></label>
        <label>Dine-in sales<input inputmode="decimal" data-di="${i}" data-f="dineinGmv" value="${attr(x.dineinGmv)}"${cls(x.dineinGmv)} placeholder="—"></label>
        <label>Promo orders<input inputmode="numeric" data-di="${i}" data-f="promoOrders" value="${attr(x.promoOrders)}"${cls(x.promoOrders)} placeholder="—"></label>
        <label>Promo sales<input inputmode="decimal" data-di="${i}" data-f="promoGmv" value="${attr(x.promoGmv)}"${cls(x.promoGmv)} placeholder="—"></label>
      </div>
      ${x.totalOrders !== null && x.totalOrders !== undefined
        ? `<div class="bl-mini">sheet shows ${num(x.totalOrders)} total orders for the month</div>` : ''}
    </div>`).join('');
  $('di-body').innerHTML = `
    <div class="progress-card" style="display:block">
      <span class="bl-cap">${esc(r.monthLabel)} → recorded as ${esc(r.salesDate)}</span>
      <div class="bl-big">${di.rows.length} brand${di.rows.length === 1 ? '' : 's'}</div>
      <div class="bl-mini">Dine-in ${money2(cc.ourSum && cc.ourSum.dineinGmv)} · promo ${money2(cc.ourSum && cc.ourSum.promoGmv)} · ${num(cc.ourSum && cc.ourSum.totalOrders)} orders</div>
    </div>
    ${cc.matches
      ? `<p class="ab-note">${ic('check')} Our row-by-row total matches the TOTAL line on the sheet.</p>`
      : `<div class="bl-flag">${ic('alert')} Our total does not match the sheet's TOTAL line
          (sheet ${money2(cc.sheetTotal && cc.sheetTotal.dinein_gmv)} / ${num(cc.sheetTotal && cc.sheetTotal.total_orders)} orders).
          Check the rows below${(r.unmatched || []).length ? ' — some brands did not match the ID Map' : ''}.</div>`}
    ${(r.unmatched || []).length ? `<div class="bl-flag">${ic('alert')} Not in the ID Map, so not saved:
        ${r.unmatched.map((u) => esc(u.brand)).join(', ')}. Add the brand first, then upload again.</div>` : ''}
    ${r.notes ? `<p class="ab-note">${ic('alert')} ${esc(r.notes)}</p>` : ''}
    ${rows}
    <div class="save-bar" style="position:static;padding:16px 0 24px;background:none">
      <button class="btn-primary" id="di-save">Save ${di.rows.length} brand${di.rows.length === 1 ? '' : 's'} for ${esc(r.salesDate)}</button>
      <button class="chip" id="di-redo" style="margin-top:10px">Upload a different screenshot</button>
    </div>`;
  $('di-body').querySelectorAll('[data-di]').forEach((inp) => inp.oninput = () => {
    const row = di.rows[Number(inp.dataset.di)];
    const raw = inp.value.trim();
    const isMoney = inp.dataset.f.endsWith('Gmv');
    row[inp.dataset.f] = raw === '' ? null : (isMoney ? Number(raw) : parseInt(raw, 10));
    inp.classList.toggle('bad', raw !== '' && !Number.isFinite(Number(raw)));
    diSaveState();
  });
  $('di-redo').onclick = () => { di.read = null; di.rows = []; renderDinein(); };
  $('di-save').onclick = saveDinein;
  diSaveState();
}
/* Save stays off while any figure is not a number: NaN went out as null and the
   toast still said "saved" (review 25 Sep, #16). */
function diHasBad() { return !!$('di-body').querySelector('[data-di].bad'); }
function diSaveState() {
  const b = $('di-save');
  if (b) b.disabled = diHasBad();
}

const dineinInput = makeInput({});
dineinInput.onchange = () => {
  const file = dineinInput.files && dineinInput.files[0];
  dineinInput.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => readDinein(reader.result);
  reader.readAsDataURL(file);
};
async function readDinein(dataUrl) {
  di.busy = true; renderDinein();
  try {
    // a dense table: keep it big enough for the AI to read every column
    di.photo = await downscale(dataUrl, 1800, 0.9);
    const r = await api('/api/dinein/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: di.photo, site: state.site.id }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    di.read = d;
    di.rows = d.rows.map((x) => ({ ...x }));
    toast(`${d.monthLabel} read — ${d.rows.length} brands matched`);
  } catch (e) {
    di.read = null;
    toast(`❗ Could not read the screenshot — ${e.message}`);
  } finally {
    di.busy = false;
    renderDinein();
  }
}

async function saveDinein() {
  if (!di.read || !di.rows.length) return;
  if (diHasBad()) { toast('Fix the highlighted figures first — they must be numbers'); return; }
  const btn = $('di-save');
  btn.disabled = true;
  btn.textContent = '⬆ Saving…';
  try {
    const r = await api('/api/dinein/save', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        site: state.site.id, siteName: state.site.name,
        // the server caps monthLabel at 20 characters: a long heading read off the
        // sheet made every save of that upload fail (422)
        salesDate: di.read.salesDate, monthLabel: String(di.read.monthLabel || '').slice(0, 20),
        confirmedAt: nowStamp(), staffName: state.staff.name, staffId: state.staff.id || '',
        photo: di.photo,
        rows: di.rows.map((x) => ({ kitchen: x.kitchen, brand: x.matchedBrand, sfdcId: x.sfdcId,
          dineinOrders: x.dineinOrders ?? null, dineinGmv: x.dineinGmv ?? null,
          promoOrders: x.promoOrders ?? null, promoGmv: x.promoGmv ?? null })),
      }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(detailText(d, `HTTP ${r.status}`));
    const n = (d.written || []).length + (d.created || []).length;
    toast(`${n} brand${n === 1 ? '' : 's'} saved for ${d.salesDate} ✓`
      + ((d.skipped || []).length ? ` · ${d.skipped.length} skipped` : ''));
    renderChecklist();
    show('view-checklist');
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Retry save';
    toast(`❗ Monthly dine-in NOT saved — ${e.message}`);
  }
}
