import { spendDialog } from "./action-use.mjs";
import { castCount, describeCost, isExemptSpell, planCast, resetDissonance, setCastCount } from "./casting.mjs";
import { FEATURES, FLAG_PATH, MODULE_ID, template } from "./const.mjs";
import { POOL_CONDITIONS, POOL_FILTERS, POOL_PRESETS, createPool, defaultPools } from "./pools.mjs";
import {
  PROGRESSIONS, attunement, exemptTerms, getConfig, isManaged, managedProfiles, usablePools,
} from "./profile.mjs";

const localize = (key) => game.i18n.localize(key);
const labels = (prefix, ids) => Object.fromEntries(ids.map((id) => [id, localize(`${prefix}.${id}`)]));

/** Templates are loaded during init, so this can be synchronous and does not flicker. */
function render(name, context) {
  const html = Handlebars.partials[template(name)](context, {
    allowProtoMethodsByDefault: true,
    allowProtoPropertiesByDefault: true,
  });
  return foundry.utils.parseHTML(html.trim());
}

function readInput(input) {
  if (input.type === "checkbox") return input.checked;
  if (input.type === "number") return Number.isNaN(input.valueAsNumber) ? 0 : input.valueAsNumber;
  return input.value;
}

/* Focus and scroll position of parts the system does not know about */

const views = new WeakMap();

function trackView(app) {
  if (views.has(app.element)) return;
  const view = {};
  views.set(app.element, view);
  app.element.addEventListener("focusin", ({ target }) => {
    view.focus = target.dataset.pf1spKey ?? null;
  });
  app.element.addEventListener("scroll", ({ target }) => {
    if (target.matches?.(".content")) view.scroll = target.scrollTop;
  }, { capture: true, passive: true });
}

function restoreView(app, section) {
  const view = views.get(app.element);
  const scroller = section.closest(".content");
  if (scroller && view.scroll) scroller.scrollTop = view.scroll;
  if (view.focus && !app.element.contains(document.activeElement)) {
    section.querySelector(`[data-pf1sp-key="${CSS.escape(view.focus)}"]`)?.focus({ preventScroll: true });
  }
}

/** Handle changes here, as the sheet's own form can not store them. */
function listen(app, section, onChange) {
  for (const input of section.querySelectorAll("input, select, textarea")) {
    const { flag, pool, field, path } = input.dataset;
    input.dataset.pf1spKey = [flag, pool, field, path].filter(Boolean).join(".");
    if (!app.isEditable) input.disabled = true;
  }
  section.addEventListener("change", (event) => {
    event.stopPropagation();
    if (app.isEditable) onChange(event.target);
  });
  trackView(app);
}

/* Item sheets */

export function extendItemSheet(app, html) {
  const item = app.document;
  if (item.type === "spellcasting") extendSpellcasting(app, html, item);
  else if (item.type === "spell") extendSpell(app, html, item);
  else if (item.flags[MODULE_ID]?.feature === FEATURES.extraPoints) extendFeat(app, html, item);
}

function toggleManaged(profile, enabled) {
  const update = {
    "system.slots.auto": !enabled,
    "system.spellPoints.enabled": enabled,
    [`${FLAG_PATH}.enabled`]: enabled,
  };
  if (enabled && !profile.flags[MODULE_ID]?.pools) update[`${FLAG_PATH}.pools`] = defaultPools(profile.system.class);
  return profile.update(update);
}

function poolContext(pool) {
  return { ...pool, needsSchool: pool.filter === "school", hasToggle: pool.condition === "toggle" };
}

