import { MODULE_ID } from "./const.mjs";

const choices = (key, ids) => Object.fromEntries(ids.map((id) => [id, `PF1SP.Settings.${key}.Choices.${id}`]));

export function registerSettings() {
  const { BooleanField, NumberField, StringField } = foundry.data.fields;

  // Points change with these, so actors have to be prepared anew
  const refresh = () => {
    for (const actor of [...game.actors, ...Object.values(game.actors.tokens)]) {
      if (!actor?.itemTypes.spellcasting?.length) continue;
      actor.reset();
      actor.render(false);
    }
  };

  const add = (key, type) => game.settings.register(MODULE_ID, key, {
    name: `PF1SP.Settings.${key}.Name`,
    hint: `PF1SP.Settings.${key}.Hint`,
    scope: "world",
    config: true,
    type,
    onChange: refresh,
  });
  const select = (key, ids) => add(key, new StringField({ required: true, blank: false, initial: ids[0], choices: choices(key, ids) }));
  const toggle = (key, initial) => add(key, new BooleanField({ initial }));

  toggle("enableNew", false);
  select("progression", ["book", "detailed", "simple", "full"]);
  add("openShare", new NumberField({ required: true, nullable: false, integer: true, min: 0, max: 100, initial: 50 }));
  select("strain", ["auto", "prompt", "off"]);
  select("immunity", ["apply", "reduce", "ignore"]);
  toggle("blockTired", false);
  select("dissonance", ["book", "spontaneous", "none"]);
  add("focusReduction", new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 2 }));
  toggle("freeCantrips", false);
  toggle("attunement", true);
  toggle("autoPools", true);
  toggle("metamagicTime", true);
  toggle("recentLimit", false);
  select("reducedCasting", ["off", "all", "feat"]);
  toggle("overcasting", false);
}

export const setting = (key) => game.settings.get(MODULE_ID, key);
