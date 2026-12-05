(function (root) {
  const SLOT_COUNT = 48;
  const TRACKER_COLORS = {
    '9p': ['#674ea7', '#ffffff'],
    C: ['#666666', '#ffffff'],
    0: ['#242424', '#ffffff'],
    1: ['#c71634', '#ffffff'],
    2: ['#005744', '#ffffff'],
    '2b': ['#3a7d6b', '#ffffff'],
    3: ['#93c47d', '#273036'],
    4: ['#1c4587', '#ffffff'],
    '4b': ['#1155cc', '#ffffff'],
    5: ['#9fc5e8', '#273036'],
    6: ['#fff336', '#273036'],
    '6b': ['#ffe599', '#273036'],
    7: ['#ff6d01', '#ffffff'],
    '7a': ['#e69138', '#273036'],
    '7b': ['#f6b26b', '#273036'],
    '7c': ['#f9cb9c', '#273036'],
    8: ['#5b3ab1', '#ffffff'],
    '8b': ['#b4a7d6', '#273036'],
    9: ['#741b47', '#ffffff'],
    '9b': ['#a64d79', '#ffffff'],
    '9c': ['#c27ba0', '#273036'],
    '9d': ['#d5a6bd', '#273036'],
    '9e': ['#ead1dc', '#273036'],
    10: ['#bfff55', '#273036'],
    '⛳': ['#6aa84f', '#ffffff'],
    '🏌️': ['#93c47d', '#273036'],
    11: ['#b7b7b7', '#273036'],
    '11c': ['#999999', '#ffffff'],
    12: ['#134f5c', '#ffffff'],
    'T/D': ['#74818c', '#cccccc'],
    X: ['#242424', '#ffffff'],
  };
  const SIDEBAR_TILES = ['today', 'week', 'upcoming', 'now', 'month', 'sleep', 'streak', 'goals', 'things', 'macro'];
  const defaultPreferences = {
    accent: '#0a84ff',
    timelineZoom: 62,
    textScale: 100,
    layoutProfile: 'balanced',
    activityRailWidth: 240,
    showActivityRail: true,
    activityRailMode: 'panel',
    startView: 'tracker',
    overviewPeriod: 'Last 7 Days',
    weekStartsOn: 'monday',
    showCodes: false,
    compactNav: false,
    lastActivity: '9',
    recentActivities: ['9', '0', '4b', '5', '8b', '11'],
    recentCombinations: [],
    lastAssignment: null,
    customRangeStart: null,
    customRangeEnd: null,
    rangePreset: 'next-2m',
    shadeToday: true,
    gridPalette: 'things',
    timelineStart: null,
    sidebarEventCount: 3,
    eventCountdownUnit: 'auto',
    sidebarTiles: ['today', 'week', 'upcoming'],
    sidebarTodayCount: 5,
    navIcons: 'color',
    gapNudge: true,
    reminderHours: 0,
    calendarOnTimeline: true,
  };
  // Colours are interpolated into SVG/HTML attributes, so only #rrggbb is accepted.
  const HEX_COLOR = /^#[\da-f]{6}$/i;
  // Earlier built-in defaults move to the current default; a colour the user chose stays.
  // Accents that were once the default; a tracker still on one moves to the current default.
  // Graphite (#8e8e93, the default until 1.1.0) is not here: it stays a deliberate choice.
  const RETIRED_DEFAULT_ACCENTS = new Set(['#10a37f', '#4a9fe0', '#d97757']);
  const safeColor = (v, fallback) => (HEX_COLOR.test(String(v)) ? String(v) : fallback);
  // Activity codes are strings (legacy files may hold numbers); anything else is not a code.
  const normalizeCode = v =>
    typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))
      ? String(v).trim()
        ? String(v).replace(/\.0$/, '')
        : null
      : null;
  const finiteNumber = v =>
    v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
  const clampSignal = v => {
    const n = finiteNumber(v);
    return n === null ? null : Math.max(-2, Math.min(2, Math.round(n)));
  };
  const DAY_FIELDS = new Set([
    'date',
    'slots',
    'secondarySlots',
    'notes',
    'planned',
    'mood',
    'energy',
    'legacyMood',
    'plan',
    'projects',
    'withSlots',
    'tags',
  ]);
  // 12- or 24-hour times everywhere (1.2): Settings › General › Time format. 'system' follows
  // the clock in Windows' regional format.
  let clock24 = null;
  function uses24h() {
    if (clock24 !== null) return clock24;
    try {
      const cycle = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
      return cycle === 'h23' || cycle === 'h24';
    } catch {
      return false;
    }
  }
  function setTimeFormat(format) {
    clock24 = format === '24' ? true : format === '12' ? false : null;
  }
  /**
   * Minutes after midnight as a clock time: "2:30 PM" or "14:30". `short`: "2:30p" or "14:30",
   * for tight spaces. 1440 (the end of the day) reads as midnight.
   */
  function clockText(minutes, { short = false } = {}) {
    const m = ((Math.round(minutes) % 1440) + 1440) % 1440,
      h = Math.floor(m / 60),
      mm = String(m % 60).padStart(2, '0');
    if (uses24h()) return `${String(h).padStart(2, '0')}:${mm}`;
    return short ? `${h % 12 || 12}:${mm}${h < 12 ? 'a' : 'p'}` : `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
  }
  /** Options for toLocaleTimeString and friends, so a Date follows the same choice. */
  const hourCycle = () => ({ hour12: !uses24h() });
  /** A Date's time of day, in the chosen format. */
  const timeText = date => date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...hourCycle() });
  // Day tags (1.2): what kind of day it was. Each tag says how its days count (1.2.1):
  // as usual (exclude false), with goals and streaks taking the day off (skipGoals), or left
  // out of averages, goals and streaks (exclude true). A tag can also repeat on weekdays
  // (weekdays: 0 = Sunday … 6 = Saturday), and a day can turn a repeating tag off ("-id" in
  // its tags). A tracker without any gets these; each can be renamed, recoloured, reordered or
  // removed, and more added.
  const DEFAULT_DAY_TAGS = [
    { id: 'workday', name: 'Workday', color: '#5e5ce6', exclude: false },
    { id: 'rest', name: 'Rest day', color: '#ff9f0a', exclude: false, skipGoals: true },
    { id: 'vacation', name: 'Vacation', color: '#30d158', exclude: true },
    { id: 'sick', name: 'Sick', color: '#ff6482', exclude: true },
    { id: 'travel', name: 'Travel', color: '#64d2ff', exclude: true },
  ];
  // The 1.2.0 set. A tracker that still has it exactly as it came gets the set above once
  // (preferences.dayTagSet); Sick, Travel and Vacation keep their ids, so tagged days stay.
  const DAY_TAGS_120 = [
    { id: 'sick', name: 'Sick', color: '#ff6482', exclude: true },
    { id: 'travel', name: 'Travel', color: '#64d2ff', exclude: true },
    { id: 'vacation', name: 'Vacation', color: '#30d158', exclude: true },
  ];
  const weekdayOf = date => new Date(`${date}T12:00:00`).getDay();
  /**
   * The tag ids a day has, in the order of state.dayTags: its own, and those repeating on its
   * weekday that it hasn't turned off. `day` may be missing (a date with no row yet).
   */
  function dayTagIds(state, day, date = day?.date) {
    const own = day?.tags || [];
    const weekday = date ? weekdayOf(date) : -1;
    return (state?.dayTags || [])
      .filter(t => own.includes(t.id) || (t.weekdays?.includes(weekday) && !own.includes(`-${t.id}`)))
      .map(t => t.id);
  }
  // Goals (1.2) can be per day, week, month or year; a goal's target for any span of days is
  // its rate per day times the days counted.
  const GOAL_PERIOD_DAYS = { day: 1, week: 7, month: 365.25 / 12, year: 365.25 };
  const GOAL_MAX_HOURS = { day: 24, week: 168, month: 744, year: 8784 };
  /**
   * What a goal asks for: { period, hours }. A month's or year's activity goal is stored as its
   * weekly share in `hours`/`period` (what versions before 1.2 read) with the real target in
   * `every`/`target`, so an older PC shows a sensible weekly goal instead of "40 h a week"
   * for "40 h a month" (audit 2026-12-01 #2, D-06). The rate per day is the same either way.
   */
  const goalSpec = goal =>
    goal?.every
      ? { period: goal.every, hours: Number(goal.target) || 0 }
      : { period: goal?.period || 'week', hours: Number(goal?.hours ?? goal?.weeklyHours) || 0 };
  /** An activity goal as stored, from what it asks for. */
  function activityGoal(code, hours, period) {
    const p = ['day', 'week', 'month', 'year'].includes(period) ? period : 'week';
    const h = Math.max(0, Math.min(GOAL_MAX_HOURS[p], Number(hours) || 0));
    if (p === 'day' || p === 'week') return { code: String(code), hours: h, period: p };
    const share = Math.round(((h * 7) / GOAL_PERIOD_DAYS[p]) * 100) / 100;
    return { code: String(code), hours: share, period: 'week', every: p, target: h };
  }
  /** Hours a goal asks for per day. */
  const goalRate = goal => {
    const spec = goalSpec(goal);
    return spec.hours / (GOAL_PERIOD_DAYS[spec.period] || GOAL_PERIOD_DAYS.week);
  };
  const arr = v => (Array.isArray(v) ? v : []),
    obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  // Local calendar date (YYYY-MM-DD); reports and the grid must agree on 'today'.
  const localDateKey = (date = new Date()) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  /** A day with nothing in it, shaped like a normalized day. */
  const blankDay = date => ({
    date,
    slots: Array(SLOT_COUNT).fill(null),
    secondarySlots: Array(SLOT_COUNT).fill(null),
    notes: Array(SLOT_COUNT).fill(null),
    planned: Array(SLOT_COUNT).fill(false),
    mood: null,
    energy: null,
    legacyMood: null,
  });
  /** `days` (sorted) with a blank day added for every missing date between the first and last. */
  function fillDayGaps(days) {
    if (days.length < 2) return days;
    const at = key => new Date(`${key}T12:00:00`);
    // Forty years of rows at most: a damaged date far off must not fill memory.
    if (!((at(days[days.length - 1].date) - at(days[0].date)) / 86400000 < 40 * 366)) return days;
    const out = [];
    for (const day of days) {
      const prev = out[out.length - 1];
      if (prev && prev.date < day.date) {
        const cursor = at(prev.date);
        for (
          cursor.setDate(cursor.getDate() + 1);
          localDateKey(cursor) < day.date;
          cursor.setDate(cursor.getDate() + 1)
        )
          out.push(blankDay(localDateKey(cursor)));
      }
      out.push(day);
    }
    return out;
  }
  const daysOf = input => (Array.isArray(input) ? input : input && Array.isArray(input.days) ? input.days : []);
  // The activity a half-hour was shared with (companions.js): an activity code, kept only on
  // cells with a real activity and never that same activity. validCodes, when given, must
  // hold it.
  const cleanWith = (code, value, validCodes) => {
    const next = normalizeCode(value);
    return code && code !== 'X' && next && next !== 'X' && next !== code && (!validCodes || validCodes.has(next))
      ? next
      : null;
  };
  const withAt = (day, index) => day?.withSlots?.[index] ?? null;
  function setWith(day, index, value) {
    const next = cleanWith(day.slots?.[index], value);
    if (next === null && !Array.isArray(day.withSlots)) return;
    if (!Array.isArray(day.withSlots)) day.withSlots = Array(SLOT_COUNT).fill(null);
    day.withSlots[index] = next;
  }
  const ensureNotes = day => {
    if (!Array.isArray(day.notes)) day.notes = [];
    if (day.notes.length < SLOT_COUNT) day.notes.length = SLOT_COUNT;
    return day.notes;
  };

  function normalize(payload) {
    const s = payload && typeof payload === 'object' ? payload : {},
      incomingSchema = Number(s.schemaVersion || 1);
    s.schemaVersion = Math.max(7, incomingSchema);
    s.year = Number(s.year || new Date().getFullYear());
    s.categories = arr(s.categories)
      .filter(c => c && typeof c === 'object' && normalizeCode(c.code))
      .map(c => {
        const code = normalizeCode(c.code),
          official = Object.hasOwn(TRACKER_COLORS, code) ? TRACKER_COLORS[code] : null;
        // A valid stored colour always wins; the built-in palette only fills in missing or invalid colours.
        return {
          code,
          name: typeof c.name === 'string' && c.name ? c.name : code,
          group: typeof c.group === 'string' && c.group ? c.group : 'Other',
          color: safeColor(c.color, official?.[0] || '#636366'),
          textColor: safeColor(c.textColor, official?.[1] || '#ffffff'),
          active: c.active !== false,
          notes: typeof c.notes === 'string' ? c.notes : '',
        };
      });
    const validCodes = new Set(s.categories.filter(c => c.code && c.code !== 'X').map(c => c.code));
    s.days = arr(s.days)
      .filter(d => d && typeof d === 'object' && typeof d.date === 'string')
      .map(d => {
        const rawMood = finiteNumber(d.mood),
          mood = incomingSchema < 5 ? rawMood : clampSignal(d.mood),
          legacyMood =
            d.legacyMood ??
            (rawMood === null && d.mood !== '' && d.mood !== null && d.mood !== undefined ? String(d.mood) : null);
        const slots = Array.from({ length: SLOT_COUNT }, (_, i) => normalizeCode(d.slots?.[i]));
        const secondarySlots = Array.from({ length: SLOT_COUNT }, (_, i) => {
          const secondary = normalizeCode(d.secondarySlots?.[i]),
            primary = slots[i];
          return primary && primary !== 'X' && validCodes.has(secondary) && secondary !== primary ? secondary : null;
        });
        /* Fields this version doesn't know stay on the day (a newer version or a tool may have added them). */
        const extra = Object.fromEntries(Object.entries(d).filter(([k]) => !DAY_FIELDS.has(k)));
        return {
          ...extra,
          date: d.date,
          slots,
          secondarySlots,
          notes: Array.from({ length: SLOT_COUNT }, (_, i) =>
            typeof d.notes?.[i] === 'string' && d.notes[i].trim() ? d.notes[i] : null,
          ),
          planned: Array.from({ length: SLOT_COUNT }, (_, i) => Boolean(d.planned?.[i])),
          mood,
          energy: clampSignal(d.energy),
          legacyMood,
          ...(Array.isArray(d.plan)
            ? {
                plan: Array.from({ length: SLOT_COUNT }, (_, i) =>
                  typeof d.plan[i] === 'string' && d.plan[i].length <= 8 ? d.plan[i] : null,
                ),
              }
            : {}),
          ...(Array.isArray(d.projects)
            ? {
                projects: Array.from({ length: SLOT_COUNT }, (_, i) =>
                  typeof d.projects[i] === 'string' && d.projects[i].length <= 64 ? d.projects[i] : null,
                ),
              }
            : {}),
          ...(withSlots => (withSlots.some(Boolean) ? { withSlots } : {}))(
            Array.from({ length: SLOT_COUNT }, (_, i) => cleanWith(slots[i], arr(d.withSlots)[i], validCodes)),
          ),
          ...(tags => (tags.length ? { tags } : {}))(
            // Up to 30 tags (ids of 64 characters at most), each as "id" or "-id"; integrity.rs
            // allows 64 entries of 65 (final audit 2026-12-05, DS2: 20 here dropped the rest).
            [...new Set(arr(d.tags).filter(t => typeof t === 'string' && t && t.length <= 65))].slice(0, 64),
          ),
        };
      });
    s.days.sort((a, b) => a.date.localeCompare(b.date));
    // Every date between the first day and the last is a row. Saves leave out the empty days
    // after today (audit 2026-11-27, B-03), so the days kept for their plans (Dec 3, 7, 10…)
    // came back with gaps between them: Range and the Timeline skipped those dates, and when
    // one became today it had no row to log into (audit 2026-12-03, E-01).
    s.days = fillDayGaps(s.days);
    s.goals = { academic: 15, sleep: 56, exerciseDays: 3, completeDays: 7, ...obj(s.goals) };
    const availableGroups = [...new Set(s.categories.filter(c => c.code !== 'X').map(c => c.group))];
    const legacyTargets = [
      { group: 'Productive', weeklyHours: Math.max(0, Number(s.goals.academic) || 0) },
      { group: 'Sleep', weeklyHours: Math.max(0, Number(s.goals.sleep) || 0) },
    ].filter(g => availableGroups.includes(g.group));
    {
      const codes = new Set(s.categories.map(c => c.code));
      s.goals.activityTargets = Array.isArray(s.goals.activityTargets)
        ? s.goals.activityTargets
            .filter(g => g && typeof g === 'object' && codes.has(String(g.code)))
            .map(g => {
              // 1.2.0 stored a month's goal as period 'month'; now as a weekly share plus every/target.
              const spec = ['month', 'year'].includes(g.every)
                ? { period: g.every, hours: g.target }
                : { period: g.period, hours: g.hours };
              return activityGoal(g.code, spec.hours, spec.period);
            })
        : [];
    }
    s.goals.groupTargets = Array.isArray(s.goals.groupTargets)
      ? s.goals.groupTargets
          .filter(g => g && typeof g === 'object' && availableGroups.includes(g.group))
          .map(g => {
            // `hours` per `period` (1.2). `weeklyHours` stays for older versions: a month's or
            // year's goal as its weekly share, so they show something sensible.
            const period = ['week', 'month', 'year'].includes(g.period) ? g.period : 'week';
            const hours = Math.max(0, Math.min(GOAL_MAX_HOURS[period], Number(g.hours ?? g.weeklyHours) || 0));
            const weeklyHours =
              period === 'week' ? hours : Math.round(((hours * 7) / GOAL_PERIOD_DAYS[period]) * 10) / 10;
            return { group: g.group, period, hours, weeklyHours };
          })
      : legacyTargets.map(g => ({ ...g, period: 'week', hours: g.weeklyHours }));
    s.preferences = { ...defaultPreferences, ...obj(s.preferences) };
    if (
      !HEX_COLOR.test(String(s.preferences.accent)) ||
      RETIRED_DEFAULT_ACCENTS.has(String(s.preferences.accent).toLowerCase())
    )
      s.preferences.accent = defaultPreferences.accent;
    if (incomingSchema < 3) s.preferences.startView = 'tracker';
    s.preferences.shadeToday = s.preferences.shadeToday !== false;
    s.preferences.autoFit = s.preferences.autoFit !== false;
    s.preferences.hiddenPages = Array.isArray(s.preferences.hiddenPages)
      ? [
          ...new Set(
            s.preferences.hiddenPages.filter(v =>
              ['monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review'].includes(v),
            ),
          ),
        ]
      : [];
    s.preferences.quickLogHotkey = s.preferences.quickLogHotkey !== false;
    s.preferences.appIcon =
      typeof s.preferences.appIcon === 'string' && /^[a-z0-9-]{1,40}$/.test(s.preferences.appIcon)
        ? s.preferences.appIcon
        : 'dial';
    s.preferences.rangePreset = ['next-2m', 'next-3m', 'next-6m', 'last-2m', 'last-6m', 'custom'].includes(
      s.preferences.rangePreset,
    )
      ? s.preferences.rangePreset
      : 'next-2m';
    s.preferences.eventCountdownUnit = ['auto', 'days', 'weeks', 'months'].includes(s.preferences.eventCountdownUnit)
      ? s.preferences.eventCountdownUnit
      : 'auto';
    s.preferences.sidebarEventCount = Math.max(
      0,
      Math.min(10, Math.round(Number(s.preferences.sidebarEventCount)) || 0),
    );
    /* Sidebar tiles: known ids only, each once, in the chosen order (an empty list hides them all). */ s.preferences.navIcons =
      s.preferences.navIcons === 'mono' ? 'mono' : 'color';
    s.preferences.panels = obj(s.preferences.panels);
    for (const [k, v] of Object.entries(s.preferences.panels))
      if (!/^chrono\.(calendar|things)\.[a-zA-Z]+$/.test(k) || typeof v !== 'string' || v.length > 40)
        delete s.preferences.panels[k];
    s.preferences.gapNudge = s.preferences.gapNudge !== false;
    s.preferences.beta = {
      projects: true,
      planActual: true,
      smartFill: true,
      idle: true,
      idleMinutes: 120,
      ...obj(s.preferences.beta),
    };
    for (const k of ['projects', 'planActual', 'smartFill', 'idle'])
      s.preferences.beta[k] = s.preferences.beta[k] !== false;
    s.preferences.beta.idleMinutes = [30, 60, 90, 120, 180].includes(Number(s.preferences.beta.idleMinutes))
      ? Number(s.preferences.beta.idleMinutes)
      : 120;
    s.projects = Array.isArray(s.projects)
      ? s.projects
          .filter(p => p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string')
          .map(p => ({
            id: p.id.slice(0, 64),
            name: p.name.slice(0, 80),
            color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#0a84ff',
            thingsId: typeof p.thingsId === 'string' ? p.thingsId.slice(0, 64) : null,
          }))
      : [];
    s.recurring = Array.isArray(s.recurring)
      ? s.recurring.filter(r => r && typeof r === 'object' && typeof r.id === 'string')
      : [];
    s.calendarRules = Array.isArray(s.calendarRules)
      ? s.calendarRules.filter(r => r && typeof r === 'object' && typeof r.match === 'string')
      : [];
    if (
      s.preferences.dayTagSet !== 2 &&
      Array.isArray(s.dayTags) &&
      JSON.stringify(s.dayTags) === JSON.stringify(DAY_TAGS_120)
    )
      s.dayTags = DEFAULT_DAY_TAGS;
    s.preferences.dayTagSet = 2;
    s.dayTags = (Array.isArray(s.dayTags) ? s.dayTags : DEFAULT_DAY_TAGS)
      .filter(t => t && typeof t === 'object' && typeof t.id === 'string' && /^[^-]/.test(t.id) && t.id.length <= 64)
      .map(t => {
        const weekdays = [...new Set(arr(t.weekdays).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort(
          (a, b) => a - b,
        );
        return {
          id: t.id,
          name: String(t.name || t.id).slice(0, 40),
          color: HEX_COLOR.test(String(t.color)) ? t.color : '#8e8e93',
          exclude: t.exclude !== false,
          ...(t.exclude === false && t.skipGoals === true ? { skipGoals: true } : {}),
          ...(weekdays.length ? { weekdays } : {}),
        };
      })
      .filter((t, i, all) => all.findIndex(o => o.id === t.id) === i)
      .slice(0, 30);
    {
      // A tag no longer defined comes off the days that had it (and so does "-id", a day
      // turning off a repeating tag).
      const known = new Set(s.dayTags.map(t => t.id));
      for (const d of s.days)
        if (d.tags) {
          d.tags = d.tags.filter(id => known.has(id.replace(/^-/, '')));
          if (!d.tags.length) delete d.tags;
        }
    }
    s.preferences.totalsStrip = s.preferences.totalsStrip !== false;
    s.preferences.timeFormat = ['system', '12', '24'].includes(s.preferences.timeFormat)
      ? s.preferences.timeFormat
      : 'system';
    setTimeFormat(s.preferences.timeFormat);
    s.preferences.calendarOnTimeline = s.preferences.calendarOnTimeline !== false;
    s.preferences.reminderHours = [0, 1, 2, 3].includes(Number(s.preferences.reminderHours))
      ? Number(s.preferences.reminderHours)
      : 0;
    s.preferences.sidebarTodayCount = Math.max(
      0,
      Math.min(10, Math.round(Number(s.preferences.sidebarTodayCount ?? 5)) || 0),
    );
    s.preferences.sidebarTiles = Array.isArray(s.preferences.sidebarTiles)
      ? [...new Set(s.preferences.sidebarTiles.filter(id => SIDEBAR_TILES.includes(id)))]
      : [...defaultPreferences.sidebarTiles];
    // Upcoming events (exams, deadlines, trips): one entry per date, optional time and note.
    const validEventDate = value => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T12:00:00.000Z`);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    const validEventTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    const seenEvents = new Set();
    s.events = arr(s.events)
      .filter(
        e => e && typeof e === 'object' && validEventDate(e.date) && typeof e.title === 'string' && e.title.trim(),
      )
      .map(e => ({
        id:
          typeof e.id === 'string' && e.id
            ? e.id
            : `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        date: e.date,
        title: e.title.trim().slice(0, 120),
        kind: ['exam', 'deadline', 'trip', 'event'].includes(e.kind) ? e.kind : 'event',
        time: validEventTime(e.time) ? e.time : null,
        note: typeof e.note === 'string' ? e.note.slice(0, 500) : '',
        pinned: e.pinned === true,
        ...(Number.isInteger(e.hideDays) && e.hideDays >= 0 && e.hideDays <= 3650 ? { hideDays: e.hideDays } : {}),
      }))
      .filter(e => !seenEvents.has(e.id) && seenEvents.add(e.id))
      .sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
    s.preferences.timelineZoom = Math.max(20, Math.min(150, Number(s.preferences.timelineZoom) || 62));
    s.preferences.textScale = Math.max(80, Math.min(140, Number(s.preferences.textScale) || 100));
    /* Optional colour per activity group ("category"); unset groups borrow their first activity's colour. */ s.preferences.groupColors =
      Object.fromEntries(
        Object.entries(obj(s.preferences.groupColors)).filter(([g, c]) => g && HEX_COLOR.test(String(c))),
      );
    s.preferences.activityRailMode = s.preferences.activityRailMode === 'separate' ? 'separate' : 'panel';
    s.preferences.activityRailWidth = Math.max(180, Math.min(520, Number(s.preferences.activityRailWidth) || 240));
    s.preferences.layoutProfile = ['compact', 'balanced', 'glance'].includes(s.preferences.layoutProfile)
      ? s.preferences.layoutProfile
      : 'balanced';
    s.preferences.overviewPeriod = [
      'This Week',
      'Last 7 Days',
      'Last 30 Days',
      'This Month',
      'All Time',
      'Custom Range',
    ].includes(s.preferences.overviewPeriod)
      ? s.preferences.overviewPeriod
      : 'Last 7 Days';
    if (incomingSchema < 5) s.preferences.timelineZoom = Math.min(s.preferences.timelineZoom, 54);
    /* Only real YYYY-MM-DD dates: these values are shown in date inputs (audit C-S05). */ const isDay = v =>
      typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
    s.preferences.customRangeStart = isDay(s.preferences.customRangeStart)
      ? s.preferences.customRangeStart
      : `${s.year}-01-01`;
    s.preferences.customRangeEnd = isDay(s.preferences.customRangeEnd) ? s.preferences.customRangeEnd : latestDate(s);
    s.preferences.recentActivities = [
      ...new Set(
        arr(s.preferences.recentActivities)
          .map(normalizeCode)
          .filter(code => validCodes.has(code)),
      ),
    ].slice(0, 8);
    const seenPairs = new Set();
    s.preferences.recentCombinations = arr(s.preferences.recentCombinations)
      .map(pair => ({ primary: normalizeCode(pair?.primary), secondary: normalizeCode(pair?.secondary) }))
      .filter(pair => {
        const key = [pair.primary, pair.secondary].sort().join('\u0000');
        if (
          !validCodes.has(pair.primary) ||
          !validCodes.has(pair.secondary) ||
          pair.primary === pair.secondary ||
          seenPairs.has(key)
        )
          return false;
        seenPairs.add(key);
        return true;
      })
      .slice(0, 5);
    const last =
      s.preferences.lastAssignment && typeof s.preferences.lastAssignment === 'object'
        ? s.preferences.lastAssignment
        : null;
    s.preferences.lastAssignment =
      last &&
      validCodes.has(normalizeCode(last.primary)) &&
      (!last.secondary || validCodes.has(normalizeCode(last.secondary))) &&
      normalizeCode(last.primary) !== normalizeCode(last.secondary)
        ? { primary: normalizeCode(last.primary), secondary: normalizeCode(last.secondary) }
        : null;
    return s;
  }
  const hasEntry = d => d.slots.some(v => v !== null && v !== 'X') || d.mood !== null || d.energy !== null;
  const latestDate = s =>
    s.days
      .filter(hasEntry)
      .map(d => d.date)
      .sort()
      .at(-1) || `${s.year}-01-01`;
  /* All Time starts at the first day with a logged cell, mood or energy value: the app creates empty days around today, and counting them diluted coverage, averages and goals (audit F-03). */
  const earliestDate = s =>
    s.days
      .filter(hasEntry)
      .map(d => d.date)
      .sort()[0] ||
    s.days.map(d => d.date).sort()[0] ||
    `${s.year}-01-01`;
  function referenceDate(s, today = localDateKey()) {
    const dates = s.days.map(d => d.date).sort();
    return dates.includes(today) ? today : latestDate(s);
  }
  function periodDays(s, period, asOf) {
    const endDate = period === 'All Time' ? latestDate({ ...s, days: realizedDays(s.days) }) : asOf || referenceDate(s),
      end = new Date(`${endDate}T12:00:00`);
    let start = new Date(end);
    if (period === 'This Week') {
      const day = s.preferences?.weekStartsOn === 'sunday' ? end.getDay() : (end.getDay() + 6) % 7;
      start.setDate(end.getDate() - day);
    } else if (period === 'Last 30 Days') start.setDate(end.getDate() - 29);
    else if (period === 'This Month') start = new Date(end.getFullYear(), end.getMonth(), 1, 12);
    else if (period === 'All Time') start = new Date(`${earliestDate({ ...s, days: realizedDays(s.days) })}T12:00:00`);
    else start.setDate(end.getDate() - 6);
    return s.days.filter(d => {
      const x = new Date(`${d.date}T12:00:00`);
      return x >= start && x <= end;
    });
  }
  function rangeDays(s, start, end) {
    if (!start || !end || start > end) return [];
    return s.days.filter(d => d.date >= start && d.date <= end);
  }
  function isFuturePlanned(day, index, now = new Date()) {
    if (!day?.planned?.[index]) return false;
    const h = Math.floor(index / 2),
      m = index % 2 ? 30 : 0,
      at = new Date(`${day.date}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`);
    return at > now;
  }
  function realizedDays(days, now = new Date()) {
    return daysOf(days).map(d => ({
      ...d,
      slots: d.slots.map((v, i) => (isFuturePlanned(d, i, now) ? null : v)),
      secondarySlots: Array.from({ length: SLOT_COUNT }, (_, i) =>
        isFuturePlanned(d, i, now) ? null : (d.secondarySlots?.[i] ?? null),
      ),
    }));
  }
  function realizedHours(days, now = new Date()) {
    let blocks = 0;
    for (const day of daysOf(days))
      for (let i = 0; i < SLOT_COUNT; i++) {
        const code = day.slots?.[i];
        if (code !== null && code !== undefined && code !== '' && code !== 'X' && !isFuturePlanned(day, i, now))
          blocks++;
      }
    return blocks / 2;
  }
  function counts(days) {
    const out = Object.create(null);
    for (const d of days) for (const v of d.slots) if (v !== null && v !== 'X') out[v] = (out[v] || 0) + 1;
    return out;
  }
  const hours = days => days.reduce((n, d) => n + d.slots.filter(v => v !== null && v !== 'X').length / 2, 0);
  function completion(day) {
    const n = day.slots.filter(v => v !== null && v !== 'X').length;
    return {
      slots: n,
      ratio: n / SLOT_COUNT,
      status: n === 0 ? 'Empty' : n === SLOT_COUNT ? 'Complete' : `${Math.round((n / SLOT_COUNT) * 100)}%`,
    };
  }
  function updateRecent(s, code) {
    s.preferences.lastActivity = code;
    s.preferences.recentActivities = [code, ...s.preferences.recentActivities.filter(c => c !== code)].slice(0, 8);
    s.preferences.lastAssignment = { primary: code, secondary: null };
  }
  function updateRecentCombination(s, primary, secondary) {
    if (!primary || !secondary || primary === secondary) return;
    const key = [primary, secondary].sort().join('\u0000');
    s.preferences.recentCombinations = [
      { primary, secondary },
      ...(s.preferences.recentCombinations || []).filter(
        pair => [pair.primary, pair.secondary].sort().join('\u0000') !== key,
      ),
    ].slice(0, 5);
    s.preferences.lastActivity = primary;
    s.preferences.lastAssignment = { primary, secondary };
  }
  function ensureSecondarySlots(day) {
    if (!Array.isArray(day.secondarySlots)) day.secondarySlots = [];
    if (day.secondarySlots.length < SLOT_COUNT) day.secondarySlots.length = SLOT_COUNT;
    for (let i = 0; i < SLOT_COUNT; i++) if (day.secondarySlots[i] === undefined) day.secondarySlots[i] = null;
    return day.secondarySlots;
  }
  function validSecondary(primary, secondary, validCodes) {
    return Boolean(
      primary &&
      primary !== 'X' &&
      secondary &&
      secondary !== 'X' &&
      secondary !== primary &&
      (!validCodes || validCodes.has(secondary)),
    );
  }

  function normalizePoint(point) {
    return { row: Math.max(0, Number(point?.row) || 0), slot: Math.max(0, Number(point?.slot) || 0) };
  }
  function selectionBounds(a, b) {
    const anchor = normalizePoint(a?.anchor || a),
      current = normalizePoint(b?.current || b || anchor);
    return {
      anchor,
      current,
      top: Math.min(anchor.row, current.row),
      bottom: Math.max(anchor.row, current.row),
      left: Math.min(anchor.slot, current.slot),
      right: Math.max(anchor.slot, current.slot),
      rows: Math.abs(anchor.row - current.row) + 1,
      cols: Math.abs(anchor.slot - current.slot) + 1,
    };
  }
  const getSelectionBounds = selectionBounds;
  function rectangleKeys(days, a, b) {
    const out = [],
      bounds = selectionBounds(a, b),
      list = daysOf(days);
    for (let r = bounds.top; r <= bounds.bottom; r++)
      for (let c = bounds.left; c <= bounds.right; c++) if (list[r]) out.push(`${list[r].date}|${c}`);
    return out;
  }
  function selectionBoundsFromKeys(keys, days) {
    const list = daysOf(days),
      rowOf = new Map(list.map((d, i) => [d.date, i])),
      points = [...keys]
        .map(key => {
          const [date, rawSlot] = String(key).split('|'),
            row = rowOf.has(date) ? rowOf.get(date) : -1;
          return row < 0 ? null : { row, slot: Number(rawSlot) };
        })
        .filter(Boolean);
    if (!points.length) return null;
    return selectionBounds(points[0], points.at(-1));
  }

  function createEditHistory(limit = 100) {
    return { limit: Math.max(1, Number(limit) || 100), undo: [], redo: [] };
  }
  function recordEdit(history, edit) {
    if (!history || !edit) return edit;
    history.undo.push(edit);
    if (history.undo.length > history.limit) history.undo.splice(0, history.undo.length - history.limit);
    history.redo.length = 0;
    return edit;
  }
  function undoEdit(history) {
    if (!history?.undo?.length) return null;
    const edit = history.undo.pop();
    history.redo.push(edit);
    return edit;
  }
  function redoEdit(history) {
    if (!history?.redo?.length) return null;
    const edit = history.redo.pop();
    history.undo.push(edit);
    return edit;
  }

  function moveCursor(cursor, direction, bounds = {}) {
    const rows = Math.max(1, Number(bounds.rows ?? bounds.rowCount ?? 1)),
      slots = Math.max(1, Number(bounds.slots ?? bounds.slotCount ?? SLOT_COUNT)),
      point = normalizePoint(cursor);
    if (direction === 'ArrowLeft') point.slot--;
    if (direction === 'ArrowRight') point.slot++;
    if (direction === 'ArrowUp') point.row--;
    if (direction === 'ArrowDown') point.row++;
    return { row: Math.max(0, Math.min(rows - 1, point.row)), slot: Math.max(0, Math.min(slots - 1, point.slot)) };
  }

  function dayAt(list, row) {
    return list[row] || null;
  }
  function copyRectangle(input, bounds) {
    const list = daysOf(input),
      b = selectionBounds(bounds?.anchor || bounds, bounds?.current || bounds),
      rows = [];
    for (let r = b.top; r <= b.bottom; r++) {
      const day = dayAt(list, r),
        row = [];
      for (let c = b.left; c <= b.right; c++)
        row.push({
          slot: day?.slots?.[c] ?? null,
          secondarySlot: day?.secondarySlots?.[c] ?? null,
          note: day?.notes?.[c] ?? null,
          planned: Boolean(day?.planned?.[c]),
          with: withAt(day, c),
        });
      rows.push(row);
    }
    return {
      width: b.cols,
      height: b.rows,
      rows,
      cells: rows.flat(),
      bounds: { top: b.top, left: b.left, bottom: b.bottom, right: b.right },
    };
  }
  function targetPoint(target) {
    return normalizePoint(target?.anchor || target);
  }
  function pasteRectangle(input, target, clipboard) {
    const list = daysOf(input),
      clip = clipboard?.rows || [],
      point = targetPoint(target),
      changes = [];
    for (let r = 0; r < clip.length; r++)
      for (let c = 0; c < (clip[r] || []).length; c++) {
        const day = dayAt(list, point.row + r),
          index = point.slot + c;
        if (!day || index < 0 || index >= SLOT_COUNT) continue;
        const source = clip[r][c] || { slot: null, secondarySlot: null, note: null, planned: false };
        ensureNotes(day);
        ensureSecondarySlots(day);
        if (!Array.isArray(day.planned)) day.planned = Array(SLOT_COUNT).fill(false);
        changes.push({
          key: `${day.date}|${index}`,
          row: point.row + r,
          slot: index,
          before: {
            slot: day.slots[index],
            secondarySlot: day.secondarySlots[index],
            note: day.notes[index],
            planned: Boolean(day.planned[index]),
            with: withAt(day, index),
          },
          after: {
            slot: source.slot ?? null,
            secondarySlot: source.secondarySlot ?? null,
            note: source.note ?? null,
            planned: Boolean(source.planned),
            with: cleanWith(source.slot, source.with),
          },
        });
        day.slots[index] = source.slot ?? null;
        day.secondarySlots[index] = validSecondary(day.slots[index], source.secondarySlot)
          ? source.secondarySlot
          : null;
        day.notes[index] = source.note ?? null;
        day.planned[index] = Boolean(source.planned);
        setWith(day, index, source.with ?? null);
      }
    return changes;
  }
  function fillRectangle(input, source, target) {
    const list = daysOf(input),
      clip = copyRectangle(input, source),
      b = selectionBounds(target?.anchor || target, target?.current || target),
      changes = [];
    for (let r = b.top; r <= b.bottom; r++)
      for (let c = b.left; c <= b.right; c++) {
        const sourceCell = clip.rows[(r - b.top) % clip.height][(c - b.left) % clip.width],
          day = dayAt(list, r);
        if (!day || c < 0 || c >= SLOT_COUNT) continue;
        ensureNotes(day);
        ensureSecondarySlots(day);
        if (!Array.isArray(day.planned)) day.planned = Array(SLOT_COUNT).fill(false);
        changes.push({
          key: `${day.date}|${c}`,
          row: r,
          slot: c,
          before: {
            slot: day.slots[c],
            secondarySlot: day.secondarySlots[c],
            note: day.notes[c],
            planned: Boolean(day.planned[c]),
            with: withAt(day, c),
          },
          after: {
            slot: sourceCell.slot ?? null,
            secondarySlot: sourceCell.secondarySlot ?? null,
            note: sourceCell.note ?? null,
            planned: Boolean(sourceCell.planned),
            with: cleanWith(sourceCell.slot, sourceCell.with),
          },
        });
        day.slots[c] = sourceCell.slot ?? null;
        day.secondarySlots[c] = validSecondary(day.slots[c], sourceCell.secondarySlot)
          ? sourceCell.secondarySlot
          : null;
        day.notes[c] = sourceCell.note ?? null;
        day.planned[c] = Boolean(sourceCell.planned);
        setWith(day, c, sourceCell.with ?? null);
      }
    return changes;
  }

  function sessionKeys(input, date, index) {
    const list = daysOf(input),
      day = list.find(d => d.date === date),
      at = Math.max(0, Math.min(SLOT_COUNT - 1, Number(index) || 0));
    if (!day) return [];
    const value = day.slots[at],
      secondary = day.secondarySlots?.[at] ?? null,
      company = withAt(day, at),
      same = i =>
        day.slots[i] === value && (day.secondarySlots?.[i] ?? null) === secondary && withAt(day, i) === company;
    if (value === null || value === undefined) return [`${date}|${at}`];
    let left = at,
      right = at;
    while (left > 0 && same(left - 1)) left--;
    while (right < SLOT_COUNT - 1 && same(right + 1)) right++;
    return Array.from({ length: right - left + 1 }, (_, i) => `${date}|${left + i}`);
  }
  const sessionKeySet = sessionKeys;
  /**
   * Dates a day tag leaves out (1.2). `scope` 'all': of averages, goals and streaks (tags set
   * to leave days out). 'goals': of goals and streaks, which also take the day off for tags
   * set that way (a rest day, 1.2.1). Iterating gives the dates with rows; `has` also answers
   * for dates with no row yet, which a tag repeating on their weekday covers.
   */
  function excludedDates(state, scope = 'all') {
    const out = new Set();
    if (state?.preferences?.beta?.features?.dayTags === false) return out;
    const leaving = (state?.dayTags || []).filter(t => t.exclude || (scope === 'goals' && t.skipGoals));
    if (!leaving.length) return out;
    const sub = { dayTags: leaving },
      rows = new Set();
    for (const day of state.days || []) {
      rows.add(day.date);
      if (dayTagIds(sub, day).length) out.add(day.date);
    }
    if (!leaving.some(t => t.weekdays?.length)) return out;
    const has = out.has.bind(out);
    out.has = date => has(date) || (!rows.has(date) && dayTagIds(sub, null, date).length > 0);
    return out;
  }
  /** `days` without the ones a day tag leaves out (of goals too, with scope 'goals'). */
  function withoutExcluded(state, days, scope = 'all') {
    const skip = excludedDates(state, scope);
    return days.filter(day => !skip.has(day.date));
  }
  // A day left out by a tag (excluded) neither breaks a streak nor counts toward it.
  function longestCompleteStreak(days, excluded = new Set()) {
    let best = 0,
      run = 0,
      prev = null;
    const next = key => {
      const d = new Date(`${key}T12:00:00`);
      d.setDate(d.getDate() + 1);
      return localDateKey(d);
    };
    // The next date that counts: tagged days are stepped over.
    const following = key => {
      let k = next(key);
      while (excluded.has(k)) k = next(k);
      return k;
    };
    for (const day of [...days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
      if (excluded.has(day.date)) continue;
      if (completion(day).ratio === 1) {
        run = prev && following(prev) === day.date ? run + 1 : 1;
        prev = day.date;
        best = Math.max(best, run);
      } else {
        run = 0;
        prev = null;
      }
    }
    return best;
  }
  // Chronus 1.0.2+ only loads days from this date on (the desktop app keeps earlier days on disk).
  const api = {
    SLOT_COUNT,
    localDateKey,
    TRACKER_COLORS,
    defaultPreferences,
    normalize,
    normalizeCode,
    finiteNumber,
    clampSignal,
    latestDate,
    earliestDate,
    referenceDate,
    periodDays,
    rangeDays,
    isFuturePlanned,
    realizedDays,
    realizedHours,
    counts,
    hours,
    completion,
    updateRecent,
    updateRecentCombination,
    ensureSecondarySlots,
    validSecondary,
    cleanWith,
    withAt,
    setWith,
    rectangleKeys,
    selectionBounds,
    getSelectionBounds,
    selectionBoundsFromKeys,
    createEditHistory,
    recordEdit,
    undoEdit,
    redoEdit,
    moveCursor,
    copyRectangle,
    pasteRectangle,
    fillRectangle,
    sessionKeys,
    sessionKeySet,
    longestCompleteStreak,
    fillDayGaps,
    DEFAULT_DAY_TAGS,
    dayTagIds,
    GOAL_PERIOD_DAYS,
    goalSpec,
    activityGoal,
    goalRate,
    uses24h,
    setTimeFormat,
    clockText,
    hourCycle,
    timeText,
    excludedDates,
    withoutExcluded,
  };
  root.TimeTrackerCore = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window === 'undefined' ? globalThis : window);
