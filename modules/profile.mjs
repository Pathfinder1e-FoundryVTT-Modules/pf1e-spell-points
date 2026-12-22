import { FEATURES, MODULE_ID } from "./const.mjs";
import { poolUsable, preparePool } from "./pools.mjs";
import { abilityBonus, diminishedPenalty, splitPools } from "./rules/points.mjs";
import { COMPUTED_PROGRESSIONS, POINT_TABLES, computedPoints, lookup, matchTable, parseCustomTable } from "./rules/tables.mjs";
import { setting } from "./settings.mjs";

const CONFIG_DEFAULTS = {
  enabled: false,
  progression: "auto",
  customTable: "",
  dissonance: "auto",
  exempt: "",
  extraPoints: "",
  openPercent: 0,
  openBonus: "",
  reserveBonus: "",
  saveBonus: "",
  attunementBonus: "",
  diminished: false,
  aptitude: false,
  blend: false,
  noReserve: false,
  freeCantrips: false,
  keepDissonance: false,
  locked: 0,
  // State
  pools: [],
  casts: [],
  spent: [],
  overcasts: 0,
};

export const PROGRESSIONS = ["auto", ...Object.keys(POINT_TABLES), ...COMPUTED_PROGRESSIONS, "custom", "manual"];

/** @returns {typeof CONFIG_DEFAULTS} */
export function getConfig(profile) {
  const flags = profile.flags?.[MODULE_ID] ?? {};
  const config = { ...CONFIG_DEFAULTS, ...flags };
  for (const key of ["pools", "casts", "spent"]) if (!Array.isArray(config[key])) config[key] = [];
  return config;
}

/** Does this spellcasting item use the handbook's rules? */
export function isManaged(profile) {
  return profile?.type === "spellcasting"
    && profile.system.spellPoints?.enabled === true
    && profile.flags?.[MODULE_ID]?.enabled === true;
}

export const managedProfiles = (actor) => actor?.itemTypes.spellcasting.filter(isManaged) ?? [];

export function evaluate(formula, rollData) {
  if (!formula) return 0;
  const roll = RollPF.safeRollSync(String(formula), rollData);
  if (roll.err) {
    console.error(`${MODULE_ID} | Invalid formula:`, formula, roll.err);
    return 0;
  }
  return roll.total;
}

/** Active items of an actor that carry one of this module's features. */
export function featureItems(actor, feature) {
  return actor?.items.filter((i) => i.flags?.[MODULE_ID]?.feature === feature && i.system.isActive !== false) ?? [];
}

export const hasFeature = (actor, feature) => featureItems(actor, feature).length > 0;

/** Extra Spell Points feats belong to one class. Those without a choice count for the first one. */
function extraPointFeats(profile) {
  const first = managedProfiles(profile.actor)[0]?.system.identifier;
  return featureItems(profile.actor, FEATURES.extraPoints)
    .filter((i) => (i.flags[MODULE_ID].profile || first) === profile.system.identifier).length;
}

/** Highest spell level the class level grants. */
export function maxSpellLevel(model) {
  const casts = castsPerDay(model);
  return casts ? casts.length - 1 : 0;
}

function castsPerDay(model) {
  const table = model.castsTable;
  return model.classLevel > 0 ? table?.[Math.min(model.classLevel, table.length) - 1] : null;
}

function basePoints(model, config, rollData) {
  let mode = config.progression;
  if (mode === "manual") return evaluate(model._source.spellPoints?.maxFormula, rollData);
  if (mode === "custom") return lookup(parseCustomTable(config.customTable) ?? [0], model.classLevel);

  if (mode === "auto") {
    mode = setting("progression");
    if (mode === "book") mode = matchTable(model) ?? "detailed";
  }
  if (mode in POINT_TABLES) return lookup(POINT_TABLES[mode], model.classLevel);

  const prepared = model.preparedTable;
  const cantrips = model.isPrepared && model.cantrips.enabled
    ? prepared?.[Math.min(model.classLevel, prepared.length) - 1]?.[0]
    : 0;
  return computedPoints(mode, model.classLevel, castsPerDay(model), cantrips);
}

function isImmuneToFatigue(actor) {
  return actor.getConditionImmunities?.().has("fatigued") ?? false;
}

