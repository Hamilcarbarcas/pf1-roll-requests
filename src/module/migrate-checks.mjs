// ============================================================
// Moves action checks stored by the Foundry v13 versions of this module.
//
// They were kept on the item, keyed by action id, because PF1 v11 actions had
// no flags: flags["pf1-roll-requests"].checks[<actionId>]. Each entry now lives
// on its action, with a PF1 v12 skill id; an entry whose action is gone is
// dropped. Safe to run twice: a moved entry is gone from the old place.
// ============================================================

const MODULE_ID = "pf1-roll-requests";

export const CHECKS_MIGRATED_SETTING = "action-checks-migrated";

/** PF1 v11 skill id → v12 full id. */
const SKILL_IDS = {
  acr: "acrobatics", apr: "appraise", art: "artistry", blf: "bluff", clm: "climb", crf: "craft",
  dip: "diplomacy", dev: "disableDevice", dis: "disguise", esc: "escapeArtist", fly: "fly",
  han: "handleAnimal", hea: "heal", int: "intimidate", kar: "knowledge.arcana",
  kdu: "knowledge.dungeoneering", ken: "knowledge.engineering", kge: "knowledge.geography",
  khi: "knowledge.history", klo: "knowledge.local", kna: "knowledge.nature", kno: "knowledge.nobility",
  kpl: "knowledge.planes", kre: "knowledge.religion", lin: "linguistics", lor: "lore", per: "perception",
  prf: "perform", pro: "profession", rid: "ride", sen: "senseMotive", slt: "sleightOfHand",
  spl: "spellcraft", ste: "stealth", sur: "survival", swm: "swim", umd: "useMagicDevice",
};

/** One item's update, or null when it stores nothing in the old place. */
function itemUpdate(item) {
  const checks = item._source.flags?.[MODULE_ID]?.checks;
  if (!checks) return null;
  const update = { _id: item.id, [`flags.${MODULE_ID}.checks`]: _del };
  for (const [actionId, check] of Object.entries(checks)) {
    if (!check?.type || !item.actions?.get(actionId)) continue;
    const key = check.type === "skill" ? SKILL_IDS[check.key] ?? check.key : check.key;
    update[`system.actions.${actionId}.flags.${MODULE_ID}.check`] = { ...check, key };
  }
  return update;
}

/**
 * Move stored checks in the world, and optionally in unlocked compendiums.
 *
 * @param {object} [options]
 * @param {boolean} [options.dryRun=true] - Only report what would change.
 * @param {boolean} [options.packs=false] - Include every unlocked Item and Actor compendium.
 * @returns {Promise<object[]>} One row per changed document.
 */
export async function migrateActionChecks({ dryRun = true, packs = false } = {}) {
  if (!game.user.isGM) return [];
  const rows = [];

  const run = async (label, items, commit) => {
    const updates = [...items].map(itemUpdate).filter(Boolean);
    if (!updates.length) return;
    if (!dryRun) await commit(updates);
    rows.push({ document: label, items: updates.length });
  };
  const onActor = (label, actor, items = actor.items) =>
    run(label, items, (updates) => actor.updateEmbeddedDocuments("Item", updates));

  await run("World items", game.items, (updates) => Item.implementation.updateDocuments(updates));
  for (const actor of game.actors) await onActor(`Actor: ${actor.name}`, actor);
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (token.actorLink || !token.actor) continue;
      // Only the items the token stores itself; the rest are the world actor's.
      const own = new Set((token.delta?._source.items ?? []).map((i) => i._id));
      await onActor(`Token: ${token.name} (${scene.name})`, token.actor, token.actor.items.filter((i) => own.has(i.id)));
    }
  }

  if (packs) {
    for (const pack of game.packs) {
      if (pack.locked || !["Item", "Actor"].includes(pack.documentName)) continue;
      const docs = await pack.getDocuments();
      if (pack.documentName === "Item") {
        await run(`Compendium: ${pack.collection}`, docs,
          (updates) => Item.implementation.updateDocuments(updates, { pack: pack.collection }));
      } else {
        for (const actor of docs) await onActor(`Compendium: ${pack.collection} / ${actor.name}`, actor);
      }
    }
  }

  if (rows.length) console.table(rows);
  return rows;
}

/**
 * Migrate this world the first time the active GM loads it, after PF1's own
 * migration when that is still to run: it is what gives the actions their new shape.
 */
export async function migrateWorldOnce() {
  if (!game.users.activeGM?.isSelf || game.settings.get(MODULE_ID, CHECKS_MIGRATED_SETTING)) return;
  if (pf1.migrations.check().need) {
    await new Promise((resolve) => {
      const id = Hooks.on("pf1.migration.finished", ({ scope } = {}) => {
        if (scope !== "world") return;
        Hooks.off("pf1.migration.finished", id);
        resolve();
      });
    });
  }
  const rows = await migrateActionChecks({ dryRun: false });
  await game.settings.set(MODULE_ID, CHECKS_MIGRATED_SETTING, true);
  if (rows.length) console.log(`${MODULE_ID} | Moved stored action checks in ${rows.length} documents.`);
}
