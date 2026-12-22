/**
 * Spell points per class level, as printed in the handbook. Index 0 is class level 0.
 */
export const POINT_TABLES = Object.freeze({
  alchemist: [0, 2, 4, 6, 8, 11, 14, 17, 22, 27, 32, 38, 44, 50, 58, 64, 72, 80, 89, 98, 108],
  bard: [0, 3, 5, 7, 10, 13, 16, 20, 24, 29, 35, 42, 50, 59, 69, 80, 92, 105, 119, 134, 150],
  cleric: [0, 5, 8, 11, 14, 17, 21, 26, 34, 42, 51, 61, 72, 84, 97, 111, 116, 132, 149, 167, 186],
  magus: [0, 6, 9, 11, 14, 17, 21, 25, 29, 34, 40, 47, 55, 64, 74, 85, 97, 110, 114, 139, 155],
  paladin: [0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 17, 20, 23, 26, 29, 32, 35],
  sorcerer: [0, 6, 9, 11, 14, 20, 30, 40, 50, 63, 75, 90, 105, 120, 140, 165, 170, 195, 225, 240, 260],
});

/** Progressions derived from a class's spells per day, for classes without a printed table. */
export const COMPUTED_PROGRESSIONS = Object.freeze(["detailed", "simple", "full"]);

/**
 * Printed table matching a type of spellcasting, or null if the handbook has none.
 *
 * @param {object} casting
 * @param {string} casting.kind - arcane, divine, psychic or alchemy
 * @param {string} casting.type - prepared, spontaneous or hybrid
 * @param {string} casting.scale - low, med or high
 * @returns {string|null}
 */
export function matchTable({ kind, type, scale }) {
  if (kind === "alchemy" && scale === "med") return "alchemist";
  if (type === "prepared") return { low: "paladin", med: "magus", high: "cleric" }[scale] ?? null;
  if (type === "spontaneous") return { med: "bard", high: "sorcerer" }[scale] ?? null;
  return null;
}

/**
 * Points needed to cast every spell a class gets per day, the handbook's "Spell Slot Value".
 *
 * @param {number[]} casts - Casts per day by spell level
 * @param {number} cantrips - Prepared cantrips, 0 for spontaneous casters
 * @returns {number}
 */
export function spellSlotValue(casts, cantrips = 0) {
  let total = Number.isFinite(cantrips) ? cantrips : 0;
  for (let level = 1; level < casts.length; level++) total += (casts[level] || 0) * (level + 1);
  return total;
}

/**
 * @param {"detailed"|"simple"|"full"} mode
 * @param {number} level - Level the percentages are based on
 * @returns {number}
 */
export function slotValueShare(mode, level) {
  if (mode === "full" || level <= 3) return 1;
  if (mode === "simple") return 0.8;
  if (level <= 5) return 0.85;
  if (level <= 7) return 0.775;
  if (level <= 12) return 0.8;
  if (level <= 15) return 0.825;
  if (level <= 18) return 0.8;
  return 0.825;
}

export function computedPoints(mode, level, casts, cantrips) {
  if (!casts) return 0;
  return Math.round(spellSlotValue(casts, cantrips) * slotValueShare(mode, level));
}

/**
 * @param {string} text - Up to 20 numbers for class levels 1 to 20
 * @returns {number[]|null} - Table with index 0 for class level 0, null if there are no numbers
 */
export function parseCustomTable(text) {
  const values = String(text ?? "").split(/[^\d]+/).filter(Boolean).map(Number);
  return values.length ? [0, ...values] : null;
}

export function lookup(table, level) {
  if (level <= 0) return 0;
  return table[Math.min(level, table.length - 1)] ?? 0;
}
