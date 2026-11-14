'use strict';

// MacroTrack side panel: today's calories and macros from MacroTrack, the day's
// food log, and logging food (search your foods, the built-in list, USDA and
// Open Food Facts, a barcode, or a quick add). Changes go straight into
// MacroTrack's data file through macrotrack.rs; MacroTrack merges them and
// syncs. Shares the right-hand spot with Calendar and Things (opening one
// closes the others) and feeds the sidebar's MacroTrack tile.
// Title-bar button, View › MacroTrack or Ctrl+Alt+M toggles it.
(function () {
  const tauri = window.__TAURI__;
  const N = window.MacroNutrition;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const trackerPrefs = () =>
    typeof state !== 'undefined' && state?.preferences ? (state.preferences.panels ||= {}) : null;
  let prefSaveTimer = 0;
  const pref = (k, v) => {
    const t = trackerPrefs();
    if (v === undefined) {
      const saved = t?.[k];
      if (saved != null) return saved;
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    }
    try {
      localStorage.setItem(k, v);
    } catch {}
    if (t && t[k] !== v) {
      t[k] = v;
      clearTimeout(prefSaveTimer);
      prefSaveTimer = setTimeout(() => {
        if (typeof save === 'function') save();
      }, 1500);
    }
  };

  /* ---------- backend ---------- */
  const call = (cmd, args) => tauri.core.invoke(cmd, args);
  const api = tauri
    ? {
        load: () => call('macro_load'),
        apply: ops => call('macro_apply', { ops }),
        fetch: url => call('macro_fetch', { url }),
        usdaKey: () => call('macro_usda_key'),
        openApp: () => call('macro_open_app'),
      }
    : sampleApi();

  // Browser preview only: a made-up MacroTrack file.
  function sampleApi() {
    const day = dkey(new Date());
    const f = (id, name, n, servings, extra = {}) => ({
      id,
      source: id.split(':')[0],
      name,
      brand: '',
      barcode: '',
      n,
      servings: [...servings, { label: 'g', g: 1 }, { label: 'oz', g: 28.3495 }],
      ca: false,
      ...extra,
    });
    const coffee = f('common:coffee-black', 'Coffee, black', { kcal: 1, p: 0.1, c: 0, f: 0 }, [
      { label: '1 cup (8 fl oz)', g: 237 },
    ]);
    const bread = f(
      'off:0068721002512',
      '100% Whole Wheat Bread',
      { kcal: 239, p: 9.9, c: 45, f: 2.8, fib: 4.2 },
      [{ label: 'serving (2 slices (71 g))', g: 71 }],
      { brand: "Dempster's" },
    );
    const pb = f(
      'off:0078742195797',
      'Creamy Peanut Butter Spread',
      { kcal: 562, p: 21.9, c: 25, f: 46.9 },
      [{ label: 'serving (2 Tbsp (32 g))', g: 32 }],
      { brand: "Member's Mark" },
    );
    const fiber = f(
      'custom:opti',
      'OPTIFIBER Prebiotic Fiber Supplement',
      { kcal: 375, p: 0, c: 100, f: 0, fib: 75 },
      [{ label: '2 tsp (4 g)', g: 4 }],
      { brand: 'KIRKLAND Signature' },
    );
    const e = (id, time, food, servingLabel, qty) => {
      const s = food.servings.find(x => x.label === servingLabel);
      return {
        id,
        time,
        food,
        servingLabel,
        qty,
        grams: s.g * qty,
        servingText: servingLabel === 'g' ? `${qty} g` : `${qty} × ${servingLabel}`,
      };
    };
    let data = {
      version: 1,
      settings: { units: 'imperial', usdaKey: '' },
      goals: { manual: false, targets: { kcal: 2130, p: 146, c: 227, f: 71 } },
      log: {
        [day]: [
          e('s1', '08:10', bread, 'serving (2 slices (71 g))', 1),
          e('s2', '08:10', pb, 'serving (2 Tbsp (32 g))', 1),
          e('s3', '08:12', coffee, '1 cup (8 fl oz)', 3),
          e('s4', '12:30', fiber, '2 tsp (4 g)', 4),
        ],
      },
      weights: {},
      customFoods: [fiber],
      favorites: ['custom:opti', 'off:0068721002512'],
      foodStats: Object.fromEntries(
        [bread, pb, coffee, fiber].map((x, i) => [
          x.id,
          { count: 3 - (i % 2), last: Date.now() - i * 1e6, food: x, servingLabel: x.servings[0].label, qty: 1 },
        ]),
      ),
    };
    const wrap = () => ({
      found: true,
      path: '(sample)',
      hash: String(JSON.stringify(data).length),
      data: JSON.parse(JSON.stringify(data)),
    });
    return {
      load: async () => wrap(),
      apply: async ops => {
        for (const op of ops) {
          const list = (data.log[op.date] ||= []);
          if (op.op === 'add') list.push(op.entry);
          if (op.op === 'update') {
            const i = list.findIndex(x => x.id === op.entry.id);
            if (i >= 0) list[i] = op.entry;
          }
          if (op.op === 'remove') data.log[op.date] = list.filter(x => x.id !== op.id);
        }
        return wrap();
      },
      fetch: async () => {
        throw new Error('offline');
      },
      usdaKey: async () => '',
      openApp: async () => {},
    };
  }

  /* ---------- helpers ---------- */
  function dkey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const today = () => dkey(new Date());
  const addDays = (k, n) => {
    const [y, m, d] = k.split('-').map(Number);
    return dkey(new Date(y, m - 1, d + n));
  };
  const nowTime = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const fmt = (n, dp = 0) =>
    (Number.isFinite(n) ? n : 0).toLocaleString(undefined, { maximumFractionDigits: dp, minimumFractionDigits: 0 });
  const asMessage = e => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));
  const timeLabel = t => {
    const [h, m] = (t || '12:00').split(':').map(Number);
    const x = new Date();
    x.setHours(h, m, 0, 0);
    return x.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  };
  const PERIODS = [
    ['Morning', h => h >= 4 && h < 11],
    ['Midday', h => h >= 11 && h < 15],
    ['Afternoon', h => h >= 15 && h < 18],
    ['Evening', h => h >= 18 && h < 22],
    ['Late night', () => true],
  ];
  const periodOf = t => PERIODS.find(([, test]) => test(parseInt((t || '12:00').split(':')[0], 10)))[0];

  function entryN(e) {
    const keys = ['kcal', 'p', 'c', 'f'];
    if (e.quick) return Object.fromEntries(keys.map(k => [k, +e[k] || 0]));
    const m = (e.grams || 0) / 100;
    return Object.fromEntries(keys.map(k => [k, (e.food?.n?.[k] || 0) * m]));
  }
  const totals = entries =>
    entries.reduce(
      (t, e) => {
        const n = entryN(e);
        for (const k in t) t[k] += n[k];
        return t;
      },
      { kcal: 0, p: 0, c: 0, f: 0 },
    );
  // Same rules as MacroTrack's targets(): manual or coached targets, with the weekly calorie schedule.
  function targets(d, date) {
    const g = d?.goals || {};
    const t = g.manual ? g.manualTargets : g.targets;
    if (!t || !(t.kcal > 0)) return null;
    const sch = g.schedule;
    if (!sch?.enabled || !Array.isArray(sch.w) || sch.w.length !== 7) return t;
    const mean = sch.w.reduce((a, b) => a + b, 0) / 7;
    const [y, m, dd] = date.split('-').map(Number);
    const f = sch.w[(new Date(y, m - 1, dd).getDay() + 6) % 7] / mean;
    if (!(mean > 0) || Math.abs(f - 1) < 0.001) return t;
    const kcal = Math.round((t.kcal * f) / 10) * 10,
      fat = Math.round(t.f * f);
    return { kcal, p: t.p, f: fat, c: Math.max(0, Math.round(t.c + (kcal - t.kcal - (fat - t.f) * 9) / 4)) };
  }
  const issues = food => (N && food?.n ? N.qualityIssues(food) : []);
  function servingText(food, s, qty) {
    if (!s) return '';
    if (s.label === 'g') return `${fmt(qty, 1)} g`;
    if (s.label === 'oz') return `${fmt(qty, 2)} oz`;
    return `${fmt(qty, 2)} × ${s.label}`;
  }
  function snapshot(food) {
    const out = {
      id: food.id,
      source: food.source,
      name: food.name,
      brand: food.brand || '',
      barcode: food.barcode || '',
      n: { ...food.n },
      servings: food.servings.map(s => ({ ...s })),
      ca: Boolean(food.ca),
    };
    for (const k of [
      'allergens',
      'basedOn',
      'note',
      'missing',
      'packageSize',
      'retrievedAt',
      'filledFrom',
      'supersedes',
      'volumeMl',
      'energyEstimated',
      'servingWarning',
    ])
      if (food[k] != null) out[k] = Array.isArray(food[k]) ? [...food[k]] : food[k];
    return out;
  }
  function defaultServing(food, d) {
    const st = d?.foodStats?.[food.id];
    if (st?.servingLabel) {
      const i = food.servings.findIndex(s => s.label === st.servingLabel);
      if (i >= 0) return { idx: i, qty: st.qty || 1 };
    }
    const i = food.servings.findIndex(s => s.label !== 'g' && s.label !== 'oz');
    return i >= 0
      ? { idx: i, qty: 1 }
      : {
          idx: Math.max(
            0,
            food.servings.findIndex(s => s.label === 'g'),
          ),
          qty: 100,
        };
  }

  /* ---------- search (same rules as MacroTrack) ---------- */
  const norm = s =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const stem = w =>
    w.length <= 3 || /\d/.test(w)
      ? w
      : w.endsWith('ies') && w.length > 4
        ? w.slice(0, -3) + 'y'
        : /(oes|ches|shes|sses|xes|zes)$/.test(w)
          ? w.slice(0, -2)
          : w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')
            ? w.slice(0, -1)
            : w;
  const toks = s => norm(s).split(' ').filter(Boolean).map(stem);
  const STOP = new Set([
    'a',
    'an',
    'the',
    'of',
    'and',
    'with',
    'in',
    'on',
    'for',
    'some',
    'my',
    'cup',
    'cups',
    'slice',
    'slices',
    'piece',
    'pieces',
    'serving',
    'servings',
    'bowl',
    'glass',
    'plate',
    'tbsp',
    'tsp',
    'oz',
    'g',
  ]);
  const SYN = { pb: 'peanut butter', oj: 'orange juice', evoo: 'olive oil', bbq: 'barbecue', mac: 'macaroni' };
  function queryToks(q) {
    const words = norm(q)
      .split(' ')
      .filter(Boolean)
      .flatMap(w => (SYN[w] ? SYN[w].split(' ') : [w]));
    let kept = words.filter(w => !STOP.has(w));
    if (kept.length > 1) kept = kept.filter(w => w.length > 1 || /\d/.test(w));
    return (kept.length ? kept : words).map(stem);
  }
  function score(food, qt, d) {
    const name = toks(food.name),
      alt = toks(`${food.aliases || ''} ${food.brand || ''}`);
    let total = 0;
    for (const t of qt) {
      let best = 0;
      for (const [list, mult] of [
        [name, 1],
        [alt, 0.75],
      ])
        for (const w of list) {
          const s = w === t ? 10 : w.startsWith(t) ? 8 : t.length >= 3 && w.includes(t) ? 4.5 : 0;
          best = Math.max(best, s * mult);
        }
      if (!best) return 0;
      total += best;
    }
    if (name[0] === qt[0]) total += 3;
    total -= name.length * 0.35;
    const st = d?.foodStats?.[food.id];
    if (st) total += Math.min(10, Math.log2(st.count + 1) * 3);
    if (d?.favorites?.includes(food.id)) total += 4;
    if (issues(food).length) total -= 3;
    return total;
  }
  // Your foods: custom foods and food history, minus originals a custom version replaces.
  function myFoods(d) {
    if (!d) return [];
    const gone = new Set((d.customFoods || []).map(f => f.supersedes).filter(Boolean));
    const map = new Map();
    for (const f of d.customFoods || []) map.set(f.id, f);
    for (const [id, st] of Object.entries(d.foodStats || {}))
      if (!map.has(id) && !gone.has(id) && st.food) map.set(id, st.food);
    return [...map.values()];
  }
  function quickPicks(d) {
    const mine = myFoods(d),
      byId = new Map(mine.map(f => [f.id, f]));
    const replace = id => (d.customFoods || []).find(f => f.supersedes === id) || byId.get(id);
    const favs = (d.favorites || []).map(replace).filter(Boolean);
    const seen = new Set(favs.map(f => f.id));
    const recent = Object.entries(d.foodStats || {})
      .filter(([, s]) => s.food && s.count > 0)
      .sort((a, b) => (b[1].last || 0) - (a[1].last || 0))
      .map(([id]) => replace(id))
      .filter(f => f && !seen.has(f.id) && seen.add(f.id))
      .slice(0, 12);
    return { favs, recent };
  }
  function localResults(q, d) {
    const qt = queryToks(q);
    if (!qt.length) return { mine: [], common: [] };
    const rank = list =>
      list
        .map(f => ({ f, s: score(f, qt, d) }))
        .filter(x => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .map(x => x.f);
    const mine = rank(myFoods(d)).slice(0, 12),
      ids = new Set(mine.map(f => f.id));
    const builtIn = typeof COMMON_FOODS !== 'undefined' ? COMMON_FOODS : [];
    const common = rank(builtIn.filter(f => !ids.has(f.id))).slice(0, 12);
    return { mine, common };
  }

  /* ---------- online databases (normalised like MacroTrack's) ---------- */
  const tidy = s => (N ? N.tidyName(s) : s);
  const OFF_FIELDS =
    'code,product_name,product_name_en,brands,nutriments,serving_size,serving_quantity,serving_quantity_unit,quantity,countries_tags';
  function fromOFF(p) {
    const n = p?.nutriments || {},
      num = v => (v == null || v === '' ? null : Number(v));
    const name = (p?.product_name_en || p?.product_name || '').trim();
    if (!name || !p.code) return null;
    const has = k => Number.isFinite(num(n[k]));
    let kcal = num(n['energy-kcal_100g']);
    if (!Number.isFinite(kcal) && has('energy_100g')) kcal = num(n.energy_100g) / 4.184;
    const out = {
      kcal: Number.isFinite(kcal) ? kcal : 0,
      p: num(n.proteins_100g) || 0,
      c: num(n.carbohydrates_100g) || 0,
      f: num(n.fat_100g) || 0,
    };
    for (const [k, f, x] of [
      ['fib', 'fiber_100g', 1],
      ['sug', 'sugars_100g', 1],
      ['sat', 'saturated-fat_100g', 1],
      ['sod', 'sodium_100g', 1000],
    ])
      if (has(f)) out[k] = num(n[f]) * x;
    for (const k in out) out[k] = Math.round(out[k] * 100) / 100;
    if (!out.kcal && !out.p && !out.c && !out.f) return null;
    const missing = [
      ['p', 'proteins_100g'],
      ['c', 'carbohydrates_100g'],
      ['f', 'fat_100g'],
    ]
      .filter(([, f]) => !has(f))
      .map(([k]) => k);
    const sq = Number(p.serving_quantity),
      unit = String(p.serving_quantity_unit || 'g').toLowerCase();
    const servings =
      sq > 0 && (unit === 'g' || unit === 'grams')
        ? [{ label: p.serving_size ? `serving (${p.serving_size})` : `serving (${sq} g)`, g: sq }]
        : [];
    return {
      id: 'off:' + p.code,
      source: 'off',
      name: tidy(name),
      brand: String(p.brands || '')
        .split(',')[0]
        .trim(),
      barcode: p.code,
      n: out,
      servings: [...servings, { label: 'g', g: 1 }, { label: 'oz', g: 28.3495 }],
      ca: (p.countries_tags || []).includes('en:canada'),
      packageSize: p.quantity || '',
      retrievedAt: Date.now(),
      ...(missing.length ? { missing } : {}),
    };
  }
  const FDC = {
    kcal: [1008, 2047, 2048],
    p: [1003],
    c: [1005],
    f: [1004],
    fib: [1079],
    sug: [2000, 1063],
    sat: [1258],
    sod: [1093],
    pot: [1092],
    calc: [1087],
    iron: [1089],
    chol: [1253],
  };
  function fromUSDA(x) {
    const byId = {};
    for (const fn of x.foodNutrients || []) {
      const id = fn.nutrientId ?? fn.nutrient?.id,
        v = fn.value ?? fn.amount;
      if (id != null && v != null && byId[id] == null) byId[id] = Number(v);
    }
    const n = {};
    for (const [k, ids] of Object.entries(FDC))
      for (const id of ids)
        if (Number.isFinite(byId[id])) {
          n[k] = Math.round(byId[id] * 100) / 100;
          break;
        }
    const missing = ['p', 'c', 'f'].filter(k => n[k] == null);
    for (const k of ['kcal', 'p', 'c', 'f']) if (n[k] == null) n[k] = 0;
    if (!n.kcal && n.p + n.c + n.f > 0) n.kcal = Math.round(n.p * 4 + n.c * 4 + n.f * 9);
    if (!n.kcal && !n.p && !n.c && !n.f) return null;
    const servings = [];
    if (x.servingSize > 0 && /^(g|grm)$/i.test(x.servingSizeUnit || ''))
      servings.push({
        label: x.householdServingFullText ? `serving (${x.householdServingFullText})` : `serving (${x.servingSize} g)`,
        g: Number(x.servingSize),
      });
    const desc = String(x.description || '')
      .replace(/\s+/g, ' ')
      .trim();
    return {
      id: 'usda:' + x.fdcId,
      source: 'usda',
      dataType: x.dataType,
      name: x.dataType === 'Branded' ? desc.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : desc,
      brand: x.brandName || x.brandOwner || '',
      barcode: x.gtinUpc || '',
      n,
      servings: [...servings, { label: 'g', g: 1 }, { label: 'oz', g: 28.3495 }],
      retrievedAt: Date.now(),
      ...(missing.length ? { missing } : {}),
    };
  }
  let keyCache = null;
  async function usdaKey() {
    if (S.data?.settings?.usdaKey) return S.data.settings.usdaKey;
    if (keyCache == null) keyCache = (await api.usdaKey().catch(() => '')) || 'DEMO_KEY';
    return keyCache;
  }
  const usdaURL = async (q, types, size) =>
    `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(await usdaKey())}&query=${encodeURIComponent(q)}&pageSize=${size}&dataType=${types.map(t => encodeURIComponent(t).replace(/\(/g, '%28').replace(/\)/g, '%29')).join(',')}`;
  const friendly = e => {
    const s = asMessage(e);
    return /offline|fetch|timed out/i.test(s)
      ? 'You seem to be offline.'
      : /rate limit|429/.test(s)
        ? 'Too many searches right now. Try again in a bit.'
        : s;
  };
  async function searchOnline(q) {
    const region = S.data?.settings?.region;
    const tag = region === 'ca' ? 'en:canada' : region === 'us' ? 'en:united-states' : null;
    const parts = await Promise.allSettled([
      usdaURL(q, ['Foundation', 'SR Legacy'], 10)
        .then(api.fetch)
        .then(r => (r.foods || []).map(fromUSDA)),
      usdaURL(q, ['Branded'], 20)
        .then(api.fetch)
        .then(r => (r.foods || []).map(fromUSDA)),
      api
        .fetch(
          `https://search.openfoodfacts.org/search?q=${encodeURIComponent(tag ? `${q} countries_tags:"${tag}"` : q)}&page_size=20&langs=en&fields=${OFF_FIELDS}`,
        )
        .then(r => (r.hits || []).map(fromOFF)),
    ]);
    const ok = parts.filter(p => p.status === 'fulfilled');
    if (!ok.length) throw new Error(friendly(parts[0].reason));
    const all = ok.flatMap(p => p.value).filter(Boolean);
    // De-duplicate by barcode or name + brand, keeping the more complete record; then rank.
    const best = new Map();
    for (const f of all) {
      const k = (N && f.barcode ? N.gtinKey(f.barcode) : '') || `${norm(f.name)}|${norm(f.brand)}`;
      const cur = best.get(k);
      if (!cur || (N && N.completeness(f) > N.completeness(cur))) best.set(k, f);
    }
    const qt = queryToks(q);
    return [...best.values()]
      .map((f, i) => ({ f, s: score(f, qt, S.data), i }))
      .sort((a, b) => (b.s > 0) - (a.s > 0) || b.s - a.s || a.i - b.i)
      .map(x => x.f)
      .slice(0, 25);
  }
  async function lookupBarcode(code) {
    if (N && !N.validGtin(code)) throw new Error('That barcode’s digits don’t check out.');
    const mine = myFoods(S.data).filter(f => f.barcode && N?.sameGtin(f.barcode, code));
    if (mine.length) return mine.find(f => f.source === 'custom') || mine[0];
    const [off, usda] = await Promise.allSettled([
      api
        .fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${OFF_FIELDS}`)
        .then(r => (r.status === 1 && r.product ? fromOFF({ ...r.product, code: r.product.code || code }) : null)),
      usdaURL(code, ['Branded'], 10)
        .then(api.fetch)
        .then(r => {
          const hit = (r.foods || []).find(x => N?.sameGtin(x.gtinUpc, code));
          return hit ? fromUSDA(hit) : null;
        }),
    ]);
    const food = N ? N.mergeProducts(off.value || null, usda.value || null) : off.value || usda.value;
    if (!food && off.status === 'rejected' && usda.status === 'rejected') throw new Error(friendly(off.reason));
    return food;
  }

  /* ---------- icons ---------- */
  const svg = (size, body) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">${body}</svg>`;
  const LOGO = (size, cls = '') =>
    `<img class="th-logo ${cls}" src="assets/macrotrack-icon@2x.png" width="${size}" height="${size}" alt="" draggable="false">`;
  const IC = {
    refresh: spin =>
      `<span class="${spin ? 'th-spin' : ''}">${svg(14, '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.7h-2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>')}</span>`,
    close: () =>
      svg(12, '<path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    more: () =>
      svg(
        14,
        '<circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/>',
      ),
    plus: () => svg(12, '<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'),
    left: () =>
      svg(
        12,
        '<path d="m10 3-5 5 5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    right: () =>
      svg(
        12,
        '<path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    search: () =>
      svg(
        13,
        '<circle cx="7" cy="7" r="4.6" stroke="currentColor" stroke-width="1.5"/><path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      ),
    star: () =>
      svg(
        10,
        '<path d="M8 1.4l2 4.15 4.55.6-3.33 3.14.85 4.51L8 11.6l-3.98 2.2.85-4.51L1.45 6.15 6 5.55z" fill="currentColor"/>',
      ),
    out: () =>
      svg(
        11,
        '<path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
  };
  // A small ring showing where a food's calories come from (protein / fat / carbs), like MacroTrack's.
  function donut(n, size = 22) {
    const parts = [
      [(n?.p || 0) * 4, 'var(--mt-pro)'],
      [(n?.f || 0) * 9, 'var(--mt-fat)'],
      [(n?.c || 0) * 4, 'var(--mt-carb)'],
    ];
    const sum = parts.reduce((a, [v]) => a + v, 0),
      r = 7,
      c = 2 * Math.PI * r;
    let off = 0;
    const arcs = sum
      ? parts
          .filter(([v]) => v > 0)
          .map(([v, col]) => {
            const len = (v / sum) * c;
            const s = `<circle cx="10" cy="10" r="${r}" stroke="${col}" stroke-width="3" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 10 10)"/>`;
            off += len;
            return s;
          })
          .join('')
      : '';
    return `<svg class="mt-donut" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="${r}" stroke="var(--sep)" stroke-width="3"/>${arcs}</svg>`;
  }

  /* ---------- state ---------- */
  const MIN_W = 280,
    MAX_W = 560,
    MIN_SHEET = 480;
  let WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || 340));
  const S = {
    open: false,
    file: null,
    data: null,
    loading: false,
    error: null,
    menu: false,
    busy: false,
    date: today(),
    expanded: null,
    undo: null,
    add: null, // { tab: 'search'|'quick', q, sel, food, idx, qty, time, online, onlineQ, searching, onlineErr, quick: {...} }
  };
  const panel = document.createElement('aside');
  panel.className = 'th-panel mt-panel';
  panel.id = 'macro-panel';
  panel.setAttribute('aria-label', 'MacroTrack');

  function shownWidth() {
    const side = document.querySelector('.sidebar')?.getBoundingClientRect().width || 0,
      room = Math.floor(innerWidth - side - MIN_SHEET);
    // Too narrow for the grid and the panel side by side: the panel floats over the grid instead.
    panel.classList.toggle('is-overlay', room < MIN_W);
    return room < MIN_W ? Math.max(240, Math.min(WIDTH, Math.floor(innerWidth - side - 24))) : Math.min(WIDTH, room);
  }
  window.addEventListener('resize', () => {
    if (S.open) panel.style.width = `${shownWidth()}px`;
  });

  const panelOn = () => window.ChronoPanels?.isOn('macrotrack') === true;
  function setOpen(open) {
    if (open && !panelOn()) return; // switched off in Settings (F-14)
    S.open = open;
    pref('chrono.macro.open', open ? '1' : '0');
    document.body.classList.toggle('macro-open', open);
    document.getElementById('toggle-macro')?.setAttribute('aria-pressed', String(open));
    if (open) {
      window.dispatchEvent(new CustomEvent('chrono:side-panel', { detail: 'macro' }));
      WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || WIDTH));
      (document.querySelector('.shell-body') || document.body).appendChild(panel);
      panel.style.width = `${shownWidth()}px`;
      if (S.date !== today() && !S.dateTouched) S.date = today();
      load();
    } else {
      panel.remove();
      S.expanded = null;
      S.menu = false;
      S.add = null;
    }
    window.dispatchEvent(new Event('resize'));
  }
  window.addEventListener('chrono:side-panel', e => {
    if (e.detail !== 'macro' && S.open) setOpen(false);
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#toggle-macro')) setOpen(!S.open);
  });
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.altKey && !e.shiftKey && (e.key === 'm' || e.key === 'M')) {
      e.preventDefault();
      setOpen(!S.open);
    }
  });

  /* ---------- data ---------- */
  function publish() {
    const d = S.data,
      k = today();
    const t = d ? totals(d.log?.[k] || []) : null;
    window.ChronoMacro = {
      found: S.file?.found,
      error: S.error,
      today: k,
      totals: t,
      targets: d ? targets(d, k) : null,
      entries: d ? (d.log?.[k] || []).length : 0,
      open: opts => {
        if (!S.open) setOpen(true);
        if (opts?.add) startAdd();
      },
    };
    window.dispatchEvent(new Event('chrono:macro'));
  }
  async function load({ quiet = false } = {}) {
    if (!quiet) {
      S.loading = true;
      render();
    }
    try {
      const f = await api.load();
      if (!S.file || f.hash !== S.file.hash) {
        S.file = f;
        S.data = f.data || null;
      }
      S.error = null;
    } catch (e) {
      S.error = asMessage(e);
    }
    S.loading = false;
    publish();
    render();
  }
  async function change(ops, undoText, undoOps) {
    S.busy = true;
    render();
    try {
      const f = await api.apply(ops);
      S.file = f;
      S.data = f.data;
      S.error = null;
      if (undoText) showUndo(undoText, undoOps ? () => change(undoOps) : null);
      return true;
    } catch (e) {
      S.error = asMessage(e);
      // Show what MacroTrack has now, so a retry starts from it.
      try {
        const f = await api.load();
        S.file = f;
        S.data = f.data || null;
      } catch {}
      return false;
    } finally {
      S.busy = false;
      publish();
      render();
    }
  }

  let undoTimer = 0;
  function showUndo(text, undo) {
    clearTimeout(undoTimer);
    S.undo = { text, undo };
    undoTimer = setTimeout(() => {
      S.undo = null;
      render();
    }, 6000);
  }

  /* ---------- adding food ---------- */
  function startAdd(tab = 'search') {
    S.add = {
      tab,
      q: '',
      sel: -1,
      food: null,
      idx: 0,
      qty: 1,
      time: S.date === today() ? nowTime() : '12:00',
      online: null,
      onlineQ: '',
      searching: false,
      onlineErr: null,
      quick: { name: '', kcal: '', p: '', f: '', c: '' },
    };
    S.expanded = null;
    render();
    requestAnimationFrame(() => $(tab === 'quick' ? '#mt-q-kcal' : '#mt-q', panel)?.focus());
  }
  function choose(food) {
    const a = S.add;
    a.food = food;
    const ds = defaultServing(food, S.data);
    a.idx = ds.idx;
    a.qty = ds.qty;
    render();
    requestAnimationFrame(() => {
      const el = $('#mt-qty', panel);
      if (el) {
        el.focus();
        el.select();
      }
    });
  }
  let onlineTimer = 0;
  function scheduleOnline() {
    clearTimeout(onlineTimer);
    const q = S.add?.q.trim() || '';
    if (q.length < 3 || /^\d{8,14}$/.test(q)) return;
    onlineTimer = setTimeout(() => runOnline(q), 600);
  }
  async function runOnline(q) {
    const a = S.add;
    if (!a || a.onlineQ === q) return;
    a.searching = true;
    a.onlineErr = null;
    render();
    try {
      const res = /^\d{8,14}$/.test(q) ? [await lookupBarcode(q)].filter(Boolean) : await searchOnline(q);
      if (S.add !== a || a.q.trim() !== q) return;
      a.online = res;
      a.onlineQ = q;
      if (/^\d{8,14}$/.test(q) && !res.length) a.onlineErr = 'No product found for that barcode.';
    } catch (e) {
      if (S.add === a) a.onlineErr = friendly(e);
    }
    if (S.add === a) {
      a.searching = false;
      render();
    }
  }
  async function logChosen() {
    const a = S.add,
      food = a?.food;
    if (!food) return;
    const s = food.servings[a.idx];
    const qty = Number(a.qty);
    if (!s || !(qty > 0)) {
      S.error = 'Enter an amount.';
      render();
      return;
    }
    const entry = {
      id: uid(),
      time: a.time || nowTime(),
      food: snapshot(food),
      servingLabel: s.label,
      qty,
      grams: Math.round(s.g * qty * 100) / 100,
      servingText: servingText(food, s, qty),
    };
    const kcal = Math.round((food.n.kcal * entry.grams) / 100);
    const ok = await change([{ op: 'add', date: S.date, entry }], `Logged ${food.name} · ${kcal} kcal`, [
      { op: 'remove', date: S.date, id: entry.id, expect: entry },
    ]);
    if (ok) {
      a.food = null;
      a.q = '';
      a.online = null;
      a.onlineQ = '';
      render();
      requestAnimationFrame(() => $('#mt-q', panel)?.focus());
    }
  }
  async function logQuick() {
    const q = S.add.quick,
      num = v => (v === '' ? 0 : Number(v));
    const p = num(q.p),
      f = num(q.f),
      c = num(q.c);
    const kcal = q.kcal === '' ? Math.round(p * 4 + f * 9 + c * 4) : num(q.kcal);
    if ([kcal, p, f, c].some(v => !Number.isFinite(v) || v < 0) || !(kcal || p || f || c)) {
      S.error = 'Enter calories or macros (numbers 0 or more).';
      render();
      return;
    }
    const entry = { id: uid(), quick: true, name: q.name.trim(), kcal, p, f, c, fib: 0, time: S.add.time || nowTime() };
    if (
      await change([{ op: 'add', date: S.date, entry }], `Logged ${fmt(kcal)} kcal`, [
        { op: 'remove', date: S.date, id: entry.id, expect: entry },
      ])
    ) {
      S.add = null;
      render();
    }
  }

  /* ---------- rendering ---------- */
  function top() {
    const menu = S.menu
      ? `<div class="th-menu" role="menu">
      <div class="th-menu-head">MacroTrack</div>
      <button class="th-menu-btn" data-act="quick-tab">Quick Add Calories</button>
      <button class="th-menu-btn" data-act="open-app">Open MacroTrack</button>
    </div>`
      : '';
    return `<header class="th-top">
      ${LOGO(20, 'th-brand')}<span class="th-top-title">MacroTrack</span>
      <span class="th-grow"></span>
      ${
        S.file?.found
          ? `<button class="th-icon-btn" data-act="refresh" aria-label="Reload" title="Reload from MacroTrack">${IC.refresh(S.loading)}</button>
      <span class="th-menu-wrap"><button class="th-icon-btn" data-act="menu" aria-label="MacroTrack options" aria-haspopup="menu" aria-expanded="${S.menu}">${IC.more()}</button>${menu}</span>`
          : ''
      }
      <button class="th-icon-btn" data-act="close" aria-label="Hide MacroTrack (Ctrl+Alt+M)" title="Hide MacroTrack (Ctrl+Alt+M)">${IC.close()}</button>
    </header>`;
  }
  function dayLabel(k) {
    const t = today();
    if (k === t) return 'Today';
    if (k === addDays(t, -1)) return 'Yesterday';
    if (k === addDays(t, 1)) return 'Tomorrow';
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function summaryHTML(entries) {
    const t = totals(entries),
      tg = targets(S.data, S.date);
    const left = tg ? tg.kcal - t.kcal : null;
    const bar = (k, label, unit, col) => {
      const goal = tg?.[k],
        v = t[k],
        pct = goal ? Math.min(100, (v / goal) * 100) : 0;
      return `<div class="mt-macro"><div class="mt-macro-top"><span><i style="background:${col}"></i>${label}</span><b>${fmt(v)}${goal ? `<small> / ${fmt(goal)}${unit}</small>` : `<small>${unit}</small>`}</b></div><div class="mt-bar"><i style="width:${pct}%;background:${col}"></i></div></div>`;
    };
    return `<div class="mt-summary">
      <div class="mt-big">${left == null ? `${fmt(t.kcal)}<small>kcal eaten</small>` : left >= 0 ? `${fmt(left)}<small>kcal left</small>` : `${fmt(-left)}<small>kcal over</small>`}</div>
      ${tg ? `<div class="mt-sub">${fmt(t.kcal)} of ${fmt(tg.kcal)} kcal</div>` : ''}
      ${bar('kcal', 'Calories', '', 'var(--mt-cal)')}${bar('p', 'Protein', ' g', 'var(--mt-pro)')}${bar('f', 'Fat', ' g', 'var(--mt-fat)')}${bar('c', 'Carbs', ' g', 'var(--mt-carb)')}
    </div>`;
  }
  function entryHTML(e) {
    const n = entryN(e),
      open = S.expanded === e.id,
      name = e.quick ? e.name || 'Quick add' : e.food.name;
    const warn =
      !e.quick && issues(e.food).length
        ? `<span class="th-tag mt-warn" title="${esc(
            issues(e.food)
              .map(x => x.text)
              .join(' '),
          )}">Check label</span>`
        : '';
    let detail = '';
    if (open && !e.quick) {
      const idx = Math.max(
        0,
        e.food.servings.findIndex(s => s.label === e.servingLabel),
      );
      detail = `<div class="th-detail mt-edit">
        <div class="mt-row"><input id="mt-e-qty" class="mt-input mt-num" type="number" min="0" step="any" value="${esc(e.qty)}" aria-label="Amount">
          <select id="mt-e-serv" class="mt-input" aria-label="Serving">${e.food.servings.map((s, i) => `<option value="${i}" ${i === idx ? 'selected' : ''}>${esc(s.label)}${s.label !== 'g' ? ` (${fmt(s.g, 1)} g)` : ''}</option>`).join('')}</select></div>
        <div class="mt-row"><input id="mt-e-time" class="mt-input" type="time" value="${esc(e.time || '12:00')}" aria-label="Time"><span class="th-grow"></span>
          <button class="th-btn" data-del="${esc(e.id)}">Delete</button><button class="th-btn primary" data-save="${esc(e.id)}">Save</button></div>
      </div>`;
    } else if (open) {
      detail = `<div class="th-detail mt-edit"><div class="mt-row"><span class="th-grow"></span><button class="th-btn" data-del="${esc(e.id)}">Delete</button></div></div>`;
    }
    return `<div class="th-item mt-entry${open ? ' open' : ''}" data-item="${esc(e.id)}">
      <span class="mt-entry-icon">${donut(e.quick ? e : e.food.n)}</span>
      <button class="th-body" data-expand="${esc(e.id)}" aria-expanded="${open}"><span class="th-title">${esc(name)}</span>
        <span class="th-meta"><span class="th-m">${esc(e.quick ? 'Quick add' : e.servingText)}</span><span class="th-m">${fmt(n.p)}P · ${fmt(n.f)}F · ${fmt(n.c)}C</span>${warn}</span></button>
      <span class="mt-kcal">${fmt(n.kcal)}</span>
      ${detail}
    </div>`;
  }
  function foodRow(f, i) {
    const a = S.add,
      ds = defaultServing(f, S.data),
      s = f.servings[ds.idx] || { g: 100, label: 'g' },
      g = s.g * ds.qty;
    const fav = S.data?.favorites?.includes(f.id);
    const chip = issues(f).length ? '<span class="th-tag mt-warn">Check label</span>' : '';
    const src =
      { common: '', usda: 'USDA', off: 'Open Food Facts', custom: 'Custom', recipe: 'Recipe', cnf: 'Health Canada' }[
        f.source
      ] ?? f.source;
    return `<button class="mt-food${a.sel === i ? ' sel' : ''}" data-food="${i}">
      ${donut(f.n)}
      <span class="mt-food-body"><span class="th-title">${fav ? `<span class="mt-fav">${IC.star()}</span>` : ''}${esc(f.name)}</span>
        <span class="th-meta">${chip}${src ? `<span class="th-m">${esc(src)}</span>` : ''}${f.brand && f.source !== 'cnf' ? `<span class="th-m">${esc(f.brand)}</span>` : ''}<span class="th-m">${esc(servingText(f, s, ds.qty))}</span></span></span>
      <span class="mt-kcal">${fmt((f.n.kcal * g) / 100)}</span>
    </button>`;
  }
  function addHTML() {
    const a = S.add;
    const tabs = `<div class="mt-tabs" role="tablist"><button role="tab" aria-selected="${a.tab === 'search'}" data-tab="search">${IC.search()} Search</button><button role="tab" aria-selected="${a.tab === 'quick'}" data-tab="quick">Quick add</button><span class="th-grow"></span><button class="th-icon-btn sm" data-act="cancel-add" aria-label="Stop adding">${IC.close()}</button></div>`;
    if (a.tab === 'quick') {
      const q = a.quick,
        field = (id, label, val, unit) =>
          `<label class="mt-field"><span>${label}</span><span class="mt-suffix"><input id="mt-q-${id}" class="mt-input mt-num" type="number" min="0" step="any" value="${esc(val)}" placeholder="${id === 'kcal' ? 'auto' : ''}"><i>${unit}</i></span></label>`;
      return `<div class="mt-add">${tabs}
        <label class="mt-field wide"><span>Label (optional)</span><input id="mt-q-name" class="mt-input" value="${esc(q.name)}" placeholder="e.g. Lunch out"></label>
        <div class="mt-grid">${field('kcal', 'Calories', q.kcal, 'kcal')}${field('p', 'Protein', q.p, 'g')}${field('f', 'Fat', q.f, 'g')}${field('c', 'Carbs', q.c, 'g')}</div>
        <div class="mt-row"><input id="mt-time" class="mt-input" type="time" value="${esc(a.time)}" aria-label="Time"><span class="th-grow"></span><button class="th-btn primary" data-act="log-quick"${S.busy ? ' disabled' : ''}>Add to Log</button></div>
      </div>`;
    }
    if (a.food) {
      const f = a.food,
        s = f.servings[a.idx],
        g = (s?.g || 0) * (Number(a.qty) || 0),
        m = g / 100;
      const miss = new Set(f.missing || []),
        v = (k, dp = 0) => (miss.has(k) ? '—' : fmt((f.n[k] || 0) * m, dp));
      const iss = issues(f);
      return `<div class="mt-add">${tabs}
        <div class="mt-chosen">
          <button class="th-icon-btn sm" data-act="back" aria-label="Back to results">${IC.left()}</button>
          ${donut(f.n, 28)}<div class="mt-chosen-name"><b>${esc(f.name)}</b><span>${esc([f.brand, { usda: 'USDA', off: 'Open Food Facts', custom: 'Custom', common: 'Built-in' }[f.source]].filter(Boolean).join(' · '))}</span></div>
        </div>
        ${iss.length ? `<div class="th-banner mt-issue">Check the label: ${esc(iss.map(x => x.text).join(' '))} Fix it in MacroTrack (Customize) if it’s wrong.</div>` : ''}
        <div class="mt-row"><input id="mt-qty" class="mt-input mt-num" type="number" min="0" step="any" value="${esc(a.qty)}" aria-label="Amount">
          <select id="mt-serv" class="mt-input" aria-label="Serving">${f.servings.map((x, i) => `<option value="${i}" ${i === a.idx ? 'selected' : ''}>${esc(x.label)}${x.label !== 'g' ? ` (${fmt(x.g, 1)} g)` : ''}</option>`).join('')}</select></div>
        <div class="mt-numbers"><div><b>${v('kcal')}</b><span>kcal</span></div><div style="--c:var(--mt-pro)"><b>${v('p', 1)}</b><span>Protein</span></div><div style="--c:var(--mt-fat)"><b>${v('f', 1)}</b><span>Fat</span></div><div style="--c:var(--mt-carb)"><b>${v('c', 1)}</b><span>Carbs</span></div></div>
        <div class="mt-row"><input id="mt-time" class="mt-input" type="time" value="${esc(a.time)}" aria-label="Time"><span class="th-grow"></span><button class="th-btn primary" data-act="log"${S.busy ? ' disabled' : ''}>Add to Log</button></div>
      </div>`;
    }
    const q = a.q.trim();
    const sections = [];
    if (!q) {
      const { favs, recent } = quickPicks(S.data);
      if (favs.length) sections.push(['Favourites', favs]);
      if (recent.length) sections.push(['Recent', recent]);
    } else {
      const { mine, common } = localResults(q, S.data);
      if (mine.length) sections.push(['Your foods', mine]);
      if (common.length) sections.push(['Common foods', common]);
      if (a.online && a.onlineQ === q) {
        const ids = new Set([...mine, ...common].map(f => f.id));
        const on = a.online.filter(f => !ids.has(f.id));
        if (on.length) sections.push([/^\d+$/.test(q) ? 'Barcode' : 'Online', on]);
      }
    }
    a.list = sections.flatMap(([, l]) => l);
    let i = 0;
    const lists = sections
      .map(([title, l]) => `<h3 class="th-sub">${title}</h3>${l.map(f => foodRow(f, i++)).join('')}`)
      .join('');
    const status = !q
      ? ''
      : a.searching
        ? '<p class="th-later">Searching USDA and Open Food Facts…</p>'
        : a.onlineErr
          ? `<p class="th-later">${esc(a.onlineErr)}</p>`
          : a.onlineQ !== q && q.length >= 2
            ? `<p class="th-later"><button class="th-link" data-act="online">Search online</button> or press Enter</p>`
            : '';
    return `<div class="mt-add">${tabs}
      <div class="mt-search">${IC.search()}<input id="mt-q" value="${esc(a.q)}" placeholder="Search foods or type a barcode" autocomplete="off" spellcheck="false" aria-label="Search foods"></div>
      <div class="mt-results">${lists || (q ? (a.searching ? '' : '<p class="th-empty">No matches in your foods or the built-in list.</p>') : '<p class="th-empty">Your favourite and recent foods show here.</p>')}${status}</div>
    </div>`;
  }
  function listHTML() {
    const entries = [...(S.data.log?.[S.date] || [])].sort((x, y) => (x.time || '').localeCompare(y.time || ''));
    const groups = [];
    for (const e of entries) {
      const p = periodOf(e.time);
      const g = groups.find(x => x.p === p);
      if (g) g.items.push(e);
      else groups.push({ p, items: [e] });
    }
    const nav = `<div class="mt-daynav"><button class="th-icon-btn sm" data-day="-1" aria-label="Previous day">${IC.left()}</button><button class="mt-day" data-act="today" title="Go to today">${esc(dayLabel(S.date))}</button><button class="th-icon-btn sm" data-day="1" aria-label="Next day">${IC.right()}</button></div>`;
    const log = groups
      .map(
        g =>
          `<h3 class="th-sub">${g.p}<span class="mt-sub-kcal">${fmt(totals(g.items).kcal)} kcal</span></h3>${g.items.map(entryHTML).join('')}`,
      )
      .join('');
    return `<div class="th-list mt-list">${nav}${summaryHTML(entries)}
      ${S.add ? addHTML() : `<button class="th-add" data-act="add">${IC.plus()} Add Food</button>`}
      <h2 class="th-h">Food Log<span class="th-count">${entries.length || ''}</span></h2>
      ${log || `<p class="th-empty">Nothing logged ${S.date === today() ? 'yet today' : 'on this day'}.</p>`}
    </div>`;
  }
  function setupHTML() {
    return `<div class="th-setup">${LOGO(64, 'th-setup-art')}<h2>MacroTrack</h2>
      <p class="th-lead">${S.error ? esc(S.error) : 'MacroTrack isn’t set up on this computer yet. Open it once and finish setup; your log will then show here.'}</p>
      <button class="th-btn primary wide" data-act="open-app">Open MacroTrack</button>
      <button class="th-link" data-act="refresh">Check again</button></div>`;
  }

  let queued = false;
  function render() {
    if (!S.open || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      paint();
    });
  }
  function paint() {
    if (!S.open) return;
    const box = $('.th-scroll', panel),
      keep = box ? box.scrollTop : 0;
    const active = document.activeElement,
      inPanel = panel.contains(active);
    const focusId = inPanel && active.id ? active.id : null,
      caret = focusId && active.selectionStart != null ? active.selectionStart : null;
    const found = S.file?.found;
    const banner = S.error && found ? `<div class="th-banner" role="status">${esc(S.error)}</div>` : '';
    const toast = S.undo
      ? `<div class="th-toast" role="status"><span>${esc(S.undo.text)}</span>${S.undo.undo ? '<button data-act="undo">Undo</button>' : ''}</div>`
      : '';
    const body =
      !S.file && !S.error
        ? '<div class="th-center"><div class="th-spinner"></div></div>'
        : !found
          ? setupHTML()
          : `${banner}<div class="th-scroll">${S.data ? listHTML() : ''}</div>${toast}<div class="th-foot">${S.busy ? 'Saving to MacroTrack…' : 'Saved in MacroTrack · syncs from there'}</div>`;
    panel.innerHTML =
      '<div class="cal-resize" role="separator" aria-orientation="vertical" aria-label="Resize MacroTrack" tabindex="0"></div>' +
      top() +
      body;
    const b = $('.th-scroll', panel);
    if (b) b.scrollTop = keep;
    if (focusId) {
      const el = panel.querySelector('#' + focusId);
      if (el) {
        el.focus();
        if (caret != null)
          try {
            el.setSelectionRange(caret, caret);
          } catch {}
      }
    }
  }

  /* ---------- events ---------- */
  panel.addEventListener('input', e => {
    const a = S.add,
      id = e.target.id;
    if (!a) return;
    if (id === 'mt-q') {
      a.q = e.target.value;
      a.sel = a.q.trim() ? 0 : -1;
      render();
      scheduleOnline();
    }
    if (id === 'mt-qty') {
      a.qty = e.target.value;
      render();
    }
    if (id === 'mt-time') a.time = e.target.value;
    if (id.startsWith('mt-q-')) a.quick[id.slice(5)] = e.target.value;
  });
  panel.addEventListener('change', e => {
    const a = S.add;
    if (e.target.id === 'mt-serv' && a?.food) {
      const old = a.food.servings[a.idx],
        nw = a.food.servings[+e.target.value],
        unit = s => s.label === 'g' || s.label === 'oz';
      if ((unit(old) || unit(nw)) && Number(a.qty)) {
        const v = (old.g * Number(a.qty)) / nw.g;
        a.qty = nw.label === 'g' ? Math.round(v) : Math.round(v * 100) / 100;
      }
      a.idx = +e.target.value;
      render();
    }
  });
  panel.addEventListener('keydown', e => {
    const a = S.add;
    if (e.target.id === 'mt-q' && a) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        a.sel = Math.max(0, Math.min((a.list?.length || 1) - 1, a.sel + (e.key === 'ArrowDown' ? 1 : -1)));
        render();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = a.q.trim();
        if (/^\d{8,14}$/.test(q) || (a.onlineQ !== q && q.length >= 2 && !(a.list || []).length)) runOnline(q);
        else if (a.list?.[a.sel]) choose(a.list[a.sel]);
        else if (q.length >= 2) runOnline(q);
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        S.add = null;
        render();
      }
      return;
    }
    if (e.key === 'Enter' && (e.target.id === 'mt-qty' || e.target.id === 'mt-time') && a?.food) {
      e.preventDefault();
      logChosen();
    }
    if (e.key === 'Enter' && e.target.id?.startsWith('mt-q-')) {
      e.preventDefault();
      logQuick();
    }
    if (e.key === 'Escape' && (S.add || S.expanded || S.menu)) {
      e.stopPropagation();
      if (S.add?.food) S.add.food = null;
      else S.add = null;
      S.expanded = null;
      S.menu = false;
      render();
    }
  });
  panel.addEventListener('click', e => {
    const foodBtn = e.target.closest('[data-food]');
    if (foodBtn && S.add) {
      choose(S.add.list[+foodBtn.dataset.food]);
      return;
    }
    const tab = e.target.closest('[data-tab]');
    if (tab && S.add) {
      S.add.tab = tab.dataset.tab;
      S.add.food = null;
      render();
      requestAnimationFrame(() => $(S.add.tab === 'quick' ? '#mt-q-kcal' : '#mt-q', panel)?.focus());
      return;
    }
    const day = e.target.closest('[data-day]');
    if (day) {
      S.date = addDays(S.date, +day.dataset.day);
      S.dateTouched = true;
      S.expanded = null;
      render();
      return;
    }
    const expand = e.target.closest('[data-expand]');
    if (expand) {
      S.expanded = S.expanded === expand.dataset.expand ? null : expand.dataset.expand;
      render();
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const entry = (S.data.log?.[S.date] || []).find(x => x.id === del.dataset.del);
      if (entry) {
        S.expanded = null;
        change(
          [{ op: 'remove', date: S.date, id: entry.id, expect: entry }],
          `Deleted ${entry.quick ? entry.name || 'quick add' : entry.food.name}`,
          [{ op: 'add', date: S.date, entry }],
        );
      }
      return;
    }
    const sv = e.target.closest('[data-save]');
    if (sv) {
      const entry = (S.data.log?.[S.date] || []).find(x => x.id === sv.dataset.save);
      if (!entry) return;
      const qty = Number($('#mt-e-qty', panel).value),
        s = entry.food.servings[+$('#mt-e-serv', panel).value];
      if (!(qty > 0) || !s) {
        S.error = 'Enter an amount.';
        render();
        return;
      }
      const next = {
        ...entry,
        qty,
        servingLabel: s.label,
        grams: Math.round(s.g * qty * 100) / 100,
        servingText: servingText(entry.food, s, qty),
        time: $('#mt-e-time', panel).value || entry.time,
      };
      S.expanded = null;
      change([{ op: 'update', date: S.date, entry: next, expect: entry }], `Updated ${entry.food.name}`, [
        { op: 'update', date: S.date, entry, expect: next },
      ]);
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) {
      if (S.menu) {
        S.menu = false;
        render();
      }
      return;
    }
    switch (act) {
      case 'close':
        setOpen(false);
        break;
      case 'refresh':
        S.menu = false;
        load();
        break;
      case 'menu':
        S.menu = !S.menu;
        render();
        break;
      case 'open-app':
        S.menu = false;
        api.openApp().catch(err => {
          S.error = asMessage(err);
          render();
        });
        render();
        break;
      case 'add':
        startAdd();
        break;
      case 'quick-tab':
        S.menu = false;
        startAdd('quick');
        break;
      case 'cancel-add':
        S.add = null;
        render();
        break;
      case 'back':
        S.add.food = null;
        render();
        requestAnimationFrame(() => $('#mt-q', panel)?.focus());
        break;
      case 'online':
        runOnline(S.add.q.trim());
        break;
      case 'log':
        logChosen();
        break;
      case 'log-quick':
        logQuick();
        break;
      case 'today':
        S.date = today();
        S.dateTouched = false;
        render();
        break;
      case 'undo': {
        const u = S.undo;
        S.undo = null;
        clearTimeout(undoTimer);
        u?.undo?.();
        render();
        break;
      }
    }
  });
  document.addEventListener('mousedown', e => {
    if (S.menu && !e.target.closest('.th-menu-wrap')) {
      S.menu = false;
      render();
    }
  });

  function setWidth(w) {
    WIDTH = Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));
    pref('chrono.calendar.width', String(WIDTH));
    panel.style.width = `${shownWidth()}px`;
    window.dispatchEvent(new Event('resize'));
  }
  panel.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.cal-resize');
    if (!handle) return;
    e.preventDefault();
    const startX = e.clientX,
      startW = panel.offsetWidth;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('cal-resizing');
    const move = ev => setWidth(startW + (startX - ev.clientX));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      document.body.classList.remove('cal-resizing');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
  panel.addEventListener('dblclick', e => {
    if (e.target.closest('.cal-resize')) setWidth(340);
  });

  // Stay current with changes made in MacroTrack: every 30 s while visible, and on coming back.
  const wanted = () => S.open || document.querySelector('.sg-macro');
  let lastTick = Date.now();
  const tick = () => {
    lastTick = Date.now();
    if (panelOn() && wanted() && !S.busy && !S.add?.food) load({ quiet: true });
  };
  setInterval(() => {
    if (!document.hidden) tick();
  }, 30000);
  window.addEventListener('focus', () => {
    if (Date.now() - lastTick > 5000) tick();
  });
  // Midnight: move the panel to the new day unless someone picked a day on purpose.
  setInterval(() => {
    if (!S.dateTouched && S.date !== today()) {
      S.date = today();
      publish();
      render();
    }
  }, 60000);

  window.addEventListener('chrono:ready', () => {
    WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || WIDTH));
    // Opened only once the tracker says the panel is switched on (F-14).
    if (!panelOn()) return;
    const open = pref('chrono.macro.open') === '1';
    if (open !== S.open) setOpen(open);
    else if (S.open) {
      panel.style.width = `${shownWidth()}px`;
      render();
    }
    if (!S.open) load({ quiet: true }).catch(() => {});
  });
})();
