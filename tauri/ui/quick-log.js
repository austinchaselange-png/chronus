'use strict';

// Quick log (Ctrl+Alt+L, from anywhere in Windows) and the focus timer.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const nowSlot = () => {
    const n = new Date();
    return n.getHours() * 2 + Math.floor(n.getMinutes() / 30);
  };
  const slotTime = i => {
    return (
      window.TimeTrackerCore?.clockText ||
      (n => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n % 1440 < 720 ? 'AM' : 'PM'}`)
    )(i * 30);
  };
  const colorOf = code => (typeof uiColor === 'function' ? uiColor(cat(code)?.color) : null) || '#8e8e93';
  const activities = () => state.categories.filter(c => c.active && c.code !== 'X');

  // Activity chooser shared by both: a search box and a list.
  function chooser({ title, sub, extra = '', onPick }) {
    document.querySelector('.ql-modal')?.remove();
    const box = document.createElement('div');
    box.className = 'ql-modal';
    const recent = (() => {
      const t = state.days.find(d => d.date === localDateKey());
      const seen = [];
      for (let i = 47; i >= 0; i--) {
        const c = t?.slots[i];
        if (c && c !== 'X' && !seen.includes(c)) seen.push(c);
      }
      return seen;
    })();
    const order = [
      ...recent.map(c => activities().find(a => a.code === c)).filter(Boolean),
      ...activities().filter(a => !recent.includes(a.code)),
    ];
    box.innerHTML = `<div class="ql-card"><div class="ql-title">${esc(title)}</div>${sub ? `<div class="ql-sub">${sub}</div>` : ''}${extra}<input class="ql-search" placeholder="Activity…" aria-label="Activity"><div class="ql-list">${order.map(a => `<button data-code="${esc(a.code)}" data-name="${esc(a.name)}" role="option"><i style="background:${colorOf(a.code)}"></i><span>${esc(a.name)}</span></button>`).join('')}</div></div>`;
    document.body.appendChild(box);
    const search = $('.ql-search', box),
      close = () => box.remove();
    search.focus();
    // Ranked like the other activity menus; arrows move the highlight and Enter picks it.
    const A = window.ChronoAutocomplete,
      list = $('.ql-list', box),
      buttons = [...list.querySelectorAll('button')];
    const nav = A
      ? A.listNav({
          input: search,
          list,
          option: 'button',
          clicks: false,
          onPick: el => el.click(),
          onEscape: () => close(),
        })
      : null;
    search.addEventListener('input', () => {
      const q = search.value.trim();
      if (A) {
        const ranked = A.rank(buttons, q, b => [b.dataset.code, b.dataset.name]);
        buttons.forEach(b => {
          b.hidden = !ranked.includes(b);
          b.querySelector('span').innerHTML = A.mark(b.dataset.name, q);
        });
        ranked.forEach(b => list.appendChild(b));
        nav.reset();
      } else {
        const low = q.toLowerCase();
        buttons.forEach(b => {
          b.hidden =
            !!low && !b.textContent.toLowerCase().includes(low) && !b.dataset.code.toLowerCase().startsWith(low);
        });
      }
    });
    nav?.reset();
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
      if (e.key === 'Enter' && e.target === search) {
        e.preventDefault();
        box.querySelector('.ql-list button:not([hidden])')?.click();
      }
    });
    box.addEventListener('mousedown', e => {
      if (e.target === box) close();
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (b) {
        close();
        onPick(b.dataset.code, box);
      }
    });
    return box;
  }

  /* ---------- Quick log ---------- */
  // Logs everything unlogged since your last entry today up to now (or just
  // this half-hour if the time right before is already logged).
  function quickLog() {
    if (typeof state === 'undefined' || !state?.days) return;
    const slot = nowSlot(),
      today = state.days.find(d => d.date === localDateKey());
    let from = slot;
    while (from > 0 && !today?.slots[from - 1] && slot - from < 12) from--;
    chooser({
      title: 'Quick log',
      sub: `<label class="ql-range"><input type="checkbox" id="ql-since" ${from < slot ? 'checked' : ''} ${from < slot ? '' : 'disabled'}> ${from < slot ? `Since ${slotTime(from)}` : 'This half-hour'} – ${slotTime(slot + 1)}</label>`,
      onPick: async (code, box) => {
        const a = $('#ql-since', box)?.checked ? from : slot;
        if (await selectSlots(localDateKey(), a, slot)) {
          assignSelection(code);
          toast(`Logged ${cat(code)?.name} ${slotTime(a)} – ${slotTime(slot + 1)}`);
        }
      },
    });
  }
  tauri?.event?.listen('chrono:quick-log', () => setTimeout(quickLog, 60));
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.altKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault();
      quickLog();
    }
  });

  /* ---------- Focus timer ---------- */
  // Pick an activity and a length. When it ends (or you stop it), the
  // half-hours it covered are logged with that activity and you get a notification.
  const KEY = 'chrono.focus';
  let focus = (() => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch {
      return null;
    }
  })();
  const keep = () => {
    try {
      focus ? localStorage.setItem(KEY, JSON.stringify(focus)) : localStorage.removeItem(KEY);
    } catch {}
  };
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tb-btn focus-btn';
  btn.id = 'toggle-focus';
  btn.setAttribute('aria-label', 'Focus timer');
  const clockSvg =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M10 2.8h4M18.5 6l1.2-1.2"/></svg>';
  const group = document.querySelector('.tb-actions');
  // After the Activities button and its divider, before Calendar / Things / MacroTrack.
  const sep = document.getElementById('tb-actions-sep');
  sep ? sep.after(btn) : group ? group.prepend(btn) : document.getElementById('toggle-calendar')?.before(btn);

  function draw() {
    if (!focus) {
      btn.innerHTML = clockSvg;
      btn.title = 'Focus timer';
      btn.classList.remove('is-running');
      btn.style.removeProperty('--c');
      return;
    }
    const left = Math.max(0, focus.end - Date.now()),
      m = Math.floor(left / 60000),
      s = Math.floor(left / 1000) % 60;
    btn.classList.add('is-running');
    btn.style.setProperty('--c', colorOf(focus.code));
    btn.innerHTML = `<span class="focus-dot"></span><span class="focus-time">${m}:${String(s).padStart(2, '0')}</span>`;
    btn.title = `Focus: ${cat(focus.code)?.name || focus.code} · click to stop and log`;
  }
  async function finish(early = false) {
    const f = focus;
    focus = null;
    keep();
    draw();
    if (!f) return;
    const start = new Date(f.start),
      end = new Date(Math.min(Date.now(), f.end));
    if (end - start < 10 * 60 * 1000) {
      toast('Focus stopped (under 10 min, nothing logged)');
      return;
    }
    // Half-hours with at least 15 minutes inside the session.
    const date = localDateKey(start);
    const a = start.getHours() * 2 + (start.getMinutes() >= 15 ? (start.getMinutes() >= 45 ? 2 : 1) : 0);
    const endDay = localDateKey(end) === date ? end : new Date(`${date}T23:59:59`);
    const b = endDay.getHours() * 2 + Math.floor(endDay.getMinutes() / 30) - (endDay.getMinutes() % 30 < 15 ? 1 : 0);
    const mins = Math.round((end - start) / 60000);
    if (b >= a && (await selectSlots(date, a, Math.min(47, b)))) assignSelection(f.code);
    toast(`Focus ${early ? 'stopped' : 'done'}: ${mins} min of ${cat(f.code)?.name}`);
    try {
      if (!early && tauri) {
        const granted = await tauri.core.invoke('plugin:notification|is_permission_granted');
        if (granted !== false || (await tauri.core.invoke('plugin:notification|request_permission')) === 'granted')
          await tauri.core.invoke('plugin:notification|notify', {
            options: { title: 'Focus done', body: `${mins} min of ${cat(f.code)?.name} logged` },
          });
      }
    } catch {}
  }
  btn.addEventListener('click', () => {
    if (focus) {
      finish(true);
      return;
    }
    const lengths = [25, 50, 90];
    let length = 50;
    const box = chooser({
      title: 'Focus timer',
      sub: 'Logs the time when it ends.',
      extra: `<div class="ql-lengths">${lengths.map(n => `<button type="button" data-len="${n}" class="${n === length ? 'on' : ''}">${n} min</button>`).join('')}</div>`,
      onPick: code => {
        focus = { code, start: Date.now(), end: Date.now() + length * 60000 };
        keep();
        draw();
        toast(`Focus started: ${length} min of ${cat(code)?.name}`);
      },
    });
    box.addEventListener('click', e => {
      const l = e.target.closest('[data-len]');
      if (!l) return;
      length = Number(l.dataset.len);
      box.querySelectorAll('[data-len]').forEach(x => x.classList.toggle('on', x === l));
      $('.ql-search', box).focus();
    });
  });
  setInterval(() => {
    if (focus && Date.now() >= focus.end) finish();
    else if (focus) draw();
  }, 1000);
  window.addEventListener('chrono:ready', draw);
  draw();

  // Register or release the system-wide shortcut to match Settings.
  async function syncHotkey() {
    if (!tauri) return;
    const want = state?.preferences?.quickLogHotkey !== false;
    try {
      await tauri.core.invoke('set_quick_log_hotkey', { enabled: want });
    } catch (e) {
      if (want) toast(String(e));
    }
  }
  window.addEventListener('chrono:ready', syncHotkey);
  // A very fast desktop load may finish before this script attaches its listener.
  if (typeof state !== 'undefined' && state?.preferences) syncHotkey();

  window.ChronoQuickLog = { open: quickLog, focus: () => focus, finish, syncHotkey };
})();
