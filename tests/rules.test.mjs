import assert from "node:assert/strict";
import { test } from "node:test";
import { allocate, matchesTerms, spellCost } from "../modules/rules/cost.mjs";
import { abilityBonus, diminishedPenalty, splitPools } from "../modules/rules/points.mjs";
import { POINT_TABLES, computedPoints, lookup, matchTable, parseCustomTable } from "../modules/rules/tables.mjs";

const cost = (input) => spellCost(input).total;

test("printed tables cover 20 levels and never shrink", () => {
  for (const [id, table] of Object.entries(POINT_TABLES)) {
    assert.equal(table.length, 21, id);
    table.reduce((a, b) => (assert.ok(b >= a, id), b));
  }
  assert.equal(lookup(POINT_TABLES.magus, 7), 25);
  assert.equal(lookup(POINT_TABLES.cleric, 25), 186);
});

test("tables are matched by type of caster", () => {
  assert.equal(matchTable({ kind: "alchemy", type: "prepared", scale: "med" }), "alchemist");
  assert.equal(matchTable({ kind: "arcane", type: "prepared", scale: "med" }), "magus");
  assert.equal(matchTable({ kind: "divine", type: "spontaneous", scale: "high" }), "sorcerer");
  assert.equal(matchTable({ kind: "arcane", type: "spontaneous", scale: "low" }), null);
  assert.equal(matchTable({ kind: "arcane", type: "hybrid", scale: "high" }), null);
});

test("computed progression follows the wizard's printed values", () => {
  assert.equal(computedPoints("detailed", 1, [Infinity, 1], 3), 5);
  assert.equal(computedPoints("detailed", 3, [Infinity, 2, 1], 4), 11);
  assert.equal(computedPoints("detailed", 4, [Infinity, 3, 2], 4), 14);
  assert.equal(computedPoints("full", 4, [Infinity, 3, 2], 4), 16);
  assert.equal(computedPoints("simple", 4, [Infinity, 3, 2], 4), 13);
});

test("custom tables", () => {
  assert.deepEqual(parseCustomTable("1, 2;3"), [0, 1, 2, 3]);
  assert.equal(parseCustomTable("  "), null);
});

test("ability bonus: Eliana, Cha +5", () => {
  const eliana = { abilityMod: 5, casterLevel: 5, aptitude: false };
  assert.equal(abilityBonus({ ...eliana, maxSpellLevel: 2 }), 2);
  assert.equal(abilityBonus({ ...eliana, maxSpellLevel: 3 }), 3);
  assert.equal(abilityBonus({ ...eliana, maxSpellLevel: 2, aptitude: true }), 5);
  assert.equal(abilityBonus({ ...eliana, maxSpellLevel: 5, aptitude: true, casterLevel: 10 }), 10);
  assert.equal(abilityBonus({ ...eliana, abilityMod: -1, maxSpellLevel: 1, aptitude: true, casterLevel: 10 }), 0);
});

test("diminished spellcasting: 7th level skirnir", () => {
  assert.equal(lookup(POINT_TABLES.magus, 7) - diminishedPenalty(3), 16);
});

test("open and reserve pool", () => {
  assert.deepEqual(splitPools({ total: 20, openShare: 0.5 }), { open: 10, reserve: 10, max: 20 });
  assert.deepEqual(splitPools({ total: 5, openShare: 0.5 }), { open: 2, reserve: 3, max: 5 });
  assert.deepEqual(splitPools({ total: 50, openShare: 0.58 }), { open: 29, reserve: 21, max: 50 });
  assert.deepEqual(splitPools({ total: 20, openShare: 0.5, openBonus: 1.75, reserveBonus: 0.75 }),
    { open: 11, reserve: 10, max: 21 });
  assert.deepEqual(splitPools({ total: 21, openShare: 0.5, allOpenShare: 0.75 }), { open: 15, reserve: 0, max: 15 });
});

test("Davor's fireballs", () => {
  const fireball = { level: 3, dissonance: "prepared" };
  assert.deepEqual([0, 1, 2, 3].map((casts) => cost({ ...fireball, casts })), [4, 7, 10, 13]);
  assert.equal(cost({ ...fireball, casts: 3, metamagic: 2 }), 15);
  assert.deepEqual([0, 1].map((casts) => cost({ ...fireball, casts, opposed: true })), [8, 11]);
});

test("Xasha's charms", () => {
  assert.deepEqual([0, 1, 2].map((casts) => cost({ level: 3, casts, dissonance: "spontaneous" })), [4, 5, 6]);
  assert.equal(cost({ level: 1, metamagic: 1, dissonance: "spontaneous" }), 3);
  assert.equal(cost({ level: 1, metamagic: 1, casts: 2, dissonance: "spontaneous" }), 5);
});

test("focus, exemptions, reductions and cantrips", () => {
  assert.equal(cost({ level: 3, casts: 2, focus: "prepared" }), 6);
  assert.equal(cost({ level: 3, casts: 2, focus: "spontaneous", dissonance: "spontaneous" }), 4);
  assert.equal(cost({ level: 2, focus: "spontaneous", dissonance: "spontaneous", reduced: true }), 1);
  assert.equal(cost({ level: 5, casts: 4, dissonance: "none" }), 6);
  assert.equal(cost({ level: 0, casts: 9 }), 0);
  assert.equal(cost({ level: 0, reduced: true, adjust: 1 }), 0);
  assert.equal(cost({ level: 0, metamagic: 1 }), 2);
  assert.equal(cost({ level: 1, adjust: -5 }), 0);
  assert.equal(cost({ level: 4, casts: 3, custom: 2 }), 2);
});

test("names match whole words only", () => {
  assert.ok(matchesTerms("Cure Light Wounds, Mass", "cure"));
  assert.ok(matchesTerms("Mass Inflict Wounds", "cure, inflict"));
  assert.ok(!matchesTerms("Obscure Object", "cure"));
  assert.ok(!matchesTerms("Anything", ""));
});

test("allocation order", () => {
  const main = [{ id: "a", open: 2, reserve: 5 }, { id: "b", open: 1, reserve: 5 }];
  const plan = allocate(9, { extra: [{ id: "domain", available: 3 }], main });
  assert.deepEqual(plan.extra, { domain: 3 });
  assert.deepEqual(plan.main, { a: { open: 2, reserve: 3 }, b: { open: 1, reserve: 0 } });
  assert.deepEqual([plan.open, plan.reserve, plan.shortfall], [3, 3, 0]);
  assert.equal(allocate(20, { main }).shortfall, 7);
});

test("a bonded item pays for everything or nothing", () => {
  const sources = { extra: [{ id: "bonded", available: 4 }], main: [{ id: "a", open: 9, reserve: 9 }], exclusive: "bonded" };
  assert.deepEqual(allocate(4, sources).extra, { bonded: 4 });
  assert.equal(allocate(5, sources).shortfall, 1);
  assert.deepEqual(allocate(5, sources).main, {});
});
