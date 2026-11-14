'use strict';

// Range page › Custom dates: two typeable fields and a themed month calendar.
// Typing is applied on Enter or when you leave the field (never mid-typing),
// so the page doesn't redraw while you type. Accepts "10/5/2026", "2026-10-05",
// "Oct 5 2026", "5 Oct" and "Oct 5" (this year).
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const at = k => new Date(`${k}T12:00:00`);
  const pretty = k =>
    k ? at(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  function parse(text) {
    const t = String(text || '')
      .trim()
      .toLowerCase()
      .replace(/,/g, ' ')
      .replace(/\s+/g, ' ');
    if (!t) return null;
    let y, m, d, x;
    if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) [, y, m, d] = x.map(Number);
    else if ((x = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t))) {
      m = +x[1];
      d = +x[2];
      y = x[3] ? +x[3] : new Date().getFullYear();
      if (y < 100) y += 2000;
    } else if ((x = /^([a-z]{3})[a-z]* (\d{1,2})(?: (\d{4}))?$/.exec(t))) {
      m = MONTHS.indexOf(x[1]) + 1;
      d = +x[2];
      y = x[3] ? +x[3] : new Date().getFullYear();
    } else if ((x = /^(\d{1,2}) ([a-z]{3})[a-z]*(?: (\d{4}))?$/.exec(t))) {
      d = +x[1];
      m = MONTHS.indexOf(x[2]) + 1;
      y = x[3] ? +x[3] : new Date().getFullYear();
    } else return null;
    const date = new Date(y, m - 1, d, 12);
    return m >= 1 && date.getMonth() === m - 1 && date.getDate() === d ? key(date) : null;
  }

  function mount() {
    const host = document.getElementById('range-picker');
    if (!host || host.dataset.ready) return;
    host.dataset.ready = '1';
    const startIn = document.getElementById('range-start'),
      endIn = document.getElementById('range-end');
    const min = host.dataset.min || '0000-01-01',
      max = host.dataset.max || '9999-12-31';
    let start = startIn.value,
      end = endIn.value,
      picking = null; // 'end' after the first click
    let view = at(end || start || key(new Date()));
    view.setDate(1);

    host.innerHTML = `<div class="rp-fields"><label><span>From</span><input class="rp-in" data-f="start" spellcheck="false" autocomplete="off"></label><span class="rp-dash">–</span><label><span>To</span><input class="rp-in" data-f="end" spellcheck="false" autocomplete="off"></label></div>
      <div class="rp-cal"><div class="rp-head"><button type="button" class="rp-nav" data-nav="-1" aria-label="Previous month">‹</button><span class="rp-month"></span><button type="button" class="rp-nav" data-nav="1" aria-label="Next month">›</button></div><div class="rp-grid" role="grid"></div></div>
      <div class="rp-msg" aria-live="polite"></div>`;
    const fStart = $('[data-f="start"]', host),
      fEnd = $('[data-f="end"]', host),
      msg = $('.rp-msg', host);
    const commit = () => {
      if (!start || !end) return;
      if (start > end) [start, end] = [end, start];
      startIn.value = start;
      endIn.value = end;
      endIn.dispatchEvent(new Event('change', { bubbles: true }));
    };
    function draw() {
      fStart.value = pretty(start);
      fEnd.value = pretty(end);
      $('.rp-month', host).textContent = view.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      const first = new Date(view),
        lead = (first.getDay() + 6) % 7; // Monday first
      first.setDate(1 - lead);
      const names = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(n => `<span class="rp-dow">${n}</span>`).join('');
      const today = key(new Date());
      let cells = '';
      for (let i = 0; i < 42; i++) {
        const d = new Date(first);
        d.setDate(first.getDate() + i);
        const k = key(d),
          out = d.getMonth() !== view.getMonth(),
          off = k < min || k > max;
        const inRange = start && end && k > start && k < end,
          edge = k === start || k === end;
        cells += `<button type="button" class="rp-day${out ? ' out' : ''}${inRange ? ' in' : ''}${edge ? ' edge' : ''}${k === start ? ' s' : ''}${k === end ? ' e' : ''}${k === today ? ' today' : ''}" data-k="${k}" ${off ? 'disabled' : ''}>${d.getDate()}</button>`;
      }
      $('.rp-grid', host).innerHTML = names + cells;
    }
    host.addEventListener('click', e => {
      const nav = e.target.closest('[data-nav]');
      if (nav) {
        view.setMonth(view.getMonth() + Number(nav.dataset.nav));
        draw();
        return;
      }
      const day = e.target.closest('.rp-day');
      if (!day || day.disabled) return;
      const k = day.dataset.k;
      if (picking !== 'end') {
        start = k;
        end = null;
        picking = 'end';
        msg.textContent = 'Now pick the last day';
        draw();
      } else {
        end = k;
        picking = null;
        msg.textContent = '';
        draw();
        commit();
      }
    });
    const typed = input => {
      const v = parse(input.value),
        which = input.dataset.f;
      if (!input.value.trim()) return;
      if (!v) {
        msg.textContent = 'Try a date like 10/5/2026 or Oct 5';
        input.classList.add('bad');
        return;
      }
      if (v < min || v > max) {
        msg.textContent = `Pick a date between ${pretty(min)} and ${pretty(max)}`;
        input.classList.add('bad');
        return;
      }
      input.classList.remove('bad');
      msg.textContent = '';
      if (which === 'start') start = v;
      else end = v;
      view = at(v);
      view.setDate(1);
      picking = null;
      draw();
      commit();
    };
    for (const input of [fStart, fEnd]) {
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          typed(input);
        }
        e.stopPropagation();
      });
      input.addEventListener('blur', () => typed(input));
      input.addEventListener('input', () => input.classList.remove('bad'));
      input.addEventListener('focus', () => input.select());
    }
    draw();
  }
  onRendered(mount);
  window.ChronoRangePicker = { parse };
})();
