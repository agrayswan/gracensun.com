import { h, formatPrice, reducedMotion } from './util.js';
import { initBooking } from './book.js';
import { initAtlas } from './map.js';

const $ = (s, root = document) => root.querySelector(s);

/* ---------- the day cycle: sky colour and the sun follow scroll ---------- */
const SKY = [
  { at: 0.0, top: '#F7D8BC', bottom: '#DCEDE3' }, // dawn
  { at: 0.5, top: '#CDE8EA', bottom: '#E3F2E6' }, // noon
  { at: 1.0, top: '#E6D2E6', bottom: '#F6DFCC' }, // dusk
];
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => {
  const [x, y] = [hex(a), hex(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(' ')})`;
};

function skyAt(p) {
  const i = p < SKY[1].at ? 0 : 1;
  const [a, b] = [SKY[i], SKY[i + 1]];
  const t = (p - a.at) / (b.at - a.at);
  return { top: mix(a.top, b.top, t), bottom: mix(a.bottom, b.bottom, t) };
}

function initDayCycle() {
  const root = document.documentElement;
  const header = $('.site-header');
  let queued = false;

  const update = () => {
    queued = false;
    const max = Math.max(1, root.scrollHeight - window.innerHeight);
    const p = Math.min(1, Math.max(0, window.scrollY / max));
    const sky = skyAt(p);
    root.style.setProperty('--sky-top', sky.top);
    root.style.setProperty('--sky-bottom', sky.bottom);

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
