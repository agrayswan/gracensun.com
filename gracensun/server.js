'use strict';
// GracenSun server: static files + booking + Stripe Checkout (Apple Pay is offered by Checkout automatically).
// Zero dependencies. Requires Node 18+.

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

function loadEnv() {
  try {
    const text = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch { /* no .env file is fine */ }
}
loadEnv();

const PORT = Number(process.env.PORT || 3000);
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || '';
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const TZ = 'America/Denver';
// Optional: email Gracen when a booking is confirmed (uses Resend's HTTP API if configured).
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const NOTIFY_EMAIL = process.env.NOTIFY_EMAIL || '';
const FROM_EMAIL = process.env.FROM_EMAIL || '';
const CHECKOUT_MINUTES = 31; // Stripe requires Checkout Sessions to live at least 30 minutes
const HOLD_MINUTES = 35;     // keep the slot held a little longer than the Checkout Session lives

const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
// On a host with a mounted volume, set BOOKINGS_PATH (e.g. /data/bookings.json) so bookings survive redeploys.
const BOOKINGS_FILE = process.env.BOOKINGS_PATH || path.join(DATA_DIR, 'bookings.json');
fs.mkdirSync(path.dirname(BOOKINGS_FILE), { recursive: true });

// ---------- small helpers ----------
const readJson = async (file, fallback) => {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
};

let chain = Promise.resolve();
const withLock = (fn) => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
};

async function loadBookings() { return readJson(BOOKINGS_FILE, []); }
async function saveBookings(list) {
  const tmp = BOOKINGS_FILE + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(list, null, 2));
  await fsp.rename(tmp, BOOKINGS_FILE);
}

const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const pad = (n) => String(n).padStart(2, '0');
const fromMin = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;

function denverNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const o = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = o.hour === '24' ? '00' : o.hour;
  return { date: `${o.year}-${o.month}-${o.day}`, minutes: Number(hour) * 60 + Number(o.minute) };
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
const weekday = (dateStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

const isActive = (b) => b.status === 'confirmed' || (b.status === 'pending' && b.holdUntil > Date.now());

// ---------- availability ----------
async function computeSlots(offering, bookings) {
  const cfg = await readJson(path.join(DATA_DIR, 'availability.json'), { leadHours: 24, horizonDays: 60, stepMinutes: 30, hours: {} });
  const now = denverNow();
  const earliest = now.minutes + cfg.leadHours * 60; // minutes from the start of today, Denver time
  const active = bookings.filter(isActive);
  const days = [];

  for (let i = 0; i <= cfg.horizonDays; i++) {
    const date = addDays(now.date, i);
    const windows = cfg.hours[String(weekday(date))] || [];
    const taken = active.filter((b) => b.date === date).map((b) => [toMin(b.time), toMin(b.time) + b.durationMin]);
    const times = [];
    for (const [from, to] of windows) {
      for (let s = toMin(from); s + offering.durationMin <= toMin(to); s += cfg.stepMinutes) {
        const absolute = i * 1440 + s;
        if (absolute < earliest) continue;
        const clash = taken.some(([a, b]) => s < b && s + offering.durationMin > a);
        if (!clash) times.push(fromMin(s));
      }
    }
    if (times.length) days.push({ date, times });
  }
  return days;
}

// ---------- Stripe ----------
async function stripePost(endpoint, params, idempotencyKey) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.append(k, String(v));
  const res = await fetch(`https://api.stripe.com${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${STRIPE_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message || 'Stripe request failed');
  return json;
}

function verifyStripeSignature(raw, header) {
  if (!WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = parts.t;
  const sig = parts.v1;
  if (!t || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- notifications ----------
async function notifyConfirmed(b) {
  console.log(`Booking confirmed: ${b.offeringId} ${b.date} ${b.time} for ${b.name} <${b.email}>`);
  if (!RESEND_API_KEY || !NOTIFY_EMAIL || !FROM_EMAIL) return;
  const offering = (await getOfferings()).find((o) => o.id === b.offeringId);
  const text = [
    `${offering?.name || b.offeringId} on ${b.date} at ${b.time} (Mountain Time), ${b.durationMin} minutes.`,
    `Name: ${b.name}`, `Email: ${b.email}`, `Paid: $${(b.amountCents / 100).toFixed(2)}`, '', b.notes ? `Notes: ${b.notes}` : 'No notes.',
  ].join('\n');
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_EMAIL, to: [NOTIFY_EMAIL], reply_to: b.email, subject: `New booking: ${offering?.name || b.offeringId}, ${b.date} ${b.time}`, text }),
    });
  } catch (err) { console.error('Notification failed:', err.message); }
}

// ---------- http plumbing ----------
function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
};

// A fingerprint of each file's contents, so browsers can tell when it changed.
const etagCache = new Map();
async function etagFor(file, stat) {
  const key = `${file}:${stat.size}:${stat.mtimeMs}`;
  let tag = etagCache.get(key);
  if (!tag) {
    tag = `"${crypto.createHash('sha1').update(await fsp.readFile(file)).digest('base64url').slice(0, 20)}"`;
    etagCache.set(key, tag);
  }
  return tag;
}

async function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request'); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) throw new Error('not a file');
    const ext = path.extname(file).toLowerCase();
    const etag = await etagFor(file, stat);
    // Browsers keep a copy but check it on every visit, so a new upload shows up right away.
    const headers = {
      'Cache-Control': 'no-cache',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    };
    const sent = String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim().replace(/^W\//, ''));
    if (sent.includes(etag)) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  } catch {
    send(res, 404, 'Not found');
  }
}

// ---------- routes ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

async function getOfferings() { return readJson(path.join(DATA_DIR, 'offerings.json'), []); }

async function handleBook(req, res) {
  let input;
  try { input = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'Send valid JSON.' }); }

  const { offeringId, date, time } = input;
  const name = String(input.name || '').trim();
  const email = String(input.email || '').trim();
  const notes = String(input.notes || '').trim();

  if (!name || name.length > 100) return send(res, 400, { error: 'Enter your name (100 characters max).' });
  if (!EMAIL_RE.test(email) || email.length > 200) return send(res, 400, { error: 'Enter a valid email address.' });
  if (notes.length > 1000) return send(res, 400, { error: 'Notes can be up to 1,000 characters.' });
  if (!DATE_RE.test(String(date)) || !TIME_RE.test(String(time))) return send(res, 400, { error: 'Pick a date and time.' });

  const offerings = await getOfferings();
  const offering = offerings.find((o) => o.id === offeringId && o.bookable);
  if (!offering) return send(res, 400, { error: 'That offering is not bookable online.' });
  if (offering.priceCents > 0 && !STRIPE_KEY) return send(res, 503, { error: 'Online payment is not set up yet. Email me@gracensun.com to book.' });

  // Re-check availability and reserve the slot atomically.
  const result = await withLock(async () => {
    const bookings = await loadBookings();
    const days = await computeSlots(offering, bookings);
    const ok = days.some((d) => d.date === date && d.times.includes(time));
    if (!ok) return { error: 'That time was just taken. Pick another.' };
    const booking = {
      id: crypto.randomUUID(), offeringId: offering.id, date, time, durationMin: offering.durationMin,
      name, email, notes, amountCents: offering.priceCents,
      status: offering.priceCents > 0 ? 'pending' : 'confirmed',
      holdUntil: Date.now() + HOLD_MINUTES * 60 * 1000, createdAt: new Date().toISOString(),
    };
    bookings.push(booking);
    await saveBookings(bookings);
    return { booking };
  });
  if (result.error) return send(res, 409, { error: result.error });
  const { booking } = result;

  if (booking.amountCents === 0) {
    notifyConfirmed(booking);
    return send(res, 200, { url: `/booked.html?booking=${booking.id}` });
  }

  try {
    const session = await stripePost('/v1/checkout/sessions', {
      mode: 'payment',
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': offering.priceCents,
      'line_items[0][price_data][product_data][name]': offering.name,
      'line_items[0][price_data][product_data][description]': `${date} at ${time} Mountain Time, ${offering.durationMin} min`,
      customer_email: email,
      'metadata[booking_id]': booking.id,
      client_reference_id: booking.id,
      expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_MINUTES * 60,
      success_url: `${SITE_URL}/booked.html?booking=${booking.id}`,
      cancel_url: `${SITE_URL}/#book`,
    }, booking.id);
    await withLock(async () => {
      const list = await loadBookings();
      const b = list.find((x) => x.id === booking.id);
      if (b) { b.stripeSessionId = session.id; await saveBookings(list); }
    });
    return send(res, 200, { url: session.url });
  } catch (err) {
    await withLock(async () => {
      const list = await loadBookings();
      const b = list.find((x) => x.id === booking.id);
      if (b) { b.status = 'expired'; await saveBookings(list); }
    });
    console.error('Stripe error:', err.message);
    return send(res, 502, { error: 'Payment could not be started. Try again in a moment.' });
  }
}

