/**
 * Special spell point pools. They are stored on the spellcasting item and never cause fatigue.
 *
 * @typedef {object} PoolConfig
 * @property {string} id
 * @property {string} name
 * @property {string} preset - Key of the preset it was created from
 * @property {string} formula - Size of the pool
 * @property {number|null} value - Points left, null when full
 * @property {"any"|"domain"|"school"|"assigned"} filter - Spells the pool pays for
 * @property {string} school - School, subschool or descriptor for the `school` filter
 * @property {"always"|"toggle"|"bloodied"|"uninjured"} condition - When the pool can be used
 * @property {boolean} active - State of the `toggle` condition
 * @property {boolean} exclusive - Can not be combined with other points
 * @property {boolean} temporary - Not refilled by resting, starts empty
 */

export const POOL_FILTERS = ["any", "domain", "school", "assigned"];
export const POOL_CONDITIONS = ["always", "toggle", "bloodied", "uninjured"];

const HALF_CL = "max(1, floor(@cl / 2))";
// Every level spent on the alternate favored class bonus is worth 0.75 points
const FAVORED = "floor(0.75 * @class.fc.alt)";

/** @type {Record<string, Partial<PoolConfig>>} */
export const POOL_PRESETS = {
  custom: { formula: "" },
  domain: { formula: "@class.level", filter: "domain" },
  specialist: { formula: "@class.level", filter: "school" },
  bonded: { formula: "1 + @maxSpellLevel", exclusive: true },
  terrain: { formula: HALF_CL, condition: "toggle" },
  spellEater: { formula: "@cl", temporary: true },
  bloodline: { formula: FAVORED, filter: "assigned" },
  mystery: { formula: FAVORED, filter: "assigned" },
  patron: { formula: FAVORED, filter: "assigned" },
  mutagen: { formula: FAVORED, condition: "toggle" },
  eidolon: { formula: FAVORED, condition: "toggle" },
  favoredEnemy: { formula: FAVORED, condition: "toggle" },
  illusion: { formula: FAVORED, filter: "school", school: "ill" },
  relaxed: { formula: FAVORED, condition: "uninjured" },
  bruised: { formula: FAVORED, condition: "bloodied" },
};

const POOL_DEFAULTS = {
  name: "",
  formula: "",
  value: null,
  filter: "any",
  school: "",
  condition: "always",
  active: false,
  exclusive: false,
  temporary: false,
};

/** @returns {PoolConfig} */
export function createPool(preset = "custom") {
  return {
    id: foundry.utils.randomID(8),
    ...POOL_DEFAULTS,
    preset,
    name: game.i18n.localize(`PF1SP.Pool.Presets.${preset}`),
    ...POOL_PRESETS[preset],
  };
}

/** Pools a class gets when spell points are turned on for it. */
export function defaultPools(classTag) {
  return classTag === "cleric" ? [createPool("domain")] : [];
}

/** Fill in defaults, the size and the points left. */
export function preparePool(pool, evaluate) {
  const result = { ...POOL_DEFAULTS, ...pool };
  result.max = Math.max(0, Math.floor(evaluate(result.formula)));
  result.value = Math.min(result.max, Math.max(0, result.value ?? (result.temporary ? 0 : result.max)));
  return result;
}

/** Is the pool's condition met by the actor's current state? */
export function poolUsable(pool, actor) {
  const hp = actor?.system.attributes?.hp ?? {};
  switch (pool.condition) {
    case "toggle": return pool.active === true;
    case "bloodied": return hp.value <= hp.max / 2;
    case "uninjured": return hp.value >= hp.max && !(hp.nonlethal > 0) && !actor?.statuses?.size;
    default: return true;
  }
}

/** Can the pool pay for this spell? */
export function poolCovers(pool, spell, assigned = []) {
  const system = spell.system;
  switch (pool.filter) {
    case "domain": return system.domain === true;
    case "assigned": return assigned.includes(pool.id);
    case "school":
      return !!pool.school && (system.school === pool.school
        || system.subschool?.standard?.has(pool.school) === true
        || system.descriptors?.standard?.has(pool.school) === true);
    default: return true;
  }
}
