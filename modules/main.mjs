import { ACTION_USE_PATCHES, extendActionDialog, onActionPrepared, spendDialog, spendPoints } from "./action-use.mjs";
import { planCast, resetDissonance, setCastCount } from "./casting.mjs";
import { FLAG_PATH, MODULE_ID, template } from "./const.mjs";
import {
  SHEET_PATCHES, SPELLCASTING_PATCHES, SPELLCASTING_STATIC_PATCHES, SPELL_PATCHES, onRollData, performRest,
} from "./models.mjs";
import { createPool, defaultPools } from "./pools.mjs";
import { getConfig, isManaged, managedProfiles } from "./profile.mjs";
import { registerSettings, setting } from "./settings.mjs";
import { extendActorSheet, extendItemSheet } from "./sheets.mjs";
import { onRenderChatMessage, onRest } from "./strain.mjs";

const TEMPLATES = ["action-dialog", "actor-points", "feat", "reset-dialog", "spell", "spellcasting", "spend-dialog"];

/** Functions that do not always call the original. */
const REPLACES = ["checkAttackRequirements", "getDefaultChargeFormula"];

function patch(path, functions) {
  for (const [name, fn] of Object.entries(functions)) {
    libWrapper.register(MODULE_ID, `${path}.${name}`, fn, REPLACES.includes(name) ? "MIXED" : "WRAPPER");
  }
}

Hooks.once("init", () => {
  registerSettings();
  foundry.applications.handlebars.loadTemplates(TEMPLATES.map(template));

  patch("pf1.models.item.SpellcastingModel.prototype", SPELLCASTING_PATCHES);
  patch("pf1.models.item.SpellcastingModel", SPELLCASTING_STATIC_PATCHES);
  patch("pf1.models.item.SpellModel.prototype", SPELL_PATCHES);
  patch("pf1.components.ActionUse.prototype", ACTION_USE_PATCHES);
  patch("pf1.applications.actor.abstract.BaseCharacterSheetPF.prototype", SHEET_PATCHES);
  patch("pf1.documents.ActorPF.prototype", { performRest });

  game.modules.get(MODULE_ID).api = {
    createPool, getConfig, isManaged, planCast, resetDissonance, setCastCount, spendDialog, spendPoints,
  };
});

Hooks.on("pf1.rollData", onRollData);
Hooks.on("pf1.action.prepared", onActionPrepared);
Hooks.on("pf1.rest", onRest);
Hooks.on("renderChatMessageHTML", onRenderChatMessage);

// Called for every class an application inherits from, so this works no matter how the system names its sheets
Hooks.on("renderApplicationV2", (app, html) => {
  const { applications } = pf1;
  if (app instanceof applications.ActionDialog) extendActionDialog(app, html);
  else if (app instanceof applications.actor.abstract.BaseCharacterSheetPF) extendActorSheet(app, html);
  else if (app.document instanceof Item) extendItemSheet(app, html);
});

Hooks.on("preCreateItem", (item) => {
  if (item.type !== "spellcasting" || item.pack || !item.actor || item.flags[MODULE_ID] || !setting("enableNew")) return;
  item.updateSource({
    "system.slots.auto": false,
    "system.spellPoints.enabled": true,
    [`${FLAG_PATH}.enabled`]: true,
    [`${FLAG_PATH}.pools`]: defaultPools(item.system.class),
  });
});

// Feats and class abilities can bring a special pool with them.
// One at a time, as several items created together would overwrite each other's pool.
let adding = Promise.resolve();
Hooks.on("createItem", (item, _options, userId) => {
  const preset = item.flags[MODULE_ID]?.pool;
  if (!preset || !item.actor || userId !== game.userId) return;

  const profiles = managedProfiles(item.actor);
  const classes = [...(item.system.associations?.classes ?? [])].map((c) => c.toLowerCase());
  const profile = profiles.find((p) => classes.includes(p.system.class)) ?? profiles[0];
  if (!profile) return;

  adding = adding.then(async () => {
    const { pools } = getConfig(profile);
    if (pools.some((p) => p.preset === preset)) return;
    await profile.update({ [`${FLAG_PATH}.pools`]: [...pools, createPool(preset)] });
  }).catch((err) => console.error(err));
});
