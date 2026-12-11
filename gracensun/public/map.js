import { h, reducedMotion } from './util.js';

const $ = (s, root = document) => root.querySelector(s);

// Categorical order is fixed; colour follows the community's first focus and never changes with filters.
// Palette checked with the dataviz validator (lightness, chroma, colour-blind separation, contrast on white).
export const FOCUS = [
  { key: 'Housing', color: '#00897B' },
  { key: 'Energy', color: '#C98306' },
  { key: 'Culture', color: '#B9407A' },
  { key: 'Regeneration', color: '#4069C8' },
  { key: 'Food', color: '#6C9B1A' },
];
const colorOf = (key) => FOCUS.find((f) => f.key === key)?.color || '#5E6B67';
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';

export async function initAtlas() {
  const chipsEl = $('[data-chips]');
  const listEl = $('[data-places]');
  const detailEl = $('[data-detail]');
  const plotEl = $('[data-timeline]');
  const tableBody = $('[data-timeline-table] tbody');

  let features = [];
  try {
    const res = await fetch('/api/communities');
    if (!res.ok) throw new Error();
    features = (await res.json()).features;
  } catch {
    detailEl.replaceChildren(h('p', { class: 'detail-empty' }, 'Community data couldn’t load. Refresh to try again.'));
    return;
  }
  for (const f of features) f.properties.color = colorOf(f.properties.focus[0]);

  const state = { filter: 'All', selected: null };
  const visible = () => features.filter((f) => state.filter === 'All' || f.properties.focus.includes(state.filter));

  /* ----- map ----- */
  let map = null;
  let popup = null;
  const fallback = $('[data-map-fallback]');
  if (window.maplibregl) {
    try {
      map = new window.maplibregl.Map({
        container: 'mapCanvas', style: MAP_STYLE, center: [0, 28], zoom: 1.1,
        cooperativeGestures: true, dragRotate: false, pitchWithRotate: false,
      });
      map.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      const timer = setTimeout(() => { if (!map.loaded()) fallback.hidden = false; }, 12000);
      map.on('load', () => {
        clearTimeout(timer);
        fallback.hidden = true;
        map.addSource('communities', { type: 'geojson', data: { type: 'FeatureCollection', features: visible() } });
        map.addLayer({
          id: 'c-dots', type: 'circle', source: 'communities',
          paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 2 },
        });
        map.addLayer({
          id: 'c-selected', type: 'circle', source: 'communities', filter: ['==', ['get', 'name'], ''],
          paint: { 'circle-radius': 11, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#14332E', 'circle-stroke-width': 3 },
        });
        map.on('click', 'c-dots', (e) => select(e.features[0].properties.name));
        map.on('mouseenter', 'c-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'c-dots', () => { map.getCanvas().style.cursor = ''; });
        fitAll();
      });
    } catch {
      map = null;
      fallback.hidden = false;
    }
  } else {
    fallback.hidden = false;
  }

  function fitAll() {
    if (!map) return;
    const pts = visible().map((f) => f.geometry.coordinates);
    if (!pts.length) return;
    const b = pts.reduce((acc, c) => acc.extend(c), new window.maplibregl.LngLatBounds(pts[0], pts[0]));
    map.fitBounds(b, { padding: 60, maxZoom: 5, duration: reducedMotion() ? 0 : 900 });
  }

  /* ----- chips (also the legend) ----- */
  function renderChips() {
    const chip = (key, label, count, color) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(state.filter === key),
      onclick: () => { state.filter = key; update({ refit: true }); },
    }, color ? h('span', { class: 'swatch', style: { background: color }, 'aria-hidden': 'true' }) : null, label, h('span', { class: 'count' }, count));

    chipsEl.replaceChildren(
      chip('All', 'All', features.length),
      ...FOCUS.map((f) => chip(f.key, f.key, features.filter((x) => x.properties.focus.includes(f.key)).length, f.color)),
    );
  }

  /* ----- list ----- */
  function renderList() {
    const items = visible().slice().sort((a, b) => a.properties.name.localeCompare(b.properties.name));
    listEl.replaceChildren(...items.map((f) => h('li', {},
      h('button', {
        type: 'button', 'aria-current': String(state.selected === f.properties.name),
        onclick: () => select(f.properties.name),
      },
        h('span', { class: 'swatch', style: { background: f.properties.color }, 'aria-hidden': 'true' }),
        f.properties.name,
        h('span', { class: 'yr' }, f.properties.founded),
      ),
    )));
  }

  /* ----- detail with impact ----- */
  function renderDetail() {
    const f = features.find((x) => x.properties.name === state.selected);
    if (!f) {
      detailEl.replaceChildren(h('p', { class: 'detail-empty' }, 'Select a community on the map or in the list.'));
      return;
    }
    const p = f.properties;
    const imp = p.impact || {};
    const bars = [
      ['Renewable energy', imp.renewablePercent],
      ['Food grown locally', imp.foodPercent],
    ].filter(([, v]) => typeof v === 'number');
    const hasImpact = bars.length || typeof imp.members === 'number';

    detailEl.replaceChildren(
      h('h3', {}, p.name),
      h('p', { class: 'where' }, `${p.place}. Founded ${p.founded}.`),
      h('ul', { class: 'tags', 'aria-label': 'Focus' }, ...p.focus.map((k) => h('li', {},
        h('span', { class: 'swatch', style: { background: colorOf(k) }, 'aria-hidden': 'true' }), k))),
      h('p', {}, p.summary),
      hasImpact
        ? h('div', { class: 'impact' },
            typeof imp.members === 'number' ? h('p', { class: 'where' }, `About ${imp.members.toLocaleString('en-US')} residents`) : null,
            ...bars.map(([label, v]) => h('div', { class: 'impact-row' },
              h('span', {}, label),
              h('span', { class: 'impact-track', role: 'img', 'aria-label': `${label}: ${v}%` },
                h('span', { class: 'impact-fill', style: { width: `${Math.max(0, Math.min(100, v))}%` } })),
              h('span', { class: 'impact-val' }, `${v}%`),
            )),
            imp.source ? h('a', { href: imp.source, target: '_blank', rel: 'noopener' }, 'Source') : null,
          )
        : h('p', { class: 'impact-pending' }, 'Impact figures for this community are being gathered.'),
    );
  }

  /* ----- timeline ----- */
  const years = features.map((f) => f.properties.founded);
  const minY = Math.floor((Math.min(...years) - 2) / 10) * 10;
  const maxY = Math.ceil((Math.max(...years) + 2) / 10) * 10;
  const xPct = (y) => ((y - minY) / (maxY - minY)) * 96 + 2;
  const tip = h('div', { class: 'tl-tip', hidden: true, 'aria-hidden': 'true' });

  function renderTimeline() {
    const placed = [];
    const dots = features.slice().sort((a, b) => a.properties.founded - b.properties.founded).map((f) => {
      const yr = f.properties.founded;
      let level = 0;
      while (placed.some((q) => q.level === level && Math.abs(q.yr - yr) < 3)) level++;
      placed.push({ yr, level });
      const bottom = 38 + level * 24;
      const show = () => {
        tip.textContent = `${f.properties.name}, ${yr}`;
        tip.style.left = `${Math.min(88, Math.max(12, xPct(yr)))}%`;
        tip.style.bottom = `${bottom + 18}px`;
        tip.hidden = false;
      };
      return h('button', {
        type: 'button', class: 'tl-dot',
        'aria-label': `${f.properties.name}, founded ${yr}`,
        'aria-current': String(state.selected === f.properties.name),
        style: { left: `${xPct(yr)}%`, bottom: `${bottom}px`, '--c': f.properties.color, opacity: visible().includes(f) ? '1' : '0.25' },
        onmouseenter: show, onfocus: show,
        onmouseleave: () => { tip.hidden = true; }, onblur: () => { tip.hidden = true; },
        onclick: () => select(f.properties.name),
      });
    });
    const ticks = [];
    for (let y = minY; y <= maxY; y += 10) ticks.push(h('span', { class: 'tl-tick', style: { left: `${xPct(y)}%` } }, String(y)));
    plotEl.replaceChildren(h('div', { class: 'tl-axis' }), ...ticks, ...dots, tip);
  }

  function renderTable() {
    tableBody.replaceChildren(...features.slice().sort((a, b) => a.properties.founded - b.properties.founded).map((f) =>
      h('tr', {}, h('td', {}, f.properties.name), h('td', {}, f.properties.place), h('td', {}, f.properties.founded), h('td', {}, f.properties.focus.join(', ')))));
  }

  /* ----- selection & updates ----- */
  function select(name) {
    state.selected = name;
    const f = features.find((x) => x.properties.name === name);
    if (f && state.filter !== 'All' && !f.properties.focus.includes(state.filter)) state.filter = 'All';
    update({ refit: false });
    if (map && f && map.getLayer('c-selected')) {
      map.setFilter('c-selected', ['==', ['get', 'name'], name]);
      const opts = { center: f.geometry.coordinates, zoom: Math.max(map.getZoom(), 4) };
      if (reducedMotion()) map.jumpTo(opts); else map.flyTo({ ...opts, duration: 1200 });
      popup?.remove();
      popup = new window.maplibregl.Popup({ offset: 14, closeButton: false })
        .setLngLat(f.geometry.coordinates)
        .setDOMContent(h('div', {}, h('strong', {}, f.properties.name), f.properties.place))
        .addTo(map);
    }
  }

  function update({ refit }) {
    if (state.selected) {
      const sel = features.find((x) => x.properties.name === state.selected);
      if (sel && !visible().includes(sel)) { state.selected = null; popup?.remove(); }
    }
    renderChips();
    renderList();
    renderDetail();
    renderTimeline();
    if (map && map.getSource('communities')) {
      map.getSource('communities').setData({ type: 'FeatureCollection', features: visible() });
      if (!state.selected) map.setFilter('c-selected', ['==', ['get', 'name'], '']);
      if (refit) fitAll();
    }
  }

  renderTable();
  update({ refit: false });
}
