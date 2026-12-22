import { FEATURES, FLAG_PATH, MODULE_ID } from "./const.mjs";
import { poolCovers } from "./pools.mjs";
import {
  blendedProfiles, evaluate, exemptTerms, featureItems, getConfig, hasFeature, isManaged, isPreparedCaster, usablePools,
} from "./profile.mjs";
import { allocate, matchesTerms, spellCost } from "./rules/cost.mjs";
import { setting } from "./settings.mjs";

const spellFlags = (spell) => spell.flags?.[MODULE_ID] ?? {};

/** Copies of a spell, such as metamagic versions, can share their dissonance with the original. */
export const castKey = (spell) => spellFlags(spell).sameAs || spell.id;

export function castCount(spell, profile = spell.system.getProfile()) {
  if (!profile) return 0;
  return getConfig(profile).casts.find((c) => c.id === castKey(spell))?.n ?? 0;
}

const withCount = (casts, id, n) => [...casts.filter((c) => c.id !== id), ...(n > 0 ? [{ id, n }] : [])];

export function setCastCount(spell, n) {
  const profile = spell.system.getProfile();
  return profile?.update({ [`${FLAG_PATH}.casts`]: withCount(getConfig(profile).casts, castKey(spell), n) });
}

export const isExemptSpell = (spell, profile) => matchesTerms(spell.name, exemptTerms(profile));

/** How dissonance builds up for a spell. */
function dissonanceMode(spell, profile) {
  const own = spellFlags(spell).dissonance;
  const world = setting("dissonance");
  if (world === "none" || own === "none" || isExemptSpell(spell, profile)) return "none";

  const shielded = featureItems(profile.actor, FEATURES.ringOfWizardry)
    .some((ring) => ring.flags[MODULE_ID].level === spell.system.level);
  if (shielded) return "none";

  if (own === "spontaneous" || world === "spontaneous") return "spontaneous";
  const { dissonance } = getConfig(profile);
  if (dissonance !== "auto") return dissonance;
  return isPreparedCaster(profile.system) ? "prepared" : "spontaneous";
}

export function availablePearls(actor) {
  return actor?.items.filter((i) => i.flags?.[MODULE_ID]?.feature === FEATURES.pearlOfPower
    && i.system.quantity > 0 && !i.inContainer && i.charges > 0) ?? [];
}

/** Pools that can pay for a spell, those limited to some spells first. */
export function spellPools(spell, profile) {
  const assigned = spellFlags(spell).pools ?? [];
  const order = (p) => (p.temporary ? 0 : p.filter !== "any" ? 1 : 2);
  return usablePools(profile)
    .filter((p) => poolCovers(p, spell, assigned))
    .sort((a, b) => order(a) - order(b));
}

function mainSources(profile) {
  return blendedProfiles(profile).map(({ id, system: { spellPoints } }) => ({
    id,
    open: spellPoints.open?.value ?? 0,
    reserve: spellPoints.reserve?.value ?? 0,
  }));
}

/**
 * @typedef {object} CastOptions
 * @property {number} [metamagic] - Levels added by metamagic
 * @property {boolean} [reduced] - Cast at reduced caster level
 * @property {number} [adjust] - Other changes to the cost
 * @property {string[]|null} [pools] - IDs of the special pools to use, null for the default ones
 * @property {string|null} [pearl] - ID of the pearl of power to use
 * @property {string} [formula] - Cost formula of the used action
 * @property {number|null} [override] - Fixed total cost
 * @property {number} [times] - Multiplies the cost, for actions charged per attack
 */

/**
 * Work out what casting a spell costs and which points pay for it.
 *
 * @param {pf1.documents.ItemPF} spell
 * @param {CastOptions} [options]
 */
export function planCast(spell, options = {}) {
  const profile = spell.system.getProfile();
  if (!isManaged(profile)) return null;

  const { system } = spell;
  const casts = castCount(spell, profile);
  const formula = options.formula || system.spellPoints?.cost;
  const focused = spellFlags(spell).focus === true;

  const cost = spellCost({
    level: system.level,
    casts,
    dissonance: dissonanceMode(spell, profile),
    focus: focused ? (isPreparedCaster(profile.system) ? "prepared" : "spontaneous") : null,
    focusReduction: setting("focusReduction"),
    opposed: system.restricted === true,
    metamagic: (options.metamagic ?? 0) + Math.max(0, system.slOffset || 0),
    reduced: options.reduced === true,
    adjust: options.adjust ?? 0,
    custom: formula ? evaluate(formula, { ...spell.getRollData(), castCount: casts }) : null,
  });
  if (system.atWill) cost.total = 0;
  if (Number.isFinite(options.override)) cost.total = Math.max(0, options.override);
  cost.total *= options.times ?? 1;

  const pools = spellPools(spell, profile);
  const chosen = pools.filter((p) => (options.pools ? options.pools.includes(p.id) : setting("autoPools") && !p.exclusive));
  const exclusive = chosen.find((p) => p.exclusive)?.id ?? null;
  const pearl = options.pearl ? availablePearls(spell.actor).find((i) => i.id === options.pearl) : null;

  const extra = chosen.map((p) => ({ id: p.id, available: p.value }));
  if (pearl) extra.unshift({ id: pearl.id, available: pearl.charges });

  return {
    ...allocate(cost.total, { extra, main: mainSources(profile), exclusive }),
    spell,
    profile,
    casts,
    details: cost,
    pearl: exclusive ? null : pearl,
    options,
  };
}

