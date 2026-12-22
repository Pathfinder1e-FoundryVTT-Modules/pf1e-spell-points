import { FEATURES, MODULE_ID, template } from "./const.mjs";
import {
  availablePearls, canReduce, commitPlan, describeCost, describeSources, planCast, resetDissonance, spellPools,
} from "./casting.mjs";
import {
  blendedProfiles, getConfig, hasFeature, isManaged, managedProfiles, maxSpellLevel, usablePools,
} from "./profile.mjs";
import { allocate } from "./rules/cost.mjs";
import { setting } from "./settings.mjs";
import { handleOvercast, handleStrain } from "./strain.mjs";

const { renderTemplate } = foundry.applications.handlebars;

/** Choices and plan of an ongoing action use. */
const uses = new WeakMap();

function getUse(actionUse) {
  const { shared, item, action } = actionUse;
  if (item.type !== "spell" || !isManaged(item.system.getProfile())) return null;
  if (!uses.has(shared)) {
    uses.set(shared, {
      plan: null,
      options: {
        metamagic: 0, adjust: 0, reduced: false, pools: null, pearl: null, formula: action.uses.spellPointCost, times: 1,
        ...shared.useOptions.spellPoints,
      },
    });
  }
  return uses.get(shared);
}

const plan = (actionUse, use) => planCast(actionUse.item, { ...use.options, override: actionUse.shared.cost ?? null });

/* Patches of ActionUse */

function applyConfig(wrapped, ...args) {
  const result = wrapped(...args);
  if (getUse(this)?.options.reduced) {
    const { rollData } = this.shared;
    rollData.cl = Math.floor(rollData.cl / 2);
    rollData.dcBonus = (rollData.dcBonus || 0) - 1;
  }
  return result;
}

async function prepareChargeCost(wrapped, ...args) {
  await wrapped(...args);
  const use = getUse(this);
  if (!use) return;
  use.bonus = this.rollData.chargeCostBonus || 0;
  use.options.adjust += use.bonus;
  this.rollData.chargeCost = plan(this, use).cost;
}

const failure = () => pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES;

async function checkAttackRequirements(wrapped, ...args) {
  const use = getUse(this);
  if (!use) return wrapped(...args);

  const { item, actor } = this;
  const { system } = item;
  const profile = system.getProfile();
  const sp = profile.system.spellPoints;
  const warn = (key, data) => void ui.notifications.warn(game.i18n.format(key, { name: item.name, ...data }));

  if (this.action.uses.perAttack) use.options.times = this.shared.attacks.length;
  use.plan = plan(this, use);

  if (setting("blockTired") && sp.open.value <= 0 && (actor.statuses.has("fatigued") || actor.statuses.has("exhausted"))) {
    warn("PF1SP.Warning.Tired");
    return failure();
  }

  // Spontaneous casters need a point left for cantrips, but do not spend it
  const freeCantrips = getConfig(profile).freeCantrips || setting("freeCantrips");
  if (system.level === 0 && !system.atWill && !freeCantrips && use.plan.cost === 0 && !this.action.alwaysUsable
    && pf1.config.spellcasting.type[profile.system.type].prepared !== true && sp.value <= 0) {
    warn("PF1SP.Warning.Cantrip");
    return failure();
  }

  const level = system.level + (use.options.metamagic || 0);
  const highest = maxSpellLevel(profile.system);
  if (use.options.metamagic > 0 && level > highest) {
    warn("PF1SP.Warning.Metamagic", { level, max: highest });
    return failure();
  }

  if (use.plan.shortfall > 0) {
    const { exclusive } = sp.pools.find((p) => p.exclusive && use.options.pools?.includes(p.id)) ?? {};
    if (exclusive || !setting("overcasting")) {
      warn("PF1SP.Warning.Points", { cost: use.plan.cost, available: use.plan.cost - use.plan.shortfall });
      return failure();
    }
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: "PF1SP.Overcast.Title" },
      content: `<p>${game.i18n.format("PF1SP.Overcast.Confirm", { name: foundry.utils.escapeHTML(item.name), points: use.plan.shortfall })}</p>`,
      rejectClose: false,
    });
    if (!confirmed) return failure();
  }

  return 0;
}

