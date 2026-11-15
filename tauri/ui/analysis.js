'use strict';

// Pure report calculations. The view layer supplies Core and formats the
// returned values; this module never reads app state or touches the DOM.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TimeTrackerAnalysis = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  function periodDays(core, state, period) {
    return period === 'Custom Range'
      ? core.rangeDays(state, state.preferences.customRangeStart, state.preferences.customRangeEnd)
      : core.periodDays(state, period);
  }

  function groupGoalProgress(categories, goals, counts, dayCount) {
    const scale = dayCount / 7;
    return (goals?.groupTargets || [])
      .filter(goal => goal.weeklyHours > 0)
      .map(goal => {
        const codes = categories
          .filter(category => category.group === goal.group && category.code !== 'X')
          .map(category => category.code);
        const actualHours = codes.reduce((total, code) => total + (counts[code] || 0) / 2, 0);
        return { group: goal.group, actualHours, targetHours: goal.weeklyHours * scale };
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

  function dashboard(core, inputDays, categories, goals, accent, now = new Date()) {
    const days = core.realizedDays(inputDays, now).filter(day => day.date <= core.localDateKey(now));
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
    const activities = Object.entries(counts)
      .map(([code, blocks]) => ({
        label: categories.find(category => String(category.code) === code)?.name || code,
        value: blocks / 2,
        color: categories.find(category => String(category.code) === code)?.color || accent,
      }))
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
      longestCompleteStreak: core.longestCompleteStreak(days),
      averageMood,
      averageEnergy,
      moodEntries: moods.length,
      energyEntries: energies.length,
      activities,
      groups,
      dailyPoints: loggedDays.slice(-31).map(day => ({ date: day.date, value: core.hours([day]) })),
      moodPoints: moods.slice(-18).map(day => ({ date: day.date, value: day.mood })),
      goalProgress: groupGoalProgress(categories, goals, counts, days.length),
      participation: participationSummary,
      concurrentHours: participationSummary.concurrentHours,
    };
  }

  function insights(core, inputDays, categories, now = new Date()) {
    const days = core
      .realizedDays(inputDays, now)
      .filter(day => day.date <= core.localDateKey(now) && core.completion(day).slots > 0);
    const participationSummary = participation(core, days, categories, now, true);
    const rows = categories
      .filter(category => category.code !== 'X') // inactive activities stay in history; rows with no time drop below
      .map(category => {
        const values = participationSummary.byTime[category.code] || Array(core.SLOT_COUNT).fill(0);
        return {
          category,
          values,
          total: values.reduce((total, value) => total + value, 0),
          primaryTotal: participationSummary.primary[category.code] || 0,
          secondaryTotal: participationSummary.secondary[category.code] || 0,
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

  return { periodDays, groupGoalProgress, participation, dashboard, insights, insightCells };
});