function extendSpellcasting(app, html, profile) {
  const content = html.querySelector(".content");
  if (!content || content.querySelector(".pf1sp-config")) return;

  const { system } = profile;
  const enabled = isManaged(profile);
  const config = getConfig(profile);
  const known = !pf1.config.spellcasting.type[system.type]?.prepared;

  const section = render("spellcasting", {
    enabled,
    config,
    sp: system.spellPoints,
    exemptPlaceholder: enabled ? exemptTerms(profile) : "",
    custom: config.progression === "custom",
    progressions: labels("PF1SP.Progression", PROGRESSIONS),
    dissonances: labels("PF1SP.Dissonance", ["auto", "prepared", "spontaneous", "none"]),
    filters: labels("PF1SP.Pool.Filter", POOL_FILTERS),
    conditions: labels("PF1SP.Pool.Condition", POOL_CONDITIONS),
    presets: labels("PF1SP.Pool.Presets", Object.keys(POOL_PRESETS)),
    schools: [pf1.config.spellSchools, pf1.config.spellSubschools, pf1.config.spellDescriptors]
      .map((choices, i) => ({ label: localize(["PF1.School", "PF1.Subschool", "PF1.Descriptor"][i]), choices })),
    pools: enabled ? system.spellPoints.pools.map(poolContext) : [],
    levels: known ? (system.preparedTable?.at(-1) ?? []).map((_, level) => ({
      level,
      label: pf1.config.spellLevels[level],
      formula: system._source.levels?.[level]?.preparedFormula ?? "",
    })) : [],
    knownFormula: system._source.preparation?.formula ?? "",
  });

  const fieldset = (name) => content.querySelector(`[name="${name}"]`)?.closest("fieldset");
  const slots = fieldset("system.slots.auto");
  if (enabled) {
    // Slots do nothing here, and the formula only matters for manual progression
    if (slots) slots.hidden = true;
    const native = fieldset("system.spellPoints.maxFormula");
    if (native && config.progression !== "manual") native.hidden = true;
    const box = content.querySelector("[name='system.spellPoints.enabled']");
    if (box) box.disabled = true;
  }
  if (slots) slots.before(section);
  else content.append(section);

  listen(app, section, (input) => {
    const { flag, pool, field, path } = input.dataset;
    const value = readInput(input);
    if (flag === "enabled") return toggleManaged(profile, value);
    if (flag) return profile.update({ [`${FLAG_PATH}.${flag}`]: value });
    if (path) return profile.update({ [path]: value });
    if (pool) return updatePool(profile, pool, { [field]: value });
  });

  section.addEventListener("click", (event) => {
    const button = event.target.closest("[data-pool-action]");
    if (!button || !app.isEditable) return;
    const { pools } = getConfig(profile);
    const changed = button.dataset.poolAction === "add"
      ? [...pools, createPool(section.querySelector("[data-preset]").value)]
      : pools.filter((p) => p.id !== button.dataset.id);
    profile.update({ [`${FLAG_PATH}.pools`]: changed });
  });
  restoreView(app, section);
}

function updatePool(profile, id, changes) {
  const pools = getConfig(profile).pools.map((p) => (p.id === id ? { ...p, ...changes } : p));
  return profile.update({ [`${FLAG_PATH}.pools`]: pools });
}

function extendSpell(app, html, spell) {
  const anchor = html.querySelector(".spellpoint-cost");
  const profile = spell.actor ? spell.system.getProfile() : null;
  if (!anchor || !isManaged(profile) || html.querySelector(".pf1sp-spell")) return;

  const flags = spell.flags[MODULE_ID] ?? {};
  const others = profile.system.items.filter((s) => s !== spell && s.system.level > 0 && !s.flags[MODULE_ID]?.sameAs);
  const section = render("spell", {
    flags,
    casts: castCount(spell, profile),
    exempt: isExemptSpell(spell, profile),
    dissonances: { "": localize("PF1SP.Dissonance.auto"), ...labels("PF1SP.Dissonance", ["spontaneous", "none"]) },
    spells: Object.fromEntries(others.map((s) => [s.id, s.name]).sort((a, b) => a[1].localeCompare(b[1]))),
    pools: profile.system.spellPoints.pools.filter((p) => p.filter === "assigned")
      .map((p) => ({ ...p, checked: flags.pools?.includes(p.id) })),
  });
  anchor.after(section);

  listen(app, section, (input) => {
    const { flag, field } = input.dataset;
    if (field === "casts") return setCastCount(spell, Math.max(0, readInput(input)));
    if (field === "pool") {
      const pools = [...section.querySelectorAll("[data-field='pool']:checked")].map((el) => el.value);
      return spell.update({ [`${FLAG_PATH}.pools`]: pools });
    }
    return spell.update({ [`${FLAG_PATH}.${flag}`]: readInput(input) });
  });
  restoreView(app, section);
}

function extendFeat(app, html, feat) {
  const tab = html.querySelector(".tab[data-tab='details']");
  const profiles = managedProfiles(feat.actor);
  if (!tab || !profiles.length || tab.querySelector(".pf1sp-feat")) return;

  const section = render("feat", {
    selected: feat.flags[MODULE_ID].profile || profiles[0].system.identifier,
    profiles: Object.fromEntries(profiles.map((p) => [p.system.identifier, p.name])),
  });
  tab.prepend(section);
  listen(app, section, (input) => feat.update({ [`${FLAG_PATH}.profile`]: input.value }));
  restoreView(app, section);
}

