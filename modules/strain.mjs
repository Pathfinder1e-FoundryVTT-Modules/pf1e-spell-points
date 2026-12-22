import { FEATURES, FLAG_PATH, MODULE_ID } from "./const.mjs";
import { evaluate, getConfig, hasFeature, managedProfiles } from "./profile.mjs";
import { setting } from "./settings.mjs";

const CONDITIONS = ["fatigued", "exhausted", "unconscious"];

const label = (condition) => pf1.registry.conditions.get(condition)?.name ?? condition;

function say(actor, content, flags) {
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content,
    ...(flags ? { flags: { [MODULE_ID]: flags } } : {}),
  });
}

async function addCondition(actor, condition) {
  // An object instead of `true` makes the system skip its immunity check
  await actor.setCondition(condition, setting("immunity") === "apply" ? {} : true);
  // The system only follows condition tracks for `true`
  const lesser = condition === "exhausted" ? "fatigued" : null;
  if (lesser && actor.statuses.has(condition) && actor.statuses.has(lesser)) await actor.setCondition(lesser, false);

  if (!actor.statuses.has(condition)) return false;
  const known = actor.flags[MODULE_ID]?.strain ?? [];
  await actor.update({ [`${FLAG_PATH}.strain`]: [...new Set([...known, condition])] });
  return true;
}

const nextCondition = (actor) => {
  if (actor.statuses.has("exhausted")) return "unconscious";
  return actor.statuses.has("fatigued") ? "exhausted" : "fatigued";
};

async function rollSave(actor, saveId, dc, bonus) {
  const result = await actor.rollSavingThrow(saveId, { skipDialog: true, dc, bonus: bonus || undefined });
  if (!result?.roll) return null;
  const natural = result.roll.d20?.total;
  if (natural === 20) return true;
  if (natural === 1) return false;
  return result.roll.total >= dc;
}

const saveBonus = (profile) => {
  const actor = profile.actor;
  return Math.floor(evaluate(getConfig(profile).saveBonus, profile.getRollData()))
    + (hasFeature(actor, FEATURES.resilience) ? 3 : 0);
};

/** Will save against fatigue for points spent from the reserve pool. */
export async function resolveStrain(profile, points) {
  const actor = profile.actor;
  const success = await rollSave(actor, "will", 10 + points, saveBonus(profile));
  if (success !== false) return success;

  const condition = nextCondition(actor);
  if (await addCondition(actor, condition)) {
    await say(actor, `<p>${game.i18n.format("PF1SP.Strain.Failed", { condition: label(condition) })}</p>`);
  }
  return false;
}

/** React to points spent from the reserve pool as the world is configured to. */
export async function handleStrain(profile, points) {
  const mode = setting("strain");
  if (points <= 0 || mode === "off") return;
  if (mode === "auto") return resolveStrain(profile, points);

  const dc = 10 + points;
  await say(profile.actor, `<p>${game.i18n.format("PF1SP.Strain.Prompt", { points })}</p>
    <button type="button" data-pf1sp-strain>${game.i18n.format("PF1SP.Strain.Roll", { dc })}</button>`,
  { strain: { profile: profile.uuid, points } });
}

/** Price of casting without enough points: fatigue, exhaustion, and a save against death. */
export async function handleOvercast(profile, shortfall) {
  const actor = profile.actor;
  // The plan was already committed, so this counts the current spell
  const count = getConfig(profile).overcasts;
  const condition = count === 1 ? "fatigued" : count === 2 ? "exhausted" : null;
  if (condition && !actor.statuses.has(condition) && !actor.statuses.has("exhausted")) await addCondition(actor, condition);

  const dc = 15 + shortfall + count;
  if (setting("strain") !== "auto") {
    return say(actor, `<p>${game.i18n.format("PF1SP.Overcast.Save", { dc })}</p>`);
  }
  if (await rollSave(actor, "fort", dc) === false) {
    await actor.setCondition("dead", true);
    await say(actor, `<p>${game.i18n.localize("PF1SP.Overcast.Death")}</p>`);
  }
}

export function onRenderChatMessage(message, html) {
  const button = html.querySelector("[data-pf1sp-strain]");
  const strain = message.flags[MODULE_ID]?.strain;
  if (!button || !strain) return;

  // Anyone can create a message with these flags, so its author has to own the character it affects
  const profile = fromUuidSync(strain.profile, { strict: false });
  const actor = profile?.actor;
  const valid = Number.isInteger(strain.points) && strain.points > 0
    && !!actor && managedProfiles(actor).includes(profile)
    && !!message.author && actor.testUserPermission(message.author, "OWNER");
  button.disabled = !!strain.done || !valid || !profile.isOwner;
  if (!valid) return;
  button.addEventListener("click", async () => {
    button.disabled = true;
    const result = await resolveStrain(profile, strain.points);
    if (result === null) button.disabled = false;
    else if (message.canUserModify(game.user, "update")) await message.update({ [`${FLAG_PATH}.strain.done`]: true });
  });
}

/** Fatigue from the reserve pool ends once the points are back. */
export async function onRest(actor, options) {
  const strain = actor.flags[MODULE_ID]?.strain;
  if (!options.restoreDailyUses || !strain?.length) return;
  if (managedProfiles(actor).some((p) => p.system.spellPoints.reserve.value < p.system.spellPoints.reserve.max)) return;

  await actor.setConditions(Object.fromEntries(CONDITIONS.filter((c) => strain.includes(c)).map((c) => [c, false])));
  await actor.update({ [`${FLAG_PATH}.strain`]: [] });
}
