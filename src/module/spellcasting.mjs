// ============================================================
// Spellcasting checks — concentration and caster level checks as a request
// type ("spellcasting", keys "concentration" / "cl"). PF1 rolls both from a
// spellcasting profile, so an actor with several is asked which.
// ============================================================

export const SPELLCASTING_KEYS = ["concentration", "cl"];

/** Last profile picked per actor uuid, offered first next time. */
const lastProfile = new Map();

/** Display name of a spellcasting check. */
export function spellcastingName(key) {
  return game.i18n.localize(key === "cl" ? "RR.Spellcasting.CasterLevel" : "RR.Spellcasting.Concentration");
}

/** The actor's spellcasting profiles: `[[id, profile]]`. */
function profilesOf(actor) {
  return Object.entries(actor?.system?.spells ?? {});
}

/** The profile last used for this actor, or its only/first one. */
function preferredProfile(actor, profiles) {
  const remembered = lastProfile.get(actor.uuid);
  return profiles.some(([id]) => id === remembered) ? remembered : profiles[0]?.[0];
}

/**
 * The profile to roll from: the only one, or the caster's choice.
 *
 * @param {Actor} actor
 * @returns {Promise<object|null>} Null when there is none or the prompt was closed.
 */
async function pickProfile(actor) {
  const profiles = profilesOf(actor);
  if (!profiles.length) {
    ui.notifications.warn(game.i18n.format("RR.Spellcasting.NoBooks", { name: actor.name }));
    return null;
  }
  if (profiles.length === 1) return profiles[0][1];

  const preferred = preferredProfile(actor, profiles);
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.localize("RR.Spellcasting.PickTitle"), icon: "fa-solid fa-book" },
    content: `<p>${game.i18n.format("RR.Spellcasting.PickPrompt", { name: foundry.utils.escapeHTML(actor.name) })}</p>`,
    buttons: profiles.map(([id, profile]) => ({
      action: id,
      label: profile.getNearestDocument()?.name ?? id,
      default: id === preferred,
    })),
    rejectClose: false,
    close: () => null,
  });
  if (!choice) return null;
  lastProfile.set(actor.uuid, choice);
  return actor.system.spells[choice] ?? null;
}

/** Roll a spellcasting check, asking for the profile first when there are several. */
export async function rollSpellcasting(actor, key, options) {
  const profile = await pickProfile(actor);
  if (!profile) return null;
  return key === "cl" ? profile.rollCasterLevel(options) : profile.rollConcentration(options);
}

/** The highest modifier among the actor's profiles, for the natural-20 gate. */
export function bestModifier(actor, key) {
  const totals = profilesOf(actor)
    .map(([, profile]) => (key === "cl" ? profile.cl?.total : profile.concentration?.total))
    .filter((total) => Number.isFinite(total));
  return totals.length ? Math.max(...totals) : null;
}