async function handleWebhook(req, res) {
  const raw = await readBody(req, 256 * 1024);
  if (!verifyStripeSignature(raw, req.headers['stripe-signature'])) return send(res, 400, { error: 'Bad signature' });
  let event;
  try { event = JSON.parse(raw); } catch { return send(res, 400, { error: 'Bad payload' }); }

  const obj = event?.data?.object;
  const bookingId = obj?.metadata?.booking_id || obj?.client_reference_id;
  if (bookingId && (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded')) {
    if (obj.payment_status === 'paid') {
      await withLock(async () => {
        const list = await loadBookings();
        const b = list.find((x) => x.id === bookingId);
        if (b && b.status !== 'confirmed') {
          b.status = 'confirmed'; b.paidAt = new Date().toISOString(); await saveBookings(list);
          notifyConfirmed(b);
        }
      });
    }
  } else if (bookingId && (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed')) {
    await withLock(async () => {
      const list = await loadBookings();
      const b = list.find((x) => x.id === bookingId);
      if (b && b.status === 'pending') { b.status = 'expired'; await saveBookings(list); }
    });
  }
  return send(res, 200, { received: true });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  // HTTPS: Railway terminates TLS and tells us the original protocol in X-Forwarded-Proto.
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (proto === 'http' && host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.writeHead(301, { Location: `https://${host}${req.url}` });
      return res.end();
    }
    return send(res, 400, { error: 'Use HTTPS.' });
  }
  if (proto === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  try {
    if (pathname === '/api/offerings' && req.method === 'GET') return send(res, 200, await getOfferings());

    if (pathname === '/api/slots' && req.method === 'GET') {
      const offering = (await getOfferings()).find((o) => o.id === url.searchParams.get('offering') && o.bookable);
      if (!offering) return send(res, 404, { error: 'Unknown offering.' });
      return send(res, 200, { timezone: TZ, days: await computeSlots(offering, await loadBookings()) });
    }

    if (pathname === '/api/book' && req.method === 'POST') return await handleBook(req, res);
    if (pathname === '/api/webhook' && req.method === 'POST') return await handleWebhook(req, res);

    if (pathname === '/api/booking' && req.method === 'GET') {
      const id = url.searchParams.get('id') || '';
      const b = (await loadBookings()).find((x) => x.id === id);
      if (!b) return send(res, 404, { error: 'Booking not found.' });
      const offering = (await getOfferings()).find((o) => o.id === b.offeringId);
      return send(res, 200, { status: b.status, offering: offering?.name || '', date: b.date, time: b.time, timezone: TZ });
    }

    if (pathname === '/api/communities' && req.method === 'GET') {
      const text = await fsp.readFile(path.join(DATA_DIR, 'communities.geojson'), 'utf8');
      return send(res, 200, text, { 'Content-Type': 'application/geo+json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
    }

    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return await serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    return send(res, err.status || 500, { error: err.status === 413 ? 'Request too large.' : 'Something went wrong.' });
  }
});

server.listen(PORT, () => {
  console.log(`GracenSun running at ${SITE_URL}`);
  if (!STRIPE_KEY) console.log('Note: STRIPE_SECRET_KEY is not set, so paid bookings are disabled.');
});