/**
 * Calculate the points of a spellcasting item and store them in its prepared data.
 *
 * @param {pf1.models.item.SpellcastingModel} model
 * @param {object} rollData - With the model's own data already added
 */
export function preparePoints(model, rollData) {
  const profile = model.parent;
  const actor = profile.actor;
  const config = getConfig(profile);
  const highest = maxSpellLevel(model);
  const cl = model.cl.total;

  rollData = { ...rollData, maxSpellLevel: highest };

  let total = 0;
  if (config.progression === "manual" || highest > 0) {
    total = basePoints(model, config, rollData)
      + extraPointFeats(profile) * Math.max(1, Math.floor(cl / 2))
      + Math.floor(evaluate(config.extraPoints, rollData));
    if (config.progression !== "manual") {
      total += abilityBonus({
        abilityMod: rollData.abilities?.[model.ability]?.mod ?? 0,
        maxSpellLevel: highest,
        casterLevel: cl,
        aptitude: config.aptitude || hasFeature(actor, FEATURES.aptitude),
      });
    }
    if (config.diminished) total -= diminishedPenalty(highest);
  }

  const noReserve = config.noReserve || (setting("immunity") === "reduce" && isImmuneToFatigue(actor));
  const pools = splitPools({
    total: Math.max(0, total),
    openShare: (setting("openShare") + (Number(config.openPercent) || 0)) / 100,
    openBonus: evaluate(config.openBonus, rollData),
    reserveBonus: evaluate(config.reserveBonus, rollData),
    allOpenShare: noReserve ? 0.75 : null,
  });

  const sp = model.spellPoints;
  sp.max = pools.max;
  sp.value = Math.clamp(pools.max + sp.offset, 0, pools.max);
  sp.open = { max: pools.open, value: Math.max(0, sp.value - pools.reserve) };
  sp.reserve = { max: pools.reserve, value: Math.min(sp.value, pools.reserve) };
  sp.pools = config.pools.map((pool) => preparePool(pool, (f) => evaluate(f, rollData)));
}

/** Special pools that can be used right now. */
export function usablePools(profile) {
  return profile.system.spellPoints.pools?.filter((p) => p.value > 0 && poolUsable(p, profile.actor)) ?? [];
}

/** Profiles whose open and reserve pools can be used by this one, itself first. */
export function blendedProfiles(profile) {
  const actor = profile.actor;
  const everyone = hasFeature(actor, FEATURES.blending);
  if (!everyone && !getConfig(profile).blend) return [profile];
  return [profile, ...managedProfiles(actor).filter((p) => p !== profile && (everyone || getConfig(p).blend))];
}

export const isPreparedCaster = (model) => pf1.config.spellcasting.type[model.type]?.prepared === true;

/** Points held back at rest by prepared cantrips and by lasting effects such as infusions. */
export function heldPoints(profile) {
  const config = getConfig(profile);
  const cantrips = isPreparedCaster(profile.system) && !config.freeCantrips && !setting("freeCantrips")
    ? profile.system.items.filter((s) => s.system.level === 0 && s.system.preparation.max > 0 && !s.system.atWill).length
    : 0;
  return cantrips + Math.max(0, Number(config.locked) || 0);
}

/** Words in spell names that never cause dissonance for this caster. */
export function exemptTerms(profile) {
  const { exempt } = getConfig(profile);
  if (exempt) return exempt;
  const key = `PF1SP.Exempt.${profile.system.class}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : "";
}

/**
 * Spells a divine preparation caster is attuned to, and may be attuned to, for a spell level.
 *
 * @returns {{used: number, max: number}|null} - Null if attunement does not apply
 */
export function attunement(model, level, isExempt) {
  if (level < 1 || model.kind !== "divine" || !isPreparedCaster(model) || !setting("attunement")) return null;
  const profile = model.parent;
  const rollData = { ...profile.getRollData(), sl: level };
  const max = (profile.actor.system.abilities?.[model.ability]?.total ?? 0)
    + Math.floor(evaluate(getConfig(profile).attunementBonus, rollData));
  const used = model.items.filter((s) => s.system.level === level && s.system.preparation.max > 0
    && !s.system.atWill && !s.system.domain && !isExempt(s)).length;
  return { used, max };
}
