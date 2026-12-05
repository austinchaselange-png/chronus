'use strict';

// Pure report calculations. The view layer supplies Core and formats the
// returned values; this module never reads app state or touches the DOM.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TimeTrackerAnalysis = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  // Report key for a half-hour: its activity, or its activity plus the activity it was shared
  // with ("8b", or "8b\u00013" for Meals with Family; see companions.js). A second activity
  // never makes a key of its own.
  const SEP = '\u0001';
  function activityKey(day, index) {
    const code = day.slots?.[index];
    if (!code || code === 'X') return null;
    const company = day.withSlots?.[index];
    return company && company !== code && company !== 'X' ? `${code}${SEP}${company}` : String(code);
  }
  function splitKey(key) {
    const at = String(key).indexOf(SEP);
    return at < 0 ? { code: String(key), with: null } : { code: key.slice(0, at), with: key.slice(at + 1) };
  }
  // Half-hours per report key: { key: slots }.
  function activityCounts(days) {
    const out = Object.create(null);
    for (const day of days)
      for (let index = 0; index < (day.slots?.length || 0); index++) {
        const key = activityKey(day, index);
        if (key) out[key] = (out[key] || 0) + 1;
      }
    return out;
  }
  // A lighter tone of an activity's colour for its "with" variant (same rule as companions.js).
  function withTone(color, company) {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(color || ''));
    if (!company || !match) return color;
    let hash = 0;
    for (const ch of String(company).toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const amount = 0.28 + (hash % 4) * 0.08,
      n = parseInt(match[1], 16),
      mix = shift => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
    return `#${[16, 8, 0].map(s => mix(s).toString(16).padStart(2, '0')).join('')}`;
  }
  // "Friends / Socialization" → "Friends", "Friends (Gaming)" → "Friends" (as companions.js).
  const shortName = name =>
    String(name || '')
      .split(/\s+\/\s+|\s*\(/)[0]
      .trim() || String(name || '');
  // The activity a report key stands for: the category itself, or a "with" variant of it
  // ("Meals with Family"; withName is the short name of the activity it was shared with).
  function keyCategory(key, categories, fallbackColor) {
    const { code, with: company } = splitKey(key),
      category = categories.find(c => String(c.code) === code),
      partner = company ? categories.find(c => String(c.code) === company) : null,
      withName = company ? shortName(partner?.name || company) : null;
    const name = category?.name || code,
      color = category?.color || fallbackColor;
    return company
      ? {
          ...category,
          code,
          key,
          with: company,
          withName,
          name: `${name} with ${withName}`,
          color: withTone(color, company),
          baseColor: color,
        }
      : { ...category, code, key, with: null, name, color };
  }

  function periodDays(core, state, period) {
    return period === 'Custom Range'
      ? core.rangeDays(state, state.preferences.customRangeStart, state.preferences.customRangeEnd)
      : core.periodDays(state, period);
  }

  // A goal's hours per day: per week, month or year (1.2), weekly in older trackers.
  const GOAL_PERIOD_DAYS = { day: 1, week: 7, month: 365.25 / 12, year: 365.25 };
  const goalHours = goal => Number(goal?.every ? goal.target : (goal?.hours ?? goal?.weeklyHours)) || 0;
  const goalRate = goal => goalHours(goal) / (GOAL_PERIOD_DAYS[goal?.every || goal?.period] || 7);

  // Targets for `dayCount` days: each goal's rate per day times the days counted (days a
  // tag leaves out aren't counted, so a sick day doesn't count against a goal).
  function groupGoalProgress(categories, goals, counts, dayCount) {
    return (goals?.groupTargets || [])
      .filter(goal => goalHours(goal) > 0)
      .map(goal => {
        const codes = categories
          .filter(category => category.group === goal.group && category.code !== 'X')
          .map(category => category.code);
        const actualHours = codes.reduce((total, code) => total + (counts[code] || 0) / 2, 0);
        return {
          group: goal.group,
          actualHours,
          targetHours: goalRate(goal) * dayCount,
          period: goal.period || 'week',
        };
      });
  }

  function participation(core, inputDays, categories, now = new Date(), alreadyRealized = false) {
    const days = alreadyRealized
      ? inputDays
      : core.realizedDays(inputDays, now).filter(day => day.date <= core.localDateKey(now));
    const dict = () => Object.create(null);
    const primary = dict(),
      secondary = dict(),
      total = dict(),
      groups = dict(),
      pairs = dict(),
      byTime = dict();
    let concurrentSlots = 0;
    const byCode = new Map(categories.map(category => [String(category.code), category]));
    for (const day of days)
      for (let index = 0; index < core.SLOT_COUNT; index++) {
        const first = day.slots?.[index];
        const second = day.secondarySlots?.[index];
        if (first && first !== 'X') primary[first] = (primary[first] || 0) + 1;
        if (second && second !== 'X' && second !== first) {
          secondary[second] = (secondary[second] || 0) + 1;
          concurrentSlots++;
          const pairKey = [String(first), String(second)].sort().join('\u0000');
          pairs[pairKey] = (pairs[pairKey] || 0) + 1;
        }
        const activities = new Set([first, second].filter(code => code && code !== 'X'));
        for (const code of activities) {
          total[code] = (total[code] || 0) + 1;
          (byTime[code] ||= Array(core.SLOT_COUNT).fill(0))[index]++;
        }
        const intervalGroups = new Set([...activities].map(code => byCode.get(String(code))?.group).filter(Boolean));
        for (const group of intervalGroups) groups[group] = (groups[group] || 0) + 1;
      }
    const combinations = Object.entries(pairs)
      .map(([key, slots]) => {
        const [first, second] = key.split('\u0000');
        return { first, second, slots, hours: slots / 2 };
      })
      .sort((a, b) => b.slots - a.slots || a.first.localeCompare(b.first));
    return {
      days,
      primary,
      secondary,
      total,
      groups,
      byTime,
      combinations,
      concurrentSlots,
      concurrentHours: concurrentSlots / 2,
    };
  }

  // `excluded`: dates a day tag leaves out of averages, goals and streaks (Core.excludedDates).
  // `goalExcluded`: those and the days goals and streaks take off (a rest day, 1.2.1).
  function dashboard(
    core,
    inputDays,
    categories,
    goals,
    accent,
    now = new Date(),
    excluded = new Set(),
    goalExcluded = excluded,
  ) {
    const today = core.localDateKey(now);
    const days = core.realizedDays(inputDays, now).filter(day => day.date <= today && !excluded.has(day.date));
    const left = inputDays.filter(day => day.date <= today && excluded.has(day.date));
    const goalDays = goalExcluded === excluded ? days : days.filter(day => !goalExcluded.has(day.date));
    const goalCounts = goalDays === days ? null : core.counts(goalDays);
    const counts = core.counts(days);
    const hours = core.hours(days);
    const loggedDays = days.filter(day => core.completion(day).slots > 0);
    const completeDays = days.filter(day => core.completion(day).ratio === 1).length;
    const moods = days.filter(day => typeof day.mood === 'number');
    const energies = days.filter(day => typeof day.energy === 'number');
    const averageMood = moods.length ? moods.reduce((total, day) => total + day.mood, 0) / moods.length : null;
    const averageEnergy = energies.length
      ? energies.reduce((total, day) => total + day.energy, 0) / energies.length
      : null;
    const hoursForCodes = codes => codes.reduce((total, code) => total + (counts[code] || 0) / 2, 0);
    const productiveHours = hoursForCodes(
      categories.filter(category => category.group === 'Productive').map(category => category.code),
    );
    const sleepHours = hoursForCodes(
      categories.filter(category => category.group === 'Sleep').map(category => category.code),
    );
    // Activities as reports show them: time with someone is its own activity ("Meals with
    // Family"); a second activity is not, its time stays with the main one.
    const activities = Object.entries(activityCounts(days))
      .map(([key, blocks]) => {
        const category = keyCategory(key, categories, accent);
        return {
          key,
          code: category.code,
          with: category.with,
          label: category.name,
          value: blocks / 2,
          color: category.color,
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
    const groups = [...new Set(categories.map(category => category.group))]
      .map(group => {
        const members = categories.filter(category => category.group === group);
        // Same rule as groupColor() in the page: the first shown activity, else the first one.
        const first = members.find(category => category.active !== false && category.code !== 'X') || members[0];
        return {
          label: group,
          value: hoursForCodes(members.map(category => category.code)),
          color: first?.color || accent,
        };
      })
      .filter(group => group.value > 0)
      .sort((a, b) => b.value - a.value);
    // What the Overview's second ring and its day highlights measure. A group named
    // "Productive" (older trackers) wins; otherwise the biggest waking group, because the
    // starter activities have no "Productive" group and a ring stuck at 0 % says nothing.
    const productiveCodes = categories.filter(category => category.group === 'Productive').map(c => c.code);
    const biggestAwake = groups.find(group => group.label !== 'Sleep' && group.label !== 'Excluded');
    const focus = productiveCodes.length
      ? { label: 'Productive', productive: true, codes: productiveCodes, hours: productiveHours }
      : biggestAwake
        ? {
            label: biggestAwake.label,
            productive: false,
            codes: categories.filter(category => category.group === biggestAwake.label).map(c => c.code),
            hours: biggestAwake.value,
          }
        : null;

    const participationSummary = participation(core, days, categories, now, true);
    return {
      days,
      counts,
      hours,
      loggedDays,
      completeDays,
      coverage: days.length ? (hours / (days.length * 24)) * 100 : 0,
      productiveHours,
      focus,
      sleepHours,
      sleepHoursPerLoggedDay: sleepHours / (loggedDays.length || 1),
      longestCompleteStreak: core.longestCompleteStreak(goalDays, goalExcluded),
      excludedDays: left.map(day => ({ date: day.date, tags: day.tags || [] })),
      averageMood,
      averageEnergy,
      moodEntries: moods.length,
      energyEntries: energies.length,
      activities,
      groups,
      dailyPoints: loggedDays.slice(-31).map(day => ({ date: day.date, value: core.hours([day]) })),
      moodPoints: moods.slice(-18).map(day => ({ date: day.date, value: day.mood })),
      goalProgress: groupGoalProgress(categories, goals, goalCounts || counts, goalDays.length),
      // What goals count: the days above less those goals take off, and their activity.
      goalDays,
      goalCounts: goalCounts || counts,
      participation: participationSummary,
      concurrentHours: participationSummary.concurrentHours,
    };
  }

  function insights(core, inputDays, categories, now = new Date()) {
    const days = core
      .realizedDays(inputDays, now)
      .filter(day => day.date <= core.localDateKey(now) && core.completion(day).slots > 0);
    const participationSummary = participation(core, days, categories, now, true);
    // One row per activity as it was mainly done, with time spent with someone as rows of
    // their own. Second-activity time is not a row: it stays with the main activity.
    const byKey = Object.create(null);
    for (const day of days)
      for (let index = 0; index < core.SLOT_COUNT; index++) {
        const key = activityKey(day, index);
        if (key) (byKey[key] ||= Array(core.SLOT_COUNT).fill(0))[index]++;
      }
    const order = new Map(categories.map((category, i) => [String(category.code), i]));
    const rows = Object.entries(byKey)
      .filter(([key]) => order.has(splitKey(key).code)) // inactive activities stay in history
      .map(([key, values]) => {
        const category = keyCategory(key, categories);
        return {
          key,
          category,
          values,
          total: values.reduce((total, value) => total + value, 0),
          primaryTotal: values.reduce((total, value) => total + value, 0),
          secondaryTotal: category.with ? 0 : participationSummary.secondary[category.code] || 0,
        };
      })
      .filter(row => row.total > 0)
      .sort((a, b) => b.total - a.total);
    return {
      days,
      rows,
      hours: core.hours(days),
      participation: participationSummary,
      combinations: participationSummary.combinations,
      concurrentHours: participationSummary.concurrentHours,
    };
  }

  function insightCells(row, mode) {
    const total = row.total || 1;
    const amountFor = value => (mode === 'PERCENT' ? value / total : value / 2);
    const rowMax = Math.max(0.0001, ...row.values.map(amountFor));
    return row.values.map(value => {
      const amount = amountFor(value);
      const percent = amount * 100;
      return {
        label: mode === 'PERCENT' ? `${percent.toFixed(percent < 1 ? 1 : 0)}%` : amount.toFixed(1),
        strength: Math.round((amount / rowMax) * 100),
      };
    });
  }

  return {
    periodDays,
    groupGoalProgress,
    goalRate,
    participation,
    dashboard,
    insights,
    insightCells,
    activityKey,
    splitKey,
    activityCounts,
    keyCategory,
    withTone,
  };
});