/** Points are spent through the plan, so the system must not take them from the main pool. */
export function onActionPrepared(actionUse) {
  if (!getUse(actionUse)?.plan) return;
  actionUse.rollData.chargeCost = 0;
  for (const attack of actionUse.shared.attacks) if (attack.chargeCost) attack.chargeCost = 0;
}

async function getMessageData(wrapped, ...args) {
  const use = getUse(this);
  if (use?.plan && !use.committed) {
    use.committed = true;
    const { details } = use.plan;
    use.notes = [details.base === details.total ? "" : describeCost(use.plan), describeSources(use.plan)].filter(Boolean);
    this.shared.totalChargeCost = use.plan.cost;
    await commitPlan(use.plan);
  }
  return wrapped(...args);
}

function addGenericPropertyLabels(wrapped, ...args) {
  const labels = wrapped(...args);
  const use = getUse(this);
  if (!use?.plan) return labels;
  // The system's chat cards do not escape labels, and pools and pearls can have any name
  if (use.plan.cost > 0) labels.push(...use.notes.map((note) => foundry.utils.escapeHTML(note)));
  if (use.options.reduced) labels.push(game.i18n.localize("PF1SP.Cast.Reduced"));
  if (use.options.metamagic > 0 && setting("metamagicTime") && !hasFeature(this.actor, FEATURES.metamastery)) {
    labels.push(game.i18n.localize("PF1SP.Cast.MetamagicTime"));
  }
  return labels;
}

async function process(wrapped, ...args) {
  const result = await wrapped(...args);
  const use = getUse(this);
  if (use?.committed && result && !result.error) {
    if (use.plan.reserve > 0) await handleStrain(use.plan.profile, use.plan.reserve);
    if (use.plan.shortfall > 0) await handleOvercast(use.plan.profile, use.plan.shortfall);
    const maxLevel = this.item.flags[MODULE_ID]?.resetsDissonance;
    if (maxLevel) await resetDissonance(use.plan.profile, { maxLevel });
  }
  return result;
}

export const ACTION_USE_PATCHES = {
  applyConfig, prepareChargeCost, checkAttackRequirements, getMessageData, addGenericPropertyLabels, process,
};

/* Action dialog */

function pearlChoices(actor) {
  const pearls = availablePearls(actor);
  return pearls.length ? Object.fromEntries(pearls.map((i) => [i.id, `${i.name} (${i.charges})`])) : null;
}

export async function extendActionDialog(app, html) {
  const use = getUse(app.actionUse);
  const main = html.querySelector("[data-application-part='main']");
  if (!use || !main) return;

  const { item, actor } = app;
  const profile = item.system.getProfile();
  const { options } = use;
  const current = plan(app.actionUse, use);
  const costDetails = item.system.atWill ? "" : describeCost(current);

  const content = await renderTemplate(template("action-dialog"), {
    id: app.id,
    options,
    cost: current.cost,
    costDetails,
    sources: describeSources(current),
    short: current.shortfall > 0,
    saveDC: current.reserve > 0 && setting("strain") !== "off" ? 10 + current.reserve : null,
    pools: spellPools(item, profile).map((p) => ({
      ...p,
      checked: options.pools ? options.pools.includes(p.id) : setting("autoPools") && !p.exclusive,
    })),
    pearls: pearlChoices(actor),
    canReduce: item.system.level > 0 && canReduce(actor, profile.system.cl.total),
  });

  // The part may have been rendered again while waiting
  main.querySelector(".pf1sp-cast")?.remove();
  const section = foundry.utils.parseHTML(content);
  const before = main.querySelector(".spell-options");
  if (before) before.before(section);
  else (main.querySelector("section") ?? main).append(section);

  section.addEventListener("change", (event) => {
    event.stopPropagation();
    const number = (name) => section.querySelector(`[data-field="${name}"]`)?.valueAsNumber || 0;
    options.metamagic = Math.max(0, number("metamagic"));
    options.adjust = number("adjust");
    options.reduced = section.querySelector("[data-field='reduced']")?.checked ?? false;
    options.pearl = section.querySelector("[data-field='pearl']")?.value || null;
    if (event.target.dataset.pool) {
      options.pools = [...section.querySelectorAll("[data-pool]:checked")].map((el) => el.dataset.pool);
    }
    extendActionDialog(app, html);
  });
}

/* Spending points on anything but spells */

