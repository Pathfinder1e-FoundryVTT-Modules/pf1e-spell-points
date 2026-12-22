/**
 * @typedef {object} CostInput
 * @property {number} level - Spell level without metamagic
 * @property {number} [casts] - Times the spell was already cast today
 * @property {"prepared"|"spontaneous"|"none"} [dissonance]
 * @property {"prepared"|"spontaneous"} [focus] - Eldritch Focus on this spell, by type of caster
 * @property {number} [focusReduction] - What Eldritch Focus saves a spontaneous caster
 * @property {boolean} [opposed] - Spell of an opposition school
 * @property {number} [metamagic] - Spell levels added by metamagic
 * @property {boolean} [reduced] - Cast at reduced caster level
 * @property {number} [adjust] - Any other change to the cost
 * @property {number|null} [custom] - Replaces base cost and dissonance
 */

/**
 * Cost of casting a spell. Dissonance always uses the original spell level, and metamagic adds its levels on top.
 *
 * @param {CostInput} input
 * @returns {{base: number, dissonance: number, metamagic: number, focus: number, reduced: number, adjust: number,
 *   total: number}}
 */
export function spellCost({
  level,
  casts = 0,
  dissonance = "prepared",
  focus = null,
  focusReduction = 2,
  opposed = false,
  metamagic = 0,
  reduced = false,
  adjust = 0,
  custom = null,
}) {
  const result = { base: 0, dissonance: 0, metamagic: Math.max(0, metamagic), focus: 0, reduced: 0, adjust: 0, total: 0 };

  if (custom !== null) {
    result.base = custom;
  }
  else if (level > 0) {
    result.base = (1 + level) * (opposed ? 2 : 1);
    const step = dissonance === "none" ? 0 : (dissonance === "spontaneous" || focus === "prepared") ? 1 : level;
    result.dissonance = step * Math.max(0, casts);
    if (focus === "spontaneous") result.focus = -focusReduction;
  }
  // A cantrip raised by metamagic is paid for as a spell of its new level
  else if (result.metamagic > 0) {
    result.base = 1;
  }

  const gross = result.base + result.dissonance + result.metamagic;
  if (gross <= 0) return result;

  if (reduced) result.reduced = -1;
  result.adjust = adjust;
  result.total = Math.max(0, Math.max(1, gross + result.focus + result.reduced) + adjust);
  return result;
}

/**
 * Does the name contain one of the comma separated terms as whole words?
 *
 * @param {string} name
 * @param {string} terms
 * @returns {boolean}
 */
export function matchesTerms(name, terms) {
  return String(terms ?? "").split(",").map((t) => t.trim()).filter(Boolean).some((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<!\\p{L})${escaped}(?!\\p{L})`, "iu").test(name);
  });
}

/**
 * Distribute a cost over the available points: pearls and special pools, then open pools, then reserve pools.
 *
 * @param {number} cost
 * @param {object} sources
 * @param {{id: string, available: number}[]} [sources.extra] - Special pools and pearls in order of use
 * @param {{id: string, open: number, reserve: number}[]} [sources.main] - Main pools, own pool first
 * @param {string|null} [sources.exclusive] - ID of an extra source that has to pay the whole cost
 * @returns {{cost: number, extra: Record<string, number>, main: Record<string, {open: number, reserve: number}>,
 *   open: number, reserve: number, shortfall: number}}
 */
export function allocate(cost, { extra = [], main = [], exclusive = null }) {
  const plan = { cost, extra: {}, main: {}, open: 0, reserve: 0, shortfall: 0 };
  let left = cost;

  if (exclusive) {
    const available = extra.find((s) => s.id === exclusive)?.available ?? 0;
    if (available >= cost) plan.extra[exclusive] = cost;
    else plan.shortfall = cost - available;
    return plan;
  }

  for (const { id, available } of extra) {
    const used = Math.min(left, Math.max(0, available));
    if (used > 0) plan.extra[id] = used;
    left -= used;
  }

  for (const kind of ["open", "reserve"]) {
    for (const source of main) {
      const used = Math.min(left, Math.max(0, source[kind]));
      if (used <= 0) continue;
      plan.main[source.id] ??= { open: 0, reserve: 0 };
      plan.main[source.id][kind] = used;
      plan[kind] += used;
      left -= used;
    }
  }

  plan.shortfall = left;
  return plan;
}
