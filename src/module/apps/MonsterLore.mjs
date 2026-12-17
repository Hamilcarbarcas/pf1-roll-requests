// ============================================================
// Pathfinder 1e Roll Requests — Monster Lore (ApplicationV2)
// ============================================================
//
// GM-only window: pick a monster's type, CR, and rarity, then fire a
// public multi-check Knowledge request via this module's createRequest API.
// The Knowledge skill is chosen from the monster type; the DC is the rarity
// base (5/10/15) + CR (minimum 1 for fractional CRs). A live "Questions
// earned" tally is shown on the card — 1 per passing check, +1 per full 5
// by which it beats the DC.
//
// Opened as a Quick Action from the Roll Request window (see roll-options.mjs).

import { creatureTags } from "../sub-options.mjs";
import { RollRequestChat } from "./RollRequestChat.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const MODULE_ID = "pf1-roll-requests";

/** Monster types → the Knowledge skill used to identify them. */
// `label` values are i18n keys, localized in _prepareContext at render time.
export const MONSTER_TYPES = [
  { key: "aberration",         label: "RR.ML.Type.aberration",         skill: "kdu" },
  { key: "animal",             label: "RR.ML.Type.animal",             skill: "kna" },
  { key: "construct",          label: "RR.ML.Type.construct",          skill: "kar" },
  { key: "dragon",             label: "RR.ML.Type.dragon",             skill: "kar" },
  { key: "fey",                label: "RR.ML.Type.fey",                skill: "kna" },
  { key: "humanoid",           label: "RR.ML.Type.humanoid",           skill: "klo" },
  { key: "magical-beast",      label: "RR.ML.Type.magical-beast",      skill: "kar" },
  { key: "monstrous-humanoid", label: "RR.ML.Type.monstrous-humanoid", skill: "kna" },
  { key: "ooze",               label: "RR.ML.Type.ooze",               skill: "kdu" },
  { key: "outsider",           label: "RR.ML.Type.outsider",           skill: "kpl" },
  { key: "plant",              label: "RR.ML.Type.plant",              skill: "kna" },
  { key: "undead",             label: "RR.ML.Type.undead",             skill: "kre" },
  { key: "vermin",             label: "RR.ML.Type.vermin",             skill: "kna" },
];

/** Rarity → DC base value. `label` values are i18n keys. */
export const RARITY = [
  { key: "common", label: "RR.ML.Rarity.common", base: 5 },
  { key: "normal", label: "RR.ML.Rarity.normal", base: 10 },
  { key: "rare",   label: "RR.ML.Rarity.rare",   base: 15 },
];

