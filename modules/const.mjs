export const MODULE_ID = "pf1e-spell-points";

export const FLAG_PATH = `flags.${MODULE_ID}`;

export const template = (name) => `modules/${MODULE_ID}/templates/${name}.hbs`;

/** Values of `flags.pf1e-spell-points.feature` on items this module reacts to. */
export const FEATURES = Object.freeze({
  aptitude: "eldritchAptitude",
  blending: "eldritchBlending",
  extraPoints: "extraSpellPoints",
  resilience: "mysticResilience",
  metamastery: "metamastery",
  reducedCasting: "reducedCasting",
  ringOfWizardry: "ringOfWizardry",
  pearlOfPower: "pearlOfPower",
});
