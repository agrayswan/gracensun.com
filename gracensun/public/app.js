import { h, formatPrice, reducedMotion } from './util.js';
import { initBooking } from './book.js';
import { initAtlas } from './map.js';

const $ = (s, root = document) => root.querySelector(s);

/* ---------- the day cycle: the sky darkens from dawn to night as you scroll ----------
   Light skies sit behind dark text (About, Offerings). The sunset happens while the dark
   communities band fills the screen, so text never sits on a mid-tone sky. Booking, Contact
   and the footer are marked .night in the HTML and use light text on the night sky. */
const LIGHT = [
  { top: '#F7D8BC', bottom: '#DCEDE3' }, // dawn
  { top: '#D3E9E4', bottom: '#E3F0E2' }, // day
  { top: '#F3D6AE', bottom: '#EEDBBB' }, // golden afternoon
];
const NIGHT = [
  { top: '#21405A', bottom: '#173039' }, // early night
  { top: '#0F1E2E', bottom: '#0B191E' }, // deep night
];
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mixRGB = (a, b, t) => { const [x, y] = [hex(a), hex(b)]; return x.map((v, i) => Math.round(v + (y[i] - v) * t)); };
const toHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const mixPair = (a, b, t) => ({ top: toHex(mixRGB(a.top, b.top, t)), bottom: toHex(mixRGB(a.bottom, b.bottom, t)) });
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const along = (stops, t) => {
  const seg = (stops.length - 1) * clamp01(t);
  const i = Math.min(stops.length - 2, Math.floor(seg));
  return mixPair(stops[i], stops[i + 1], seg - i);
};
const luminance = (h) => {
  const [r, g, b] = hex(h).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

function skyFor(y, vh, max) {
  const band = document.getElementById('map');
  if (!band) return along(LIGHT, y / max);
  const top = band.offsetTop;
  const bottom = top + band.offsetHeight;
  const lightEnd = Math.max(1, top - vh);          // band starts to appear at the bottom
  const duskEnd = Math.max(top + 1, bottom - vh);  // band about to leave the bottom
  if (y <= lightEnd) return along(LIGHT, y / lightEnd);
  if (y < top) return LIGHT[LIGHT.length - 1];
  if (y < duskEnd) return mixPair(LIGHT[LIGHT.length - 1], NIGHT[0], (y - top) / (duskEnd - top));
  return mixPair(NIGHT[0], NIGHT[1], clamp01((y - duskEnd) / Math.max(1, max - duskEnd)));
}

function initDayCycle() {
  const root = document.documentElement;
  const header = $('.site-header');
  let queued = false;

  const update = () => {
    queued = false;
    const vh = window.innerHeight;
    const max = Math.max(1, root.scrollHeight - vh);
    const p = Math.min(1, Math.max(0, window.scrollY / max));
    const sky = skyFor(window.scrollY, vh, max);
    root.style.setProperty('--sky-top', sky.top);
    root.style.setProperty('--sky-bottom', sky.bottom);
    header.classList.toggle('night', luminance(sky.top) < 0.3); // light header text and a moon after dark

    // The sun rides the dotted arc in the header: a quadratic curve from (0,96) via (500,-60) to (1000,96).
    const t = reducedMotion() ? 0.5 : 0.06 + p * 0.88;
    const w = header.clientWidth;
    const hgt = header.clientHeight;
    const y = (1 - t) ** 2 * 96 + 2 * (1 - t) * t * -60 + t ** 2 * 96;
    root.style.setProperty('--sun-x', `${t * w}px`);
    root.style.setProperty('--sun-y', `${(y / 100) * hgt - 17}px`);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  update();
}

/* ---------- offerings ---------- */
function renderOfferings(offerings) {
  const list = $('[data-offerings]');
  list.replaceChildren();
  for (const o of offerings) {
    const meta = o.bookable ? `${o.durationMin} minutes, ${formatPrice(o.priceCents)}` : 'By inquiry';
    const action = o.bookable
      ? h('button', {
          class: 'btn', type: 'button',
          onclick: () => {
            document.dispatchEvent(new CustomEvent('select-offering', { detail: o.id }));
            $('#book').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' });
          },
        }, o.priceCents === 0 ? 'Book a free call' : 'Book this')
      : h('a', { class: 'btn btn-quiet', href: o.action?.href || '#contact' }, o.action?.label || 'Get in touch');

    list.append(
      h('details', { class: 'offer' },
        h('summary', {}, h('span', { class: 'offer-name' }, o.name), h('span', { class: 'offer-meta' }, meta)),
        h('div', { class: 'offer-body' }, h('p', {}, o.blurb), action),
      ),
    );
  }
}

/* ---------- contact details ---------- */
async function renderContact() {
  $('[data-year]').textContent = new Date().getFullYear();
  try {
    const site = await (await fetch('site.json')).json();
    const email = $('[data-email]');
    email.textContent = site.email;
    email.href = `mailto:${site.email}`;
    $('[data-location]').textContent = site.location;
    const socials = $('[data-socials]');
    for (const [name, url] of Object.entries(site.socials || {})) {
      if (!url) continue;
      let handle = '';
      try { handle = new URL(url).pathname.split('/').filter(Boolean).pop()?.replace(/^@/, '') || ''; } catch { /* keep the name */ }
      socials.append(h('li', {}, h('a', { href: url, rel: 'me noopener', target: '_blank' }, handle ? `@${handle} on ${name}` : name)));
    }
  } catch { /* the defaults in the HTML stay */ }
}

/* ---------- start ---------- */
initDayCycle();
renderContact();
initAtlas();

fetch('/api/offerings')
  .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
  .then((offerings) => { renderOfferings(offerings); initBooking(offerings); })
  .catch(() => {
    $('[data-offerings]').replaceChildren(
      h('p', {}, 'Offerings couldn’t load. Refresh the page, or email ', h('a', { href: 'mailto:me@gracensun.com' }, 'me@gracensun.com'), '.'),
    );
  });
