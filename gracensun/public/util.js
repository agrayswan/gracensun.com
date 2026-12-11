// Tiny DOM helper: every piece of text goes in as a text node, never as HTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const formatPrice = (cents) =>
  cents === 0
    ? 'Free'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

// Dates from the server are wall-clock dates in Denver; format them without shifting time zones.
const asUTC = (d) => new Date(`${d}T12:00:00Z`);
export const formatDay = (d, opts) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(asUTC(d));
export const formatTime = (t) => {
  const [hh, mm] = t.split(':').map(Number);
  const suffix = hh < 12 ? 'am' : 'pm';
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${suffix}`;
};
