# Pathfinder 1e - Spell Points

A Foundry VTT module for the Pathfinder 1e system. It replaces spell slots with the spell points of the
[Houserule Handbooks: Spellpoints Compilation](https://www.drivethrurpg.com/en/product/105022/houserule-handbooks-spellpoints)
by Rogue Genius Games. Half of a character's points can be spent freely. The other half is a reserve, and spending from
it takes a Will save against fatigue.

![The attack dialog of Fireball, with fields for metamagic and a bonded item pool, and a cost of 4 points](docs/images/attack-dialog.png)

The interface is available in English and German. The compendiums are in English.

## Installation

You need Foundry VTT 14.370 or later, the Pathfinder 1e system 12.1 or later, and the libWrapper module.

1. On Foundry's setup screen, open the Add-on Modules tab and click Install Module.
2. Paste this address into the Manifest URL field and click Install:

   ```
   https://github.com/Pathfinder1e-FoundryVTT-Modules/pf1e-spell-points/releases/latest/download/module.json
   ```

3. Open your world as a GM. In the Settings sidebar, open Module Management and enable Pathfinder 1e - Spell Points and
   libWrapper.

To install a specific version, use the address of the `module.json` file attached to that version on the
[releases page](https://github.com/Pathfinder1e-FoundryVTT-Modules/pf1e-spell-points/releases).

## Quick guide

1. Open a character's spellcasting item, such as the one a wizard gets with the class.
2. Under Spell Points, check "Use handbook spell points". This turns off the spell slots of that item.
3. Cast a spell from the character's Spells tab. The attack dialog shows what it costs and which pool pays for it.

To do this for all spellcasting added from now on, enable "Use for new spellcasting" in the module's settings.

![The Spell Points section of a wizard's spellcasting item](docs/images/spellcasting-item.png)

### What a spell costs

A spell costs 1 point plus its level. Casting the same spell again costs more, which the handbook calls eldritch
dissonance: each earlier casting adds the spell's level for prepared spellcasters and 1 point for spontaneous ones.
Metamagic adds the spell levels it would normally add. The chat card lists what the cost consists of: a 9th level
wizard's second Fireball of the day costs 7 points, "Base 4, Dissonance +3".

### The reserve pool

The open pool is spent before the reserve. If a spell needs points from the reserve, the character makes a Will save
with a DC of 10 plus the points taken from it. Failing makes them fatigued, then exhausted, then unconscious. The module
rolls the save and applies the condition, or puts a button in chat if you prefer that.

### Special pools

Domains, arcane schools, bonded items and some feats and favored class bonuses have pools of their own, which never
cause fatigue. Add them in the spellcasting item, or drop the feat or ability from the compendium onto the character.
Pools that depend on a situation, such as a ranger's favored enemy, have a checkbox on the Spells tab.

### Resting

Resting restores all pools and removes dissonance. Each prepared cantrip keeps 1 point from being restored, and can be
cast freely in return. The "Free cantrips" setting turns this off.

### Spending points on other things

The hand icon next to the pools on the Spells tab spends points on feats such as Eldritch Strike. The arrow icon removes
dissonance, for example when a magus uses Spell Recall.

## Compendiums

The Spell Points folder has 27 feats, 30 class abilities and favored class bonuses, 13 magic items, 2 spells and a
journal with a summary of the rules. Some of them only work after you enter a value yourself. Their instructions, on the
item's sheet, say which one and where.

## Optional rules

These are off until you enable them in the module's settings:

- Overcasting: cast without enough points, at the risk of death.
- Reduced caster level: cast at half caster level for 1 point less.
- Recent casting limit: points spent in the last 8 hours don't come back when resting. This uses the world clock.

The settings also change the size of the open pool, how points per level are calculated, how dissonance works and what
happens to creatures immune to fatigue. Most of these can be changed for a single spellcasting item too.

## Known pitfalls

- "Points per level" uses the tables of the handbook. Classes without a table get calculated ones, and a spellcasting
  item can have a table or formula of its own.
- With the standard rule, undead and other creatures immune to fatigue get fatigued by the reserve pool anyway. Change
  "Immunity to fatigue" if you don't want that.
- The Caster Level Offset field in the attack dialog does nothing in version 12.1 of the system. This is a bug in the
  system.
- A spell point cost entered on a spell replaces its base cost and its dissonance.

## Updating from version 1

1. Make a backup of your world.
2. Update Foundry, the Pathfinder 1e system and this module, but don't open the world yet.
3. Check on the setup screen that this module has version 2.0.0 or later. Then open the world as a GM.

The order matters because the system converts spellbooks to spellcasting items when the world is first opened with its
version 12. Foundry disables version 1 of this module during the upgrade. If version 2 is not installed by then, extra
points, Eldritch Aptitude and free cantrips are lost, and you need the backup to get them back.

Characters keep their spell points and these options. The castings of each spell and the Eldritch Focus checkbox are
lost either way, so check Eldritch Focus again.

Version 1 gave more points than the handbook at most levels, and fatigued characters could not cast with less than half
of their points. To get this back, set "Points per level" to "Calculated, 100% (module version 1)" and enable "Tired
characters can not use the reserve".

## Formulas

`@castCount` is the number of times a spell was cast since the last rest. Use it in the spell point cost of a spell.
`@maxSpellLevel` is the highest spell level a class can cast. Use it in the formulas of a spellcasting item.

## API

`game.modules.get("pf1e-spell-points").api` has the functions below. `profile` is an item of the type `spellcasting`.

- `spendPoints(profile, points, { pools, reason, key })` spends points on something other than a spell.
- `spendDialog(profile)` asks what to spend points on.
- `resetDissonance(profile, { spell, level, maxLevel })` removes dissonance. Without a filter, it removes all of it.
- `setCastCount(spell, number)` sets how often a spell was cast.
- `planCast(spell, options)` returns the cost of a spell and the points that would pay for it.
- `getConfig(profile)` returns the options of a spellcasting item.
- `isManaged(profile)` returns whether it uses this module's spell points.
- `createPool(preset)` returns the data of a new special pool.

## Development

Clone the repository into the `Data/modules` directory of your Foundry user data, or link it there. The folder must be
named `pf1e-spell-points`. Foundry loads the scripts, styles and templates directly, so changes to them only need a
reload.

The compendiums are JSON files in `src/packs`. Run `npm install` once, then `npm run packs` to compile them into
`packs`. Close the world first, because Foundry locks the files of open compendiums.

`npm test` runs the tests of the rules in `modules/rules`. The code that touches the system's internals is in
`modules/models.mjs`, `modules/action-use.mjs` and `modules/sheets.mjs`.

`npm run build` compiles the compendiums and creates the release package in `dist`, with scripts and styles bundled and
minified. To release a version, publish a GitHub release with a tag such as `v1.2.3`. A workflow then runs the tests,
builds the package with that version number and attaches `module.json` and `module.zip` to the release.

## License

The code is licensed under the [GNU AGPL 3.0](LICENSE). The contents of the compendiums are Open Game Content under the
[Open Game License](OGL.txt).

## AI disclaimer

AI was used in this project to help with coding, release automation and documentation.
