// Copied from MacroTrack (nutrition-core.js) for the Chronus MacroTrack panel. Keep in sync.
'use strict';

// Pure calculations shared by Electron's main process and the renderer.
const MacroNutrition = (() => {
  const macroCalories = n => (Number(n.p) || 0) * 4 + (Number(n.c) || 0) * 4 + (Number(n.f) || 0) * 9;

  function resolveEnergy(reported, nutrients) {
    const fromMacros = macroCalories(nutrients);
    const usable = Number.isFinite(reported) && reported >= 0 && (reported > 0 || fromMacros === 0);
    if (!usable) return { kcal: Math.round(fromMacros * 100) / 100, estimated: fromMacros > 0, inconsistent: false };
    return {
      kcal: reported,
      estimated: false,
      inconsistent: fromMacros > 0 && Math.abs(reported - fromMacros) > Math.max(25, reported * 0.2),
    };
  }

  function massInGrams(quantity, unit) {
    const n = Number(quantity);
    if (!Number.isFinite(n) || n <= 0) return null;
    const u = String(unit || '')
      .trim()
      .toLowerCase();
    if (['g', 'grm', 'gram', 'grams'].includes(u)) return n;
    if (['oz', 'ounce', 'ounces'].includes(u)) return n * 28.349523125;
    return null;
  }

  function validGtin(value) {
    const code = String(value || '');
    if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
    let sum = 0;
    for (let i = code.length - 2, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3)
      sum += Number(code[i]) * weight;
    return (10 - (sum % 10)) % 10 === Number(code.at(-1));
  }

  // A UPC-A can be represented as EAN-13 with one leading zero, or GTIN-14
  // with two. GTIN-8 is kept distinct from those product identifiers.
  function sameGtin(a, b) {
    a = String(a || '');
    b = String(b || '');
    if (!validGtin(a) || !validGtin(b)) return false;
    if (a === b) return true;
    const forms = code =>
      code.length === 12 ? [code, `0${code}`, `00${code}`] : code.length === 13 ? [code, `0${code}`] : [code];
    return forms(a).some(x => forms(b).includes(x));
  }

  // GTIN-12/13/14 written as 14 digits, so one product has one key regardless of how it was scanned.
  function gtinKey(value) {
    const code = String(value || '').replace(/\D/g, '');
    if (!validGtin(code) || code.length === 8) return code || '';
    return code.padStart(14, '0');
  }

  const MACROS = ['p', 'c', 'f'];
  // Foods that can't realistically have zero protein per 100 g.
  const PROTEIN_FOODS =
    /\b(pasta|spaghetti|penne|macaroni|noodles?|bread|bagel|tortilla|flour|oats?|oatmeal|rice|quinoa|chicken|beef|turkey|pork|bacon|ham|sausage|salmon|tuna|fish|shrimp|eggs?|cheese|yogh?urt|milk|tofu|beans?|lentils?|chickpeas?|peanut|almonds?|nuts?|jerky|protein)\b/i;
  const CARB_FOODS =
    /\b(fib(er|re)|psyllium|inulin|pasta|spaghetti|bread|rice|oats?|cereal|sugar|jam|jelly|syrup|honey|juice|cracker|chips?|cookie)\b/i;

  /**
   * Problems a person should check against the package label. Returns [] when the data looks sane.
   * `missing` lists macros the source never reported (stored as 0 for arithmetic).
   */
  function qualityIssues(food) {
    if (!food || !food.n) return [];
    const n = food.n,
      out = [];
    const missing = (food.missing || []).filter(k => MACROS.includes(k));
    if (missing.length)
      out.push({
        code: 'missing',
        text: `The source doesn't report ${missing.map(k => ({ p: 'protein', c: 'carbs', f: 'fat' })[k]).join(', ')}.`,
      });
    const kcal = Number(n.kcal) || 0,
      fromMacros = macroCalories(n) + (Number(n.alc) || 0) * 7;
    const name = `${food.name || ''} ${food.aliases || ''}`;
    // Alcohol carries calories that search results often omit, so drinks skip the energy check.
    const alcoholic =
      /\b(alcohol\w*|liqueur|wine|beer|lager|ale|cider|vodka|whisk(e)?y|rum|gin|tequila|brandy|proof|cocktail|sake|caesar cocktail)\b/i.test(
        name,
      );
    if (alcoholic) {
      /* skip */
    } else if (
      kcal >= 40 &&
      fromMacros < kcal * 0.25 &&
      !/\b(coffee|tea|water|diet|zero|spray|seasoning|spice|salt)\b/i.test(name)
    ) {
      out.push({
        code: 'energy',
        text: `${Math.round(kcal)} kcal per 100 g, but the protein, fat and carbs only add up to ${Math.round(fromMacros)}.`,
      });
    } else if (food.energyInconsistent || (fromMacros > 0 && Math.abs(kcal - fromMacros) > Math.max(40, kcal * 0.25))) {
      out.push({
        code: 'energy',
        text: `Calories (${Math.round(kcal)}) don't match the macros (${Math.round(fromMacros)} kcal) per 100 g.`,
      });
    }
    if ((Number(n.p) || 0) + (Number(n.c) || 0) + (Number(n.f) || 0) > 102)
      out.push({ code: 'sum', text: 'Protein, fat and carbs add up to more than 100 g per 100 g.' });
    if (!missing.includes('p') && !(Number(n.p) > 0) && kcal > 150 && PROTEIN_FOODS.test(name))
      out.push({ code: 'protein', text: 'Protein is 0, which is unlikely for this kind of food.' });
    if (!missing.includes('c') && !(Number(n.c) > 0) && kcal > 100 && CARB_FOODS.test(name))
      out.push({ code: 'carbs', text: 'Carbs are 0, which is unlikely for this kind of food.' });
    return out;
  }

  /** Count of reported nutrients, minus a penalty per quality issue. Higher is better. */
  function completeness(food) {
    if (!food || !food.n) return -100;
    const reported = Object.keys(food.n).filter(k => !(food.missing || []).includes(k)).length;
    return reported - qualityIssues(food).length * 6;
  }

  /**
   * Two records for the same barcode (e.g. Open Food Facts and USDA Branded): keep the more
   * trustworthy one and fill its gaps from the other. Never mixes in values for keys the
   * primary reported itself.
   */
  function mergeProducts(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    const [primary, other] = completeness(b) > completeness(a) ? [b, a] : [a, b];
    const out = { ...primary, n: { ...primary.n }, servings: (primary.servings || []).map(s => ({ ...s })) };
    const gaps = new Set([...(primary.missing || []), ...Object.keys(other.n || {}).filter(k => primary.n[k] == null)]);
    const filled = [];
    for (const k of gaps) {
      if (other.n && other.n[k] != null && !(other.missing || []).includes(k)) {
        out.n[k] = other.n[k];
        filled.push(k);
      }
    }
    if (filled.length) out.filledFrom = { source: other.source, id: other.id, keys: filled };
    out.missing = (primary.missing || []).filter(k => !filled.includes(k));
    if (!out.missing.length) delete out.missing;
    // A real serving from the other source beats grams-only.
    if (!out.servings.some(s => s.label !== 'g' && s.label !== 'oz')) {
      const extra = (other.servings || []).filter(s => s.label !== 'g' && s.label !== 'oz');
      if (extra.length) out.servings = [...extra.map(s => ({ ...s })), ...out.servings];
    }
    if (!out.brand && other.brand) out.brand = other.brand;
    return out;
  }

  /** ALL-CAPS product names → Title Case. Leaves mixed-case names alone. */
  function tidyName(name) {
    const s = String(name || '').trim();
    if (!/[A-Z]{3}/.test(s) || s !== s.toUpperCase()) return s;
    return s
      .toLowerCase()
      .replace(/(^|[\s\-/(&])([a-z])/g, (_, p, c) => p + c.toUpperCase())
      .replace(/\b(Of|And|With|In|The|A)\b(?!$)/g, (w, _1, i) => (i ? w.toLowerCase() : w));
  }

  return {
    macroCalories,
    resolveEnergy,
    massInGrams,
    validGtin,
    sameGtin,
    gtinKey,
    qualityIssues,
    completeness,
    mergeProducts,
    tidyName,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = MacroNutrition;
if (typeof window !== 'undefined') window.MacroNutrition = MacroNutrition;
