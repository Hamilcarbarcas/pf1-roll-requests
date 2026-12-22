// ============================================================
// Pathfinder 1e Roll Requests — House Rules (SUBJECT-SPEC.md §8)
//
// One world setting gates every non-RAW rule in the module. Callers ask here
// rather than reading the setting, so each rule lives in one place.
// ============================================================

const MODULE_ID = "pf1-roll-requests";

export const HOUSE_RULES_SETTING = "house-rules";

/** @returns {boolean} */
export function houseRulesOn() {
  try {
    return game.settings.get(MODULE_ID, HOUSE_RULES_SETTING) === true;
  } catch {
    return false;
  }
}

/**
 * The bonus an Aid Another result grants: +2 on a 10 or better, and with House
 * Rules on, +1 more per full 5 over 10.
 *
 * @param {number} total
 * @returns {number} 0 on a failed aid.
 */
export function aidBonusFor(total) {
  if (!(total >= 10)) return 0;
  return 2 + (houseRulesOn() ? Math.floor((total - 10) / 5) : 0);
}

/**
 * The DC to identify a spell as it is being cast: 15 + spell level, and with
 * House Rules on, +5 for each of the verbal and somatic components it lacks.
 *
 * @param {object} spell
 * @param {number} spell.level
 * @param {boolean} [spell.verbal=true]
 * @param {boolean} [spell.somatic=true]
 * @returns {number}
 */
export function spellcraftDC({ level, verbal = true, somatic = true } = {}) {
  let dc = 15 + (Number(level) || 0);
  if (houseRulesOn()) {
    if (!verbal) dc += 5;
    if (!somatic) dc += 5;
  }
  return dc;
}