/** Challenge Rating options. Fractional CRs contribute 1 to the DC. */
export const CR_OPTIONS = [
  { value: 0.125, label: "1/8" },
  { value: 0.25,  label: "1/4" },
  { value: 0.5,   label: "1/2" },
  ...Array.from({ length: 30 }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
];

/** Resolve a PF1 skill key (e.g. "kna") to its localized display name. */
export function skillLabel(skillKey) {
  const label = pf1.config.skills?.[skillKey];
  if (!label) return skillKey;
  return typeof label === "string" ? label : game.i18n.localize(label);
}

/**
 * Map a PF1 creature-type key (camelCase, e.g. "magicalBeast") to the
 * kebab-case key used by MONSTER_TYPES (e.g. "magical-beast"). Returns null
 * if the type isn't one we recognize.
 */
export function pf1TypeToKey(pf1Key) {
  if (!pf1Key) return null;
  const kebab = pf1Key.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
  return MONSTER_TYPES.some(t => t.key === kebab) ? kebab : null;
}

/**
 * PF1 size keys in index order (matches pf1.config.sizeChart and the numeric
 * `system.traits.size.value`). Used to resolve a numeric size index to its key.
 */
const PF1_SIZE_KEYS = ["fine", "dim", "tiny", "sm", "med", "lg", "huge", "grg", "col"];

/**
 * Resolve PF1's `system.traits.size` to a short size key (e.g. "med", "lg").
 * In PF1 v11 this is an object: `.base` is the natural-size string key and
 * `.value` is a numeric index of the *current* (possibly buff-modified) size.
 * We prefer `.base` so it reflects the creature's natural size, not a
 * temporary Enlarge/Reduce. Falls back to the numeric index, then to a legacy
 * plain string. Returns null if unreadable.
 * @param {object|string|number|null} size
 * @returns {string|null}
 */
function resolveSizeKey(size) {
  if (size == null) return null;
  if (typeof size === "string") return size;            // legacy plain key
  if (typeof size === "number") return PF1_SIZE_KEYS[size] ?? null;
  if (typeof size === "object") {
    if (typeof size.base === "string" && size.base) return size.base;
    if (typeof size.value === "number") return PF1_SIZE_KEYS[size.value] ?? null;
    if (typeof size.value === "string" && size.value) return size.value;
  }
  return null;
}

/**
 * Read a PF1 actor's CR, primary creature type, and size.
 * `size` is the short PF1 size key (e.g. "med", "lg").
 * @param {Actor} actor
 * @returns {{ cr: number|null, typeKey: string|null, size: string|null }}
 */
export function readMonsterStats(actor) {
  let cr = null, typeKey = null;
  const crTotal = actor?.system?.details?.cr?.total;
  if (typeof crTotal === "number") cr = crTotal;

  const types = actor?.system?.traits?.creatureTypes?.standard;
  const primary = types && typeof types[Symbol.iterator] === "function" ? [...types][0] : null;
  typeKey = pf1TypeToKey(primary);

  const size = resolveSizeKey(actor?.system?.traits?.size);
  return { cr, typeKey, size };
}

export class MonsterLore extends HandlebarsApplicationMixin(ApplicationV2) {

  constructor(options = {}) {
    super(options);
    this.monsterType = "aberration";
    this.cr = 1;
    this.rarity = "normal";
    this.referenceActor = null;

    // Auto-populate CR & type from a single selected token on first open.
    this._initReferenceFromSelection();
  }

  static DEFAULT_OPTIONS = {
    id: "pf1-monster-lore",
    classes: ["pf1-monster-lore"],
    tag: "div",
    window: {
      title: "RR.ML.Window",
      icon: "fas fa-dragon",
      resizable: true,
      minimizable: true,
    },
    actions: {
      requestChecks: MonsterLore.#onRequestChecks,
      grabToken: MonsterLore.#onGrabToken,
      syncMonster: MonsterLore.#onSyncMonster,
      clearMonster: MonsterLore.#onClearMonster,
    },
    position: { width: 360 },
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/src/templates/monster-lore.hbs` },
  };

  // ---- Helpers ----

  _selectedType() {
    return MONSTER_TYPES.find(t => t.key === this.monsterType) ?? MONSTER_TYPES[0];
  }

  /** Pick up the currently selected token's actor (if exactly one). */
  _initReferenceFromSelection() {
    try {
      const controlled = canvas?.tokens?.controlled;
      if (controlled?.length === 1 && controlled[0]?.actor) {
        this._applyReferenceActor(controlled[0].actor, false);
      }
    } catch { /* canvas may not be ready */ }
  }

  /**
   * Set the reference actor and auto-populate CR & creature type. Rarity is
   * never on the actor, so it is left untouched.
   * @param {Actor} actor
   * @param {boolean} [render=true]
   */
  _applyReferenceActor(actor, render = true) {
    this.referenceActor = actor;
    if (actor) {
      const { cr, typeKey } = readMonsterStats(actor);
      if (cr != null) this.cr = cr;
      if (typeKey) this.monsterType = typeKey;
    }
    if (render) this.render();
  }

  /**
   * The creature the checks are about, in PF1 keys: the chosen type, plus the
   * reference monster's subtypes (standard and custom) when it is of that type. Sub-option providers
   * turn it into tags (SUB-OPTIONS-SPEC §11).
   */
  _creature() {
    const type = this.monsterType.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const actor = this.referenceActor;
    const sameType = actor && readMonsterStats(actor).typeKey === this.monsterType;
    // Custom subtypes too: a setting's own (Goliath, Dragonblood) are only there.
    const cs = actor?.system?.traits?.creatureSubtypes;
    const subtypes = sameType ? [...(cs?.standard ?? []), ...(cs?.custom ?? [])] : [];
    return { type, subtypes };
  }

  _skillName(skillKey) {
    return skillLabel(skillKey);
  }

  /** DC = rarity base + CR (fractional CRs count as 1). */
  _computeDC() {
    const base = RARITY.find(r => r.key === this.rarity)?.base ?? 10;
    const crTerm = this.cr < 1 ? 1 : this.cr;
    return base + crTerm;
  }

  // ---- Context ----

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const type = this._selectedType();
    context.types = MONSTER_TYPES.map(t => ({ ...t, label: game.i18n.localize(t.label), selected: t.key === this.monsterType }));
    context.rarities = RARITY.map(r => ({ ...r, label: game.i18n.localize(r.label), selected: r.key === this.rarity }));
    context.crOptions = CR_OPTIONS.map(c => ({ ...c, selected: c.value === this.cr }));
    context.skillName = this._skillName(type.skill);
    context.typeLabel = game.i18n.localize(type.label);
    context.dc = this._computeDC();

    // Reference monster (optional)
    const actor = this.referenceActor;
    context.hasReference = !!actor;
    context.monsterImg = actor ? (actor.img || "icons/svg/mystery-man.svg") : "";
    context.monsterName = actor ? (actor.name || game.i18n.localize("RR.ML.Unknown")) : "";
    context.crLabel = pf1.utils.CR.fromNumber(this.cr);
    return context;
  }

  // ---- Render: bind selectors (re-render to refresh skill + DC) ----

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    el.querySelector("#ml-type")?.addEventListener("change", (e) => {
      this.monsterType = e.currentTarget.value;
      this.render();
    });
    el.querySelector("#ml-cr")?.addEventListener("change", (e) => {
      this.cr = Number(e.currentTarget.value);
      this.render();
    });
    el.querySelector("#ml-rarity")?.addEventListener("change", (e) => {
      this.rarity = e.currentTarget.value;
      this.render();
    });

    // Drag-and-drop for the reference monster
    this._bindDropZone(el.querySelector(".ml-monster-drop-zone"));
    this._bindDropZone(el.querySelector(".ml-monster-display"));
  }

  /** Attach dragover / dragleave / drop handlers to a drop target. */
  _bindDropZone(zone) {
    if (!zone) return;
    zone.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "link";
      zone.classList.add("drag-hover");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("drag-hover"));
    zone.addEventListener("drop", (e) => this._onDropActor(e));
  }

  /** Handle an actor drop onto the reference monster zone. */
  async _onDropActor(event) {
    event.preventDefault();
    event.currentTarget?.classList?.remove("drag-hover");
    let data;
    try { data = JSON.parse(event.dataTransfer.getData("text/plain")); }
    catch { return; }
    if (data.type !== "Actor") return;

    const actor = await fromUuid(data.uuid);
    if (!actor) {
      ui.notifications.warn(game.i18n.localize("RR.ML.Notif.ResolveActor"));
      return;
    }
    this._applyReferenceActor(actor);
  }

  // ---- Actions ----

  static #onGrabToken() {
    const controlled = canvas?.tokens?.controlled;
    if (controlled?.length === 1 && controlled[0]?.actor) {
      this._applyReferenceActor(controlled[0].actor);
    } else if (controlled?.length > 1) {
      ui.notifications.warn(game.i18n.localize("RR.ML.Notif.SelectSingle"));
    } else {
      ui.notifications.info(game.i18n.localize("RR.ML.Notif.NoToken"));
    }
  }

  static #onSyncMonster() {
    if (this.referenceActor) this._applyReferenceActor(this.referenceActor);
  }

  static #onClearMonster() {
    this.referenceActor = null;
    this.render();
  }

  static async #onRequestChecks() {
    const api = game.pf1RollRequests;
    if (!api?.createRequest) {
      ui.notifications.error(game.i18n.localize("RR.ML.Notif.ApiUnavailable"));
      return;
    }
    const type = this._selectedType();
    const dc = this._computeDC();
    await api.createRequest({
      type: "skill",
      key: type.skill,
      // The type's identify bonuses apply; the cards don't name it.
      tags: creatureTags("skill", type.skill, this._creature()),
      hideTags: true,
      dc,
      mode: "multi",
      includeAid: false,
      rollMode: "roll",
      showDC: false,
      showResults: true,
      flavor: game.i18n.localize("RR.ML.Flavor"),
      summaryKey: MONSTER_LORE_SUMMARY_KEY,
    });
    ui.notifications.info(game.i18n.format("RR.ML.Notif.Requested", { skill: this._skillName(type.skill), dc }));
  }

  // ---- Lifecycle / Singleton ----

  static _instance = null;

  async _onClose(options) {
    await super._onClose(options);
    MonsterLore._instance = null;
  }

  static openWindow() {
    if (!game.user.isGM) {
      ui.notifications.warn(game.i18n.localize("RR.ML.Notif.GMOnly"));
      return;
    }
    if (!MonsterLore._instance) MonsterLore._instance = new MonsterLore();
    MonsterLore._instance.render(true);
  }
}

// ============================================================
// Summary formatter
//
// Renders the questions the party has earned: the total, then each roller
// who earned any with their own count and one line per question. Each
// passing knowledge check earns 1 question, +1 per full 5 by which it beats
// the DC. Recomputed from results on every roll (no accumulation).
//
// Questions and answers are kept on the card for the record, in
// flags.<MODULE_ID>.loreQA, keyed like rolledActors (the roller's token id):
//   loreQA[key] = [{ q, a }, ...]   (index = question number - 1)
// A player writes the questions of rollers they own, until the GM answers
// one; the GM writes both. Only a GM writes to the message, so a player's
// edit crosses the socket to the active GM (SocketHandler "loreEntry").
// ============================================================

/** Summary key shared between Monster Lore requests and its formatter. */
export const MONSTER_LORE_SUMMARY_KEY = "pf1-monster-lore";

/** Longest question or answer kept, in characters. */
const LORE_TEXT_MAX = 2000;

/** Questions a check total earns against a DC. */
export function questionsEarned(total, dc) {
  if (typeof total !== "number" || dc == null || total < dc) return 0;
  return 1 + Math.floor((total - dc) / 5);
}

/** How many question lines a roller's block shows: earned, or more if the GM added some. */
function loreSlotCount(entry, dc, qa) {
  return Math.max(questionsEarned(entry?.total, dc), qa?.length ?? 0);
}

/** @param {object} flags - The Monster Lore card's current flag state. */
export function monsterLoreSummary(flags) {
  const dc = flags.dc;
  if (dc == null) return "";
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
  const loreQA = flags.loreQA ?? {};
  let questions = 0;
  const blocks = [];
  for (const [key, r] of Object.entries(flags.rolledActors ?? {})) {
    const earned = questionsEarned(r.total, dc);
    questions += earned;
    const qa = loreQA[key] ?? [];
    const slots = loreSlotCount(r, dc, qa);
    if (!slots) continue;

    const lines = [];
    for (let i = 0; i < slots; i++) {
      const q = qa[i]?.q ?? "";
      const a = qa[i]?.a ?? "";
      const qHtml = q ? esc(q) : `<span class="ml-qa-empty">${game.i18n.localize("RR.ML.QA.NoQuestion")}</span>`;
      const aHtml = a ? `<div class="ml-qa-a">${esc(a)}</div>` : "";
      lines.push(`<li class="ml-qa-slot" data-index="${i}"${a ? ' data-answered="1"' : ""}>`
        + `<div class="ml-qa-q">${qHtml}</div>${aHtml}</li>`);
    }
    const addBtn = `<a class="ml-qa-add gm-only" title="${game.i18n.localize("RR.ML.QA.AddTitle")}"><i class="fas fa-plus"></i></a>`;
    blocks.push(`<div class="ml-qa-roller" data-key="${esc(key)}">`
      + `<div class="ml-qa-head"><img class="ml-qa-img" src="${esc(r.actorImg)}" />`
      + `<span class="ml-qa-name">${esc(r.actorName)}</span>`
      + `<span class="ml-qa-count" title="${game.i18n.localize("RR.ML.QA.CountTitle")}"><i class="fas fa-circle-question"></i> ${earned}</span>`
      + `${addBtn}</div>`
      + `<ol class="ml-qa-list">${lines.join("")}</ol></div>`);
  }
  const total = `<div class="ml-qa-total"><i class="fas fa-circle-question"></i> <strong>${game.i18n.localize("RR.ML.QuestionsEarned")}</strong> ${questions}</div>`;
  return blocks.length ? `${total}<div class="ml-qa">${blocks.join("")}</div>` : total;
}

// ============================================================
// Questions and answers on the card
// ============================================================

/** The actor behind a roller's result: its token on the viewed scene, else the world actor. */
function rollerActor(entry) {
  return canvas?.scene?.tokens?.get(entry?.tokenId)?.actor ?? game.actors.get(entry?.actorId) ?? null;
}

/**
 * Make a rendered Monster Lore card's question lines clickable for whoever may
 * edit them. Called from renderChatMessageHTML after the card's own binding.
 *
 * @param {ChatMessage} message
 * @param {HTMLElement|jQuery} html
 */
export function bindLoreCard(message, html) {
  const flags = message.flags?.[MODULE_ID];
  if (flags?.summaryKey !== MONSTER_LORE_SUMMARY_KEY) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  for (const roller of root?.querySelectorAll?.(".ml-qa-roller") ?? []) {
    const key = roller.dataset.key;
    const entry = flags.rolledActors?.[key];
    if (!entry) continue;
    const owns = game.user.isGM || !!rollerActor(entry)?.isOwner;
    for (const slot of roller.querySelectorAll(".ml-qa-slot")) {
      // A player's question stands once the GM has answered it.
      if (!game.user.isGM && (!owns || slot.dataset.answered)) continue;
      slot.classList.add("ml-qa-editable");
      slot.addEventListener("click", () => editLoreEntry(message, key, Number(slot.dataset.index)));
    }
    if (game.user.isGM) {
      const add = roller.querySelector(".ml-qa-add");
      const next = roller.querySelectorAll(".ml-qa-slot").length;
      add?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        editLoreEntry(message, key, next);
      });
    }
  }
}

/**
 * Open the edit dialog for one question line and save what comes back.
 * The GM gets the question and the answer; a player only the question.
 */
async function editLoreEntry(message, key, index) {
  const flags = message.flags?.[MODULE_ID] ?? {};
  const entry = flags.rolledActors?.[key];
  if (!entry) return;
  const current = flags.loreQA?.[key]?.[index] ?? {};
  const isGM = game.user.isGM;
  const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

  const answerField = isGM
    ? `<div class="form-group stacked"><label>${game.i18n.localize("RR.ML.QA.Answer")}</label>`
      + `<textarea name="answer" rows="4">${esc(current.a)}</textarea></div>`
    : "";
  const content = `<div class="ml-qa-dialog">`
    + `<div class="form-group stacked"><label>${game.i18n.localize("RR.ML.QA.Question")}</label>`
    + `<textarea name="question" rows="3" autofocus>${esc(current.q)}</textarea></div>`
    + `${answerField}</div>`;

  const result = await foundry.applications.api.DialogV2.prompt({
    window: { title: game.i18n.format("RR.ML.QA.DialogTitle", { name: entry.actorName, n: index + 1 }) },
    position: { width: 420 },
    content,
    ok: {
      label: game.i18n.localize("RR.ML.QA.Save"),
      callback: (_event, button) => ({
        question: button.form.elements.question.value,
        answer: button.form.elements.answer?.value,
      }),
    },
    rejectClose: false,
  });
  if (!result) return;

  const edit = { question: result.question };
  if (isGM) edit.answer = result.answer;

  if (isGM) {
    await applyLoreEntry(message, key, index, edit, game.user);
    return;
  }
  if (!game.users.activeGM) {
    ui.notifications.warn(game.i18n.localize("RR.ML.QA.NoGM"));
    return;
  }
  game.socket.emit(`module.${MODULE_ID}`, {
    action: "loreEntry", messageId: message.id, key, index, edit, userId: game.user.id,
  });
}

/**
 * Write one question line to the card, GM-side, inside the message's update
 * queue. Checks the editing user's rights against freshly committed flags:
 * a player may only set the question of a roller they own, and not once it
 * is answered.
 *
 * @param {ChatMessage} message
 * @param {string} key - The roller's key in rolledActors.
 * @param {number} index - Question number - 1.
 * @param {{question?: string, answer?: string}} edit
 * @param {User} user - Who made the edit.
 * @returns {Promise<boolean>} Whether it was written.
 */
export async function applyLoreEntry(message, key, index, edit, user) {
  return RollRequestChat._queued(message, async () => {
    const flags = message.flags?.[MODULE_ID];
    const reject = (reason) => {
      console.warn(`${MODULE_ID} | Monster Lore: discarded ${user?.name}'s question edit on message ${message.id}: ${reason}.`);
      return false;
    };
    if (flags?.summaryKey !== MONSTER_LORE_SUMMARY_KEY) return reject("not a Monster Lore card");
    const entry = flags.rolledActors?.[key];
    if (!entry) return reject("no such roller");

    const qaAll = foundry.utils.deepClone(flags.loreQA ?? {});
    const qa = qaAll[key] ?? [];
    const slots = loreSlotCount(entry, flags.dc, qa);
    // The GM may add a line past the earned count; nobody may skip ahead.
    const limit = user?.isGM ? slots + 1 : slots;
    if (!Number.isInteger(index) || index < 0 || index >= limit) return reject("no such question");

    const line = { q: "", a: "", ...qa[index] };
    const clip = (s) => String(s ?? "").trim().slice(0, LORE_TEXT_MAX);
    if (user?.isGM) {
      if (edit.question !== undefined) line.q = clip(edit.question);
      if (edit.answer !== undefined) line.a = clip(edit.answer);
    } else {
      const actor = rollerActor(entry);
      if (!actor?.testUserPermission(user, "OWNER")) return reject("not the roller's owner");
      if (line.a) return reject("question already answered");
      line.q = clip(edit.question);
    }

    for (let i = qa.length; i < index; i++) qa[i] = { q: "", a: "" };
    qa[index] = line;
    // Lines left blank at the end drop off, so a GM-added line can be removed
    // again by clearing it.
    while (qa.length && !qa.at(-1).q && !qa.at(-1).a) qa.pop();
    qaAll[key] = qa;

    const updatedFlags = { ...foundry.utils.deepClone(flags), loreQA: qaAll };
    await message.update({
      [`flags.${MODULE_ID}.loreQA.${key}`]: qa,
      content: await RollRequestChat._rebuildCardContent(updatedFlags),
    });
    return true;
  });
}
