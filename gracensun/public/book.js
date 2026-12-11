import { h, formatPrice, formatDay, formatTime } from './util.js';

const $ = (s, root = document) => root.querySelector(s);

export function initBooking(offerings) {
  const form = $('[data-booking]');
  const choices = $('[data-choices]');
  const stepTime = $('[data-step-time]');
  const stepDetails = $('[data-step-details]');
  const daysEl = $('[data-days]');
  const timesEl = $('[data-times]');
  const hint = $('[data-slot-hint]');
  const summary = $('[data-summary]');
  const errorEl = $('[data-error]');
  const submit = $('[data-submit]');

  const bookable = offerings.filter((o) => o.bookable);
  const state = { offering: null, days: [], date: null, time: null, busy: false };

  for (const o of bookable) {
    const id = `choice-${o.id}`;
    choices.append(
      h('div', { class: 'choice' },
        h('input', { type: 'radio', name: 'offering', id, value: o.id, onchange: () => choose(o.id) }),
        h('label', { for: id },
          h('span', { class: 'c-name' }, o.name),
          h('span', { class: 'c-price' }, formatPrice(o.priceCents)),
          h('span', { class: 'c-len' }, `${o.durationMin} minutes`),
        ),
      ),
    );
  }

  document.addEventListener('select-offering', (e) => {
    const input = choices.querySelector(`input[value="${CSS.escape(e.detail)}"]`);
    if (input) { input.checked = true; choose(e.detail); }
  });

  async function choose(id) {
    state.offering = bookable.find((o) => o.id === id);
    state.date = state.time = null;
    stepTime.disabled = false;
    stepDetails.disabled = true;
    daysEl.replaceChildren();
    timesEl.replaceChildren();
    hint.hidden = false;
    hint.textContent = 'Loading open times…';
    refresh();
    try {
      const res = await fetch(`/api/slots?offering=${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (state.offering?.id !== id) return; // a newer choice won
      state.days = data.days;
      renderDays();
    } catch {
      hint.replaceChildren('Open times couldn’t load. ', h('button', { type: 'button', class: 'linkish', onclick: () => choose(id) }, 'Try again'));
    }
  }

  function renderDays() {
    daysEl.replaceChildren();
    timesEl.replaceChildren();
    if (!state.days.length) {
      hint.replaceChildren('No open times in the next two months. Email ', h('a', { href: 'mailto:me@gracensun.com' }, 'me@gracensun.com'), ' and we’ll find one.');
      return;
    }
    hint.textContent = 'Choose a day.';
    for (const d of state.days) {
      daysEl.append(
        h('button', {
          type: 'button', class: 'day', 'aria-pressed': 'false', 'data-date': d.date,
          'aria-label': formatDay(d.date, { weekday: 'long', month: 'long', day: 'numeric' }),
          onclick: () => pickDay(d.date),
        },
          formatDay(d.date, { weekday: 'short' }),
          h('b', {}, formatDay(d.date, { day: 'numeric' })),
          formatDay(d.date, { month: 'short' }),
        ),
      );
    }
  }

  function pickDay(date) {
    state.date = date;
    state.time = null;
    stepDetails.disabled = true;
    for (const b of daysEl.children) b.setAttribute('aria-pressed', String(b.dataset.date === date));
    const day = state.days.find((d) => d.date === date);
    timesEl.replaceChildren(
      ...day.times.map((t) => h('button', {
        type: 'button', class: 'time', 'aria-pressed': 'false', 'data-time': t, onclick: () => pickTime(t),
      }, formatTime(t))),
    );
    hint.textContent = 'Choose a time.';
    refresh();
  }

  function pickTime(t) {
    state.time = t;
    for (const b of timesEl.children) b.setAttribute('aria-pressed', String(b.dataset.time === t));
    stepDetails.disabled = false;
    hint.hidden = true;
    refresh();
  }

  function refresh() {
    errorEl.textContent = '';
    const o = state.offering;
    submit.textContent = o && o.priceCents === 0 ? 'Book free call' : 'Continue to payment';
    if (!o) { summary.textContent = 'Nothing selected yet.'; submit.disabled = true; return; }
    if (!state.date || !state.time) {
      summary.textContent = `${o.name}, ${formatPrice(o.priceCents)}. Pick a day and time.`;
      submit.disabled = true;
      return;
    }
    const when = `${formatDay(state.date, { weekday: 'long', month: 'long', day: 'numeric' })} at ${formatTime(state.time)}`;
    summary.textContent = `${o.name} on ${when}, ${formatPrice(o.priceCents)}.`;
    submit.disabled = state.busy;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.busy || !state.offering || !state.date || !state.time) return;

    const name = form.elements.name;
    const email = form.elements.email;
    name.setAttribute('aria-invalid', String(!name.value.trim()));
    email.setAttribute('aria-invalid', String(!email.validity.valid || !email.value.trim()));
    if (!name.value.trim()) { errorEl.textContent = 'Enter your name.'; name.focus(); return; }
    if (!email.validity.valid || !email.value.trim()) { errorEl.textContent = 'Enter a valid email address.'; email.focus(); return; }

    state.busy = true;
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = state.offering.priceCents ? 'Opening secure checkout…' : 'Booking…';
    try {
      const res = await fetch('/api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offeringId: state.offering.id, date: state.date, time: state.time,
          name: name.value, email: email.value, notes: form.elements.notes.value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Booking failed. Try again.');
      window.location.assign(data.url);
    } catch (err) {
      const message = err.message || 'Booking failed. Try again.';
      submit.textContent = label;
      state.busy = false;
      submit.disabled = false;
      if (/taken/i.test(message)) await choose(state.offering.id); // reload the open times
      errorEl.textContent = message;
    }
  });
}