/**
 * Spend points for something other than a spell, with the usual risk for points from the reserve pool.
 *
 * @param {pf1.documents.ItemPF} profile
 * @param {number} points
 * @param {object} [options]
 * @param {string[]} [options.pools] - Special pools to use first
 * @param {string} [options.reason] - Shown in chat
 * @param {string} [options.key] - Counted like a cast spell under this key until the next rest
 * @returns {Promise<boolean>} - False if there are not enough points
 */
export async function spendPoints(profile, points, { pools = [], reason = "", key = null } = {}) {
  const chosen = usablePools(profile).filter((p) => pools.includes(p.id));
  const result = {
    ...allocate(points, {
      extra: chosen.map((p) => ({ id: p.id, available: p.value })),
      main: blendedProfiles(profile).map((p) => ({
        id: p.id, open: p.system.spellPoints.open.value, reserve: p.system.spellPoints.reserve.value,
      })),
      exclusive: chosen.find((p) => p.exclusive)?.id ?? null,
    }),
    profile,
    key,
  };
  if (result.shortfall > 0) {
    ui.notifications.warn(game.i18n.format("PF1SP.Warning.Points", {
      name: reason || profile.name, cost: points, available: points - result.shortfall,
    }));
    return false;
  }

  const sources = describeSources(result);
  await commitPlan(result);
  await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor: profile.actor }),
    content: `<p>${game.i18n.format("PF1SP.Spend.Message", { points, reason: foundry.utils.escapeHTML(reason || profile.name) })}</p><p>${foundry.utils.escapeHTML(sources)}</p>`,
  });
  await handleStrain(profile, result.reserve);
  return true;
}

/** Feats that spend points, with the cost of their next use. */
function spendingFeats(profile) {
  const { casts } = getConfig(profile);
  return profile.actor.items
    .filter((i) => i.flags?.[MODULE_ID]?.spend && i.system.isActive !== false)
    .map((i) => {
      const { cost = 1, step = 1, escalating = false, max = "" } = i.flags[MODULE_ID].spend;
      const rollData = profile.getRollData();
      const limit = max ? RollPF.safeRollSync(max, rollData).total : null;
      return { id: i.id, name: i.name, escalating, step, limit, cost: cost + (escalating ? casts.find((c) => c.id === i.id)?.n ?? 0 : 0) };
    });
}

/** Ask what to spend points on, and spend them. */
export async function spendDialog(profile) {
  if (!managedProfiles(profile.actor).includes(profile)) return;
  const feats = spendingFeats(profile);
  const content = await renderTemplate(template("spend-dialog"), {
    feats,
    pools: usablePools(profile),
    points: feats[0]?.cost ?? 1,
  });

  const data = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.format("PF1SP.Spend.Title", { name: profile.name }), icon: "fa-solid fa-hand-sparkles" },
    content,
    rejectClose: false,
    render: (_event, dialog) => {
      const form = dialog.element.querySelector("form") ?? dialog.element;
      const reason = form.querySelector("[name='feat']");
      const apply = () => {
        const feat = feats.find((f) => f.id === reason?.value);
        const points = form.querySelector("[name='points']");
        points.min = feat?.cost ?? 1;
        points.max = feat?.escalating ? feat.cost : feat?.limit ?? "";
        points.step = feat?.step ?? 1;
        if (feat) points.value = feat.cost;
        form.querySelector("[name='reason']").closest(".form-group").hidden = !!feat;
      };
      reason?.addEventListener("change", apply);
      apply();
    },
    ok: {
      label: "PF1SP.Spend.Button",
      callback: (_event, button) => {
        const { elements } = button.form;
        return {
          feat: elements.feat?.value,
          points: elements.points.valueAsNumber,
          reason: elements.reason.value,
          pools: [...button.form.querySelectorAll("[data-pool]:checked")].map((el) => el.dataset.pool),
        };
      },
    },
  });
  if (!data || !(data.points > 0)) return;

  const feat = feats.find((f) => f.id === data.feat);
  if (feat?.limit != null && data.points > feat.limit) {
    return void ui.notifications.warn(game.i18n.format("PF1SP.Warning.Limit", { name: feat.name, max: feat.limit }));
  }
  return spendPoints(profile, data.points, {
    pools: data.pools,
    reason: feat?.name ?? data.reason,
    key: feat?.escalating ? feat.id : null,
  });
}