/** Points that could go into a spell without special choices. */
export function spellPointsFor(spell, max = false) {
  const profile = spell.system.getProfile();
  const field = max ? "max" : "value";
  const main = blendedProfiles(profile).reduce((sum, p) => sum + (p.system.spellPoints[field] ?? 0), 0);
  if (!setting("autoPools")) return main;
  return spellPools(spell, profile).filter((p) => !p.exclusive).reduce((sum, p) => sum + p[field], main);
}

/** Spend the points of a plan, and remember the casting. */
export async function commitPlan(plan) {
  const { profile, spell } = plan;
  const updates = new Map();
  const update = (id) => {
    if (!updates.has(id)) updates.set(id, { _id: id });
    return updates.get(id);
  };

  for (const [id, { open, reserve }] of Object.entries(plan.main)) {
    const sp = profile.actor.items.get(id).system.spellPoints;
    // Offset can be stale if the maximum shrank since
    update(id)["system.spellPoints.offset"] = Math.min(0, sp.value - sp.max - open - reserve);
  }

  const config = getConfig(profile);
  const usedPools = config.pools.filter((p) => plan.extra[p.id]);
  if (usedPools.length) {
    const prepared = profile.system.spellPoints.pools;
    update(profile.id)[`${FLAG_PATH}.pools`] = config.pools.map((p) => {
      const used = plan.extra[p.id];
      return used ? { ...p, value: prepared.find((o) => o.id === p.id).value - used } : p;
    });
  }

  const key = plan.key ?? (spell && spell.system.level > 0 && !spell.system.atWill ? castKey(spell) : null);
  if (key) {
    update(profile.id)[`${FLAG_PATH}.casts`] = withCount(config.casts, key, (config.casts.find((c) => c.id === key)?.n ?? 0) + 1);
  }

  if (plan.shortfall > 0) update(profile.id)[`${FLAG_PATH}.overcasts`] = config.overcasts + 1;

  if (setting("recentLimit")) {
    const now = game.time.worldTime;
    for (const [id, { open, reserve }] of Object.entries(plan.main)) {
      const spent = getConfig(profile.actor.items.get(id)).spent.filter((s) => s.time > now - 86_400);
      update(id)[`${FLAG_PATH}.spent`] = [...spent, { time: now, points: open + reserve }];
    }
  }

  if (updates.size) await profile.actor.updateEmbeddedDocuments("Item", [...updates.values()]);
  if (plan.pearl && plan.extra[plan.pearl.id]) await plan.pearl.addCharges(-plan.extra[plan.pearl.id]);
}

/**
 * Remove dissonance.
 *
 * @param {pf1.documents.ItemPF} profile
 * @param {object} [filter] - Everything is reset without any of these
 * @param {string} [filter.spell] - ID of a single spell
 * @param {number} [filter.level] - Only spells of this level
 * @param {number} [filter.maxLevel] - Only spells up to this level
 */
export function resetDissonance(profile, { spell, level, maxLevel } = {}) {
  const { items } = profile.actor;
  const keep = getConfig(profile).casts.filter(({ id }) => {
    if (spell) return id !== castKey(items.get(spell) ?? { id: spell });
    const item = items.get(id);
    if (item?.type !== "spell") return level !== undefined || maxLevel !== undefined;
    if (level !== undefined) return item.system.level !== level;
    if (maxLevel !== undefined) return item.system.level > maxLevel;
    return false;
  });
  return profile.update({ [`${FLAG_PATH}.casts`]: keep });
}

/** May this actor cast at reduced caster level? */
export function canReduce(actor, casterLevel) {
  const mode = setting("reducedCasting");
  if (mode === "off" || casterLevel < 2) return false;
  return mode === "all" || hasFeature(actor, FEATURES.reducedCasting);
}

/** Sources of a plan as text, such as "Domain 3, Open 1". */
export function describeSources(plan) {
  const pools = plan.profile.system.spellPoints.pools ?? [];
  const parts = Object.entries(plan.extra)
    .map(([id, n]) => `${pools.find((p) => p.id === id)?.name ?? plan.profile.actor.items.get(id)?.name} ${n}`);
  if (plan.open) parts.push(`${game.i18n.localize("PF1SP.Open")} ${plan.open}`);
  if (plan.reserve) parts.push(`${game.i18n.localize("PF1SP.Reserve")} ${plan.reserve}`);
  if (plan.shortfall) parts.push(`${game.i18n.localize("PF1SP.Overcast.Label")} ${plan.shortfall}`);
  return parts.join(", ");
}

/** Everything that changed the cost, such as "Base 4, Dissonance +3". */
export function describeCost({ details }) {
  const format = new Intl.NumberFormat(game.i18n.lang, { signDisplay: "exceptZero" }).format;
  return ["dissonance", "metamagic", "focus", "reduced", "adjust"]
    .filter((key) => details[key])
    .reduce((parts, key) => [...parts, `${game.i18n.localize(`PF1SP.Cost.${key}`)} ${format(details[key])}`],
      [`${game.i18n.localize("PF1SP.Cost.base")} ${details.base}`])
    .join(", ");
}
