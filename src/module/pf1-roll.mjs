// ============================================================
// The one place that asks PF1 for a roll.
// ============================================================

import { skillName } from "./skills.mjs";
import { rollSpellcasting } from "./spellcasting.mjs";

const MODULE_ID = "pf1-roll-requests";

/** Every note PF1 put on a check message, as text, in card order. */
export function messageNotes(message) {
  return Object.values(message?.system?.notes ?? {}).flat().map((note) => note?.text).filter(Boolean);
}

/**
 * Whether an actor can make a check at all. Not every actor has every skill,
 * and vehicles, traps and haunts have no ability checks.
 */
function canRoll(actor, { type, key }) {
  if (type === "skill") return !!actor.getSkillInfo?.(key);
  if (type === "save") return typeof actor.system.rollSave === "function";
  if (type === "ability") return typeof actor.system.rollAbility === "function";
  return true;
}

/**
 * Roll a check through PF1.
 *
 * @param {Actor} actor
 * @param {{type: string, key: string, name?: string}} check - Any type but "dice".
 * @param {object} options - PF1 roll options.
 * @param {object} [context]
 * @param {boolean} [context.quiet] - Log a check the actor lacks instead of warning, for bulk rolls.
 * @returns {Promise<{roll: Roll, notes: string[]}|null>} Null when canceled or not possible.
 */
export async function rollCheck(actor, check, options, { quiet = false } = {}) {
  const { type, key } = check;
  if (!canRoll(actor, check)) {
    const name = check.name || (type === "skill" ? skillName(key) : key);
    const text = game.i18n.format("RR.Notif.NoSuchCheck", { name: actor.name, check: name });
    if (quiet) console.warn(`${MODULE_ID} | ${text}`);
    else ui.notifications.warn(text);
    return null;
  }

  let result = null;
  if (type === "skill") result = await actor.rollSkill(key, options);
  else if (type === "save") result = await actor.system.rollSave(key, options);
  else if (type === "ability") result = await actor.system.rollAbility(key, options);
  else if (type === "spellcasting") result = await rollSpellcasting(actor, key, options);

  if (!result?.roll) return null;
  return { roll: result.roll, notes: messageNotes(result.message) };
}