/* Actor sheet */

export function extendActorSheet(app, html) {
  for (const profile of managedProfiles(app.actor)) {
    const body = html.querySelector(`.spellcasting-profile[data-profile-id="${CSS.escape(profile.system.identifier)}"]`);
    if (body && !body.querySelector(".pf1sp-points")) extendProfile(app, body, profile);
  }
}

function extendProfile(app, body, profile) {
  const { spellPoints } = profile.system;
  const config = getConfig(profile);
  const usable = usablePools(profile);

  const section = render("actor-points", {
    sp: spellPoints,
    overcasts: config.overcasts,
    casts: config.casts.length,
    pools: spellPoints.pools.map((p) => ({ ...poolContext(p), usable: usable.some((u) => u.id === p.id) })),
  });
  const native = body.querySelector(".spell-points-current");
  if (native) native.after(section);
  else body.querySelector(".item-groups-list")?.before(section);

  listen(app, section, (input) => {
    const { pool, field } = input.dataset;
    const { max } = spellPoints.pools.find((p) => p.id === pool);
    updatePool(profile, pool, { [field]: field === "value" ? Math.clamp(readInput(input), 0, max) : readInput(input) });
  });
  section.addEventListener("click", (event) => {
    const action = event.target.closest("[data-pf1sp-action]")?.dataset.pf1spAction;
    if (!action || !app.isEditable) return;
    if (action === "spend") spendDialog(profile);
    else if (action === "reset") resetDialog(profile);
  });
  restoreView(app, section);

  for (const header of body.querySelectorAll(".level-header[data-level]")) {
    const attuned = attunement(profile.system, Number(header.dataset.level), (s) => isExemptSpell(s, profile));
    if (!attuned) continue;
    const element = document.createElement("span");
    element.className = "pf1sp-attunement";
    element.classList.toggle("excess", attuned.used > attuned.max);
    element.dataset.tooltip = "PF1SP.Attunement.Hint";
    element.textContent = game.i18n.format("PF1SP.Attunement.Label", attuned);
    header.querySelector(".item-name")?.append(element);
  }

  for (const row of body.querySelectorAll(".item[data-item-id]")) {
    const spell = app.actor.items.get(row.dataset.itemId);
    if (spell?.type !== "spell" || spell.system.atWill) continue;
    const plan = planCast(spell);
    if (!plan || (plan.cost === 0 && spell.system.level === 0)) continue;
    const element = document.createElement("span");
    element.className = "pf1sp-cost";
    element.classList.toggle("increased", plan.details.dissonance > 0);
    element.classList.toggle("short", plan.shortfall > 0);
    element.dataset.tooltipText = describeCost(plan);
    element.textContent = game.i18n.format("PF1SP.Cost.Short", { cost: plan.cost });
    row.querySelector(".symbols")?.append(element);
  }
}

/** Ask which dissonance to remove, for abilities such as Spell Recall. */
export async function resetDialog(profile) {
  const { items } = profile.actor;
  const spells = getConfig(profile).casts
    .map(({ id, n }) => ({ id, n, item: items.get(id) }))
    .filter(({ item }) => item)
    .sort((a, b) => a.item.name.localeCompare(b.item.name));
  const levels = [...new Set(spells.filter((s) => s.item.type === "spell").map((s) => s.item.system.level))].sort();

  const data = await foundry.applications.api.DialogV2.prompt({
    window: { title: "PF1SP.Reset.Title", icon: "fa-solid fa-rotate-left" },
    content: await foundry.applications.handlebars.renderTemplate(template("reset-dialog"), {
      levels: Object.fromEntries(levels.map((l) => [`level.${l}`, pf1.config.spellLevels[l]])),
      spells: Object.fromEntries(spells.map(({ item, n }) => [`spell.${item.id}`, `${item.name} (${n})`])),
    }),
    rejectClose: false,
    ok: { label: "PF1SP.Reset.Button", callback: (_event, button) => button.form.elements.target.value },
  });
  if (!data) return;
  const [type, id] = data.split(".");
  return resetDissonance(profile, { all: {}, level: { level: Number(id) }, spell: { spell: id } }[type]);
}
