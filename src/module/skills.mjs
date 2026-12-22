// ============================================================
// Skill names and lists, from the skill packs the world uses.
//
// PF1 caches those packs by full id ("perception", "knowledge.arcana") in
// pf1.utils.packs.skills. The cache is filled once, on first request, so
// anything that opens a window or validates an id waits for loadSkills().
// ============================================================

/** Parents with no roll of their own: a Knowledge check always names its field. */
const UNROLLABLE_PARENTS = new Set(["knowledge"]);

/** Fill PF1's skill cache. Instant once it is filled. */
export async function loadSkills() {
  return pf1.utils.packs.generateSkillCache();
}

/** Whether this world's skill packs define a skill. */
export function isKnownSkill(id) {
  return !!id && Object.hasOwn(pf1.utils.packs.skills ?? {}, id);
}

/**
 * A skill's display name: "Perception", "Knowledge (Arcana)". A parent skill
 * goes by its plain name, not PF1's "All Craft Skills".
 *
 * @param {string} id - Full skill id.
 * @param {Actor} [actor] - Names a skill only this actor has.
 * @returns {string}
 */
export function skillName(id, actor = null) {
  const skill = pf1.utils.packs.skills?.[id];
  if (skill) return (skill.grouping ? skill.fullName : skill.label) ?? id;
  return actor?.skills?.get(id)?.system?.fullName ?? id;
}

/**
 * Every skill a request can ask for, sorted by name. Skills from packs the
 * world does not use are left out unless `keep` names one.
 *
 * @param {string|null} [keep]
 * @returns {Record<string, string>} Full id → name.
 */
export function skillOptions(keep = null) {
  const options = Object.entries(pf1.utils.packs.skills ?? {})
    .filter(([id, skill]) => id === keep || (!skill.extra && !UNROLLABLE_PARENTS.has(id)))
    .map(([id]) => [id, skillName(id)]);
  // A skill no pack defines any more still shows as what it is.
  if (keep && !options.some(([id]) => id === keep)) options.push([keep, keep]);
  return Object.fromEntries(options.sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang)));
}

/** A Knowledge skill, for the rule that DC 10 or lower may be tried untrained. */
export function isKnowledge(id) {
  return id === "knowledge" || !!id?.startsWith("knowledge.");
}

/** Ability names by id. */
export function abilityOptions() {
  return Object.fromEntries(
    Object.entries(pf1.config.abilities).map(([id, label]) => [id, game.i18n.localize(label)])
  );
}

/** Saving throw names by id. */
export function saveOptions() {
  return Object.fromEntries(
    Object.entries(pf1.config.savingThrows).map(([id, save]) => [id, game.i18n.localize(save.label)])
  );
}
