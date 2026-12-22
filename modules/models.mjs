import { FLAG_PATH, MODULE_ID } from "./const.mjs";
import { castCount, isExemptSpell, planCast, spellPointsFor } from "./casting.mjs";
import { attunement, getConfig, heldPoints, isManaged, isPreparedCaster, preparePoints } from "./profile.mjs";
import { setting } from "./settings.mjs";

/**
 * The system only knows a caster's level limits, spells known and class level offset with automatic spell slots,
 * which exclude spell points. This pretends they are on while the wrapped function runs.
 */
function withAutoSlots(model, fn) {
  const { slots } = model;
  const { auto } = slots;
  slots.auto = true;
  try {
    return fn();
  }
  finally {
    slots.auto = auto;
  }
}

/* SpellcastingModel */

function _prepareChanges(wrapped, ...args) {
  return isManaged(this.parent) ? withAutoSlots(this, () => wrapped(...args)) : wrapped(...args);
}

function finalizeData(wrapped, rollData) {
  if (!isManaged(this.parent)) return wrapped(rollData);
  const result = withAutoSlots(this, () => wrapped(rollData));
  const data = { ...(rollData ?? this.getRollData({ refresh: true })) };
  this.augmentRollData(data);
  preparePoints(this, data);
  return result;
}

function _getIssues(wrapped, level) {
  const issues = wrapped(level);
  if (!issues || !isManaged(this.parent)) return issues;

  // There are no slots to fill, only spells known and attunement
  for (const key of ["prepared", "slots", "domain"]) issues[key] = { mismatch: 0, missing: 0, excess: 0, invalid: false };
  if (isPreparedCaster(this)) issues.known = { mismatch: 0, missing: 0, excess: 0, invalid: false };

  const attuned = attunement(this, level, (s) => isExemptSpell(s, this.parent));
  issues.attunement = attuned ? { ...attuned, excess: Math.max(0, attuned.used - attuned.max) } : null;

  issues.any = issues.lowLevel || issues.ability.insufficient || issues.known.invalid;
  return issues;
}

async function resetUsage(wrapped, { commit = false } = {}) {
  const profile = this.parent;
  if (!isManaged(profile)) return wrapped({ commit });

  const updateData = await wrapped({ commit: false });
  const { max } = this.spellPoints;
  const config = getConfig(profile);

  let held = heldPoints(profile);
  if (setting("recentLimit")) {
    // Resting takes place before the clock moves on
    const limit = game.time.worldTime + (profile._restHours ?? 8) * 3_600 - 8 * 3_600;
    held += config.spent.filter((s) => s.time > limit).reduce((sum, s) => sum + s.points, 0);
  }

  updateData["system.spellPoints.offset"] = Math.clamp((updateData["system.spellPoints.offset"] ?? 0) - held, -max, 0);
  updateData[`${FLAG_PATH}.pools`] = config.pools.map((p) => ({ ...p, value: p.temporary ? 0 : null }));
  if (!config.keepDissonance) updateData[`${FLAG_PATH}.casts`] = [];
  updateData[`${FLAG_PATH}.spent`] = [];
  updateData[`${FLAG_PATH}.overcasts`] = 0;

  return commit ? profile.update(updateData) : updateData;
}

/** Carry over what this module stored in the spellbooks of older system versions. */
function fromActorData(wrapped, key, source, actor) {
  const items = wrapped(key, source, actor);
  const old = source?.spellPoints;
  if (!old?.useSystem) return items;

  const profile = items.find((i) => i.type === "spellcasting");
  profile.flags = foundry.utils.mergeObject(profile.flags ?? {}, {
    [MODULE_ID]: {
      enabled: true,
      progression: old.autoCalculate ? "auto" : "manual",
      extraPoints: old.extraPointsFormula || "",
      aptitude: old.eldritchAptitude === true,
      freeCantrips: old.freeCantrips === true,
    },
  });
  // The system turns spell points off next to automatic slots, which older versions allowed
  foundry.utils.mergeObject(profile.system, { slots: { auto: false }, spellPoints: { enabled: true } });
  if (old.autoCalculate) {
    // Old calculated values, not user input
    delete profile.system.spellPoints?.maxFormula;
    delete profile.system.spellPoints?.restore;
    if (old.classLevelModification && !profile.system.classOffset) profile.system.classOffset = old.classLevelModification;
  }
  return items;
}

/* SpellModel */

function getUses(wrapped, max = false) {
  const value = wrapped(max);
  // Prepared castings are not used up, so only the initial number matters
  if (!Number.isFinite(value) || !(this.preparation?.max > 0) || !isManaged(this.getProfile())) return value;
  return spellPointsFor(this.parent, max);
}

function getDefaultChargeFormula(wrapped, ...args) {
  return String(planCast(this.parent)?.cost ?? wrapped(...args));
}

/* BaseCharacterSheetPF */

function _prepareSpellcastingProfileLevels(wrapped, context, spells, profile) {
  if (!isManaged(profile.parent)) return wrapped(context, spells, profile);
  return withAutoSlots(profile, () => wrapped(context, spells, profile));
}

export const SPELLCASTING_PATCHES = { _prepareChanges, finalizeData, _getIssues, resetUsage };
export const SPELLCASTING_STATIC_PATCHES = { fromActorData };
export const SPELL_PATCHES = { getUses, getDefaultChargeFormula };
export const SHEET_PATCHES = { _prepareSpellcastingProfileLevels };

/** Makes `@castCount` available to custom spell point costs. */
export function onRollData(document, rollData) {
  if (document.type === "spell" && document.actor && document.documentName === "Item") {
    rollData.castCount = castCount(document);
  }
}

/** The hours of a rest are not passed to `resetUsage`, so they are noted down for the recent casting limit. */
export async function performRest(wrapped, options = {}) {
  const profiles = this.itemTypes.spellcasting;
  for (const profile of profiles) profile._restHours = options.hours ?? 8;
  try {
    return await wrapped(options);
  }
  finally {
    for (const profile of profiles) delete profile._restHours;
  }
}
