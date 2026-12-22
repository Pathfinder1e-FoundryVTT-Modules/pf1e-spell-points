/**
 * Bonus points from the casting ability.
 *
 * @param {object} data
 * @param {number} data.abilityMod
 * @param {number} data.maxSpellLevel - Highest spell level the class level grants
 * @param {number} data.casterLevel
 * @param {boolean} data.aptitude - Has Eldritch Aptitude
 * @returns {number}
 */
export function abilityBonus({ abilityMod, maxSpellLevel, casterLevel, aptitude }) {
  const mod = Math.max(0, abilityMod);
  if (!aptitude) return Math.min(mod, maxSpellLevel);
  return Math.min(mod, Math.max(0, casterLevel)) + (casterLevel >= 10 ? mod : 0);
}

/** Points lost to diminished spellcasting: one spell of every available level. */
export function diminishedPenalty(maxSpellLevel) {
  let total = 0;
  for (let level = 1; level <= maxSpellLevel; level++) total += level + 1;
  return total;
}

/**
 * Split a total into open and reserve pool.
 *
 * @param {object} data
 * @param {number} data.total
 * @param {number} data.openShare - Share of the total in the open pool, 0 to 1
 * @param {number} [data.openBonus]
 * @param {number} [data.reserveBonus]
 * @param {number|null} [data.allOpenShare] - Set for casters without a reserve pool: the share of points they keep
 * @returns {{open: number, reserve: number, max: number}}
 */
export function splitPools({ total, openShare, openBonus = 0, reserveBonus = 0, allOpenShare = null }) {
  const bonusOpen = Math.floor(openBonus);
  const bonusReserve = Math.floor(reserveBonus);

  if (allOpenShare !== null) {
    const open = Math.max(0, Math.floor((total + bonusOpen + bonusReserve) * allOpenShare));
    return { open, reserve: 0, max: open };
  }

  const share = Math.min(1, Math.max(0, openShare));
  // Rounded first since shares such as 0.58 * 50 are not exact
  const baseOpen = Math.floor(Math.round(total * share * 1000) / 1000);
  const open = Math.max(0, baseOpen + bonusOpen);
  const reserve = Math.max(0, total - baseOpen + bonusReserve);
  return { open, reserve, max: open + reserve };
}
