// ============================================================
// Sub-options — a check's use or categories, supplied by a provider
// (SUB-OPTIONS-SPEC.md). This module owns no vocabulary: it stores, shows and
// passes on string ids that a registered provider defines.
// ============================================================

const MODULE_ID = "pf1-roll-requests";

/** type → provider */
const providers = new Map();

/**
 * Register a provider (SUB-OPTIONS-SPEC §2).
 *
 * @param {object} provider
 * @param {string} provider.id
 * @param {string[]} provider.types - Request types it serves ("save", "skill", "ability").
 * @param {(type: string, key: string) => Array<{id: string, label: string, group?: string}>} provider.options
 * @param {(type: string) => boolean} [provider.multiple]
 * @param {(type: string, key: string) => string[]} [provider.common]
 * @param {(type: string, key: string, current: string[], details?: {locked?: string[], title?: string}) => Promise<string[]|null>} [provider.pick]
 *   `details.locked`: ids the caller's own data gives, shown fixed and left out of the result (§13).
 * @param {(type: string, key: string, ids: string[], details: {hidden: boolean}) => object} provider.rollOptions
 *   `hidden`: the request keeps its tags off the cards (§11), so the roll should too.
 * @param {(message: ChatMessage) => string[]} [provider.forMessage]
 * @param {(type: string, key: string, creature: {type: string|null, subtypes: string[]}) => string[]} [provider.forCreature]
 *   Ids for a check about a creature: PF1 creature type and subtype keys (§11).
 * @param {(type: string, key: string, roll: Roll) => string[]} [provider.notes] - Notes the roll's
 *   tags produced, for the request card (the roll's own card is never posted).
 * @param {(type: string, key: string, ids: string[], actor: Actor) => boolean} [provider.allowsUntrained]
 *   Whether the actor may roll this trained-only check without ranks, for these ids (§12).
 */
export function registerSubOptions(provider) {
  if (!provider?.id || !Array.isArray(provider.types) || typeof provider.options !== "function") {
    console.error(`${MODULE_ID} | registerSubOptions: a provider needs id, types and options().`);
    return;
  }
  for (const type of provider.types) {
    const prior = providers.get(type);
    if (prior && prior.id !== provider.id) {
      console.warn(`${MODULE_ID} | sub-options for "${type}" from "${prior.id}" replaced by "${provider.id}".`);
    }
    providers.set(type, provider);
  }
}

export function unregisterSubOptions(id) {
  for (const [type, provider] of providers) if (provider.id === id) providers.delete(type);
}

function call(type, fn, fallback, ...args) {
  const provider = providers.get(type);
  if (typeof provider?.[fn] !== "function") return fallback;
  try {
    return provider[fn](...args) ?? fallback;
  } catch (err) {
    console.error(`${MODULE_ID} | sub-options provider "${provider.id}" failed in ${fn}():`, err);
    return fallback;
  }
}

/** Sub-options for one check; [] when there are none. */
export function subOptionsFor(type, key) {
  return call(type, "options", [], type, key);
}

export function isMultiple(type) {
  return !!call(type, "multiple", false, type);
}

export function commonFor(type, key) {
  return call(type, "common", null, type, key);
}

export function canPick(type) {
  return typeof providers.get(type)?.pick === "function";
}

/** The provider's full selector; resolves to ids, or null when dismissed. */
export async function pickMore(type, key, current, details = {}) {
  try {
    return (await call(type, "pick", null, type, key, current, details)) ?? null;
  } catch (err) {
    console.error(`${MODULE_ID} | sub-options pick failed:`, err);
    return null;
  }
}

/** Unique string ids. */
export function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.filter((t) => typeof t === "string" && t))];
}

/** Labels for a check's tags, provider names where known. */
export function tagLabels(check) {
  const tags = normalizeTags(check?.tags);
  if (!tags.length) return [];
  const known = new Map(subOptionsFor(check.type, check.key).map((o) => [o.id, o.label]));
  return tags.map((t) => known.get(t) ?? t);
}

/** "Acrobatics (Jump)", "Will (against Fear, Poison)". */
export function displayName(check) {
  const name = check?.name ?? "";
  if (check?.hideTags) return name;
  const labels = tagLabels(check);
  if (!labels.length) return name;
  return check.type === "save"
    ? game.i18n.format("RR.SubOptions.SaveName", { name, tags: labels.join(", ") })
    : game.i18n.format("RR.SubOptions.CheckName", { name, tags: labels.join(", ") });
}

/** Roll options for a check's tags, merged into rollSkill / rollSavingThrow options. */
export function rollOptionsFor(check) {
  const tags = normalizeTags(check?.tags);
  if (!tags.length) return {};
  return call(check.type, "rollOptions", {}, check.type, check.key, tags, { hidden: !!check.hideTags });
}

/** Ids for a check about a creature (§11); [] without a provider that knows creatures. */
export function creatureTags(type, key, creature) {
  return normalizeTags(call(type, "forCreature", [], type, key, creature));
}

/** Notes a provider attached to a rolled check (§6). */
export function providerNotes(check, roll) {
  if (!check?.type || !roll) return [];
  const notes = call(check.type, "notes", [], check.type, check.key, roll);
  return Array.isArray(notes) ? notes.filter((n) => typeof n === "string" && n) : [];
}

/** Whether the provider lifts the trained-only gate for this actor's check (§12). */
export function untrainedAllowed(check, actor) {
  if (!check?.type || !actor) return false;
  return call(check.type, "allowsUntrained", false, check.type, check.key, normalizeTags(check.tags), actor) === true;
}

/**
 * Card flag naming a card's save tags, for a card built by another module with no action to
 * carry them: `flags.pf1-roll-requests.saveTags = [ids]` (§13).
 */
export const CARD_FLAG = "saveTags";

/** Tags a source card implies for a save request: the provider's reading plus the card flag (§7, §13). */
export function messageTags(message) {
  const carded = normalizeTags(message?.flags?.[MODULE_ID]?.[CARD_FLAG]);
  return normalizeTags([...call("save", "forMessage", [], message), ...carded]);
}

/** Whether a provider serves this request type. */
export const hasProvider = (type) => providers.has(type);

/**
 * The sub-options surface other modules author against (§13): labels for stored ids, the
 * provider's selector, and the roll options a direct roll needs. Everything is a no-op without
 * a provider, so a caller can show its row only when `available` says so.
 */
export const publicApi = Object.freeze({
  CARD_FLAG,
  available: (type = "save") => hasProvider(type),
  canPick: (type = "save") => canPick(type),
  labels: (type, key, ids) => tagLabels({ type, key, tags: ids }),
  pick: (type, key, current, details) => pickMore(type, key, normalizeTags(current), details),
  rollOptions: (type, key, ids) => rollOptionsFor({ type, key, tags: ids }),
});
