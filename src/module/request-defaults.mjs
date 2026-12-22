// ============================================================
// Request defaults: the settings a request starts with when the GM picks a
// check, or one of its sub-options, in the request dialog.
//
// Keys: "<type>:<key>" for a check ("skill:perception"), and
// "<type>:<key>/<tag>" for one sub-option of it ("skill:perception/search").
// Sub-options are the provider's ids, so only single-pick types have them.
// Layers, lowest first: the check's stored defaults, PF1's base DC for the
// sub-action, the sub-option's stored defaults.
// ============================================================

import { isMultiple, normalizeTags } from "./sub-options.mjs";

const MODULE_ID = "pf1-roll-requests";

export const DEFAULTS_SETTING = "request-defaults";

/** Every field a default can set, in the order the dialog applies them. */
export const FIELDS = [
  "checkMode", "dc", "showDC", "rollMode", "flavor",
  "includeAid", "ignoreAidRequirement", "allowUnpassable",
];

export const CHECK_MODES = {
  single: "RR.Dialog.SingleCheck",
  selection: "RR.Dialog.SelectionCheck",
  token: "RR.Dialog.TokenCheck",
  multi: "RR.Dialog.MultiCheck",
  dmcheck: "RR.Dialog.DMCheck",
};

/** The dialog's roll mode options: "<rollMode>|<show|hidden>". */
export const ROLL_MODES = {
  "roll|hidden": "RR.Mode.PublicRollHidden",
  "roll|show": "RR.Mode.PublicRoll",
  "gmroll|show": "RR.Mode.PrivateGMRoll",
  "publicblind|hidden": "RR.Mode.BlindRollHidden",
  "publicblind|show": "RR.Mode.BlindRoll",
};

/** A field's value when first set on an entry with nothing to inherit. */
export const NEUTRAL = {
  checkMode: "multi",
  dc: "",
  showDC: false,
  rollMode: "roll|hidden",
  flavor: "",
  includeAid: true,
  ignoreAidRequirement: false,
  allowUnpassable: false,
};

const BOOLEAN_FIELDS = new Set(["showDC", "includeAid", "ignoreAidRequirement", "allowUnpassable"]);

export function registerDefaultsSetting() {
  game.settings.register(MODULE_ID, DEFAULTS_SETTING, {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
}

/** Stored defaults, entry key → overridden fields. */
export function storedDefaults() {
  return game.settings.get(MODULE_ID, DEFAULTS_SETTING) ?? {};
}

export function entryKey(type, key, tag = null) {
  return tag ? `${type}:${key}/${tag}` : `${type}:${key}`;
}

/** `{ type, key, tag }` from an entry key. */
export function parseEntryKey(entry) {
  const colon = entry.indexOf(":");
  const rest = entry.slice(colon + 1);
  const slash = rest.indexOf("/");
  return {
    type: entry.slice(0, colon),
    key: slash < 0 ? rest : rest.slice(0, slash),
    tag: slash < 0 ? null : rest.slice(slash + 1),
  };
}

/** Whether a request type has single-pick sub-options a default can be keyed on. */
export function takesSubDefaults(type) {
  return type !== "dice" && type !== "save" && !isMultiple(type);
}

/** The one sub-option a request was picked with, or null. */
function singleTag(request) {
  if (!takesSubDefaults(request.type)) return null;
  const tags = normalizeTags(request.tags);
  return tags.length === 1 ? tags[0] : null;
}

/** The entry key the dialog's selection resolves to; null when defaults do not apply. */
export function defaultsKeyOf(request) {
  if (!request?.type || !request.key || request.type === "dice") return null;
  return entryKey(request.type, request.key, singleTag(request));
}

/** PF1's registry entry behind a sub-option, if it is one. */
function subAction(type, key, tag) {
  const actions = pf1.registry.actions;
  if (type === "skill") return actions.skill?.getSkill(key)?.[tag] ?? null;
  if (type === "ability") return actions.ability?.getAbility(key)?.[tag] ?? null;
  if (type === "spellcasting" && key === "concentration") return actions.concentration?.get(tag) ?? null;
  return null;
}

/**
 * PF1's base DC for a sub-action: `{ dc }` when it is a fixed number, `{ formula }`
 * when it needs inputs (the DC then starts blank), or null.
 */
export function baseDC(type, key, tag) {
  const raw = subAction(type, key, tag)?.baseDC;
  const formula = raw == null ? "" : String(raw).trim();
  if (!formula) return null;
  if (!formula.includes("@")) {
    try {
      const roll = new Roll(formula);
      if (roll.isDeterministic) return { dc: roll.evaluateSync().total };
    } catch (_err) {
      // Not a formula Foundry can read: shown as written.
    }
  }
  return { formula };
}

/** "15[Base] + @sl[Spell Level] * 2" → "15 + Spell Level × 2". */
export function readableFormula(formula) {
  return String(formula)
    .replace(/@[\w.]+\[([^\]]+)\]/g, "$1")
    .replace(/(\d+)\[[^\]]+\]/g, "$1")
    .replace(/@([\w.]+)/g, "$1")
    .replace(/\s*\*\s*/g, " × ");
}

/** Only known fields, each of its own type; null when nothing is left. */
export function cleanEntry(values) {
  const out = {};
  for (const field of FIELDS) {
    if (!Object.hasOwn(values ?? {}, field)) continue;
    const value = values[field];
    if (field === "checkMode") {
      if (Object.hasOwn(CHECK_MODES, value)) out[field] = value;
    } else if (field === "rollMode") {
      if (Object.hasOwn(ROLL_MODES, value)) out[field] = value;
    } else if (field === "dc") {
      if (value === "" || value === null) out[field] = "";
      else if (Number.isFinite(Number(value))) out[field] = Number(value);
    } else if (field === "flavor") {
      out[field] = String(value ?? "");
    } else if (BOOLEAN_FIELDS.has(field)) {
      out[field] = !!value;
    }
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The layers below an entry: for a sub-option, its check's stored defaults and PF1's base
 * DC; nothing for a check.
 *
 * @returns {{ values: object, sources: object, formula: string|null }}
 *   `sources[field]`: "check" or "pf1".
 */
export function inheritedFor(type, key, tag, data = storedDefaults()) {
  const values = {};
  const sources = {};
  let formula = null;
  if (!tag) return { values, sources, formula };
  for (const [field, value] of Object.entries(cleanEntry(data[entryKey(type, key)]) ?? {})) {
    values[field] = value;
    sources[field] = "check";
  }
  const base = baseDC(type, key, tag);
  if (base) {
    values.dc = base.dc ?? "";
    sources.dc = "pf1";
    formula = base.formula ?? null;
  }
  return { values, sources, formula };
}

/**
 * The defaults for a request the dialog is about to show.
 *
 * @param {{type: string, key: string, tags?: string[]}} request
 * @returns {{ key: string, values: object, sources: object, formula: string|null }|null}
 *   `sources[field]`: "check", "pf1" or "sub". `formula`: PF1's base DC, when it needs inputs
 *   and nothing above it set a DC.
 */
export function resolveDefaults(request, data = storedDefaults()) {
  const key = defaultsKeyOf(request);
  if (!key) return null;
  const { type, key: checkKey, tag } = parseEntryKey(key);
  const { values, sources, formula } = inheritedFor(type, checkKey, tag, data);
  const own = cleanEntry(data[key]) ?? {};
  for (const [field, value] of Object.entries(own)) {
    values[field] = value;
    sources[field] = tag ? "sub" : "check";
  }
  return { key, values, sources, formula: sources.dc === "pf1" ? formula : null };
}
