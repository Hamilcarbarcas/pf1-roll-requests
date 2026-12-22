// ============================================================
// Reveal: lift a request card's player-facing restrictions after
// the fact – roll totals, pass/fail, and the DC.
// ============================================================

import { RollRequestChat } from "./apps/RollRequestChat.mjs";

const MODULE_ID = "pf1-roll-requests";

/** Every part `reveal` accepts, in menu order. */
export const REVEAL_PARTS = ["rolls", "results", "dc"];

/** The whole card plus every embed slot on a message, as `[slot, state]`; whole card is slot null. */
function requestsOn(message) {
  const flags = message?.flags?.[MODULE_ID];
  if (!flags) return [];
  const out = [];
  if (flags.request) out.push([null, flags]);
  for (const [slot, state] of Object.entries(flags.embeds ?? {})) {
    if (state?.request) out.push([slot, state]);
  }
  // A targets-only list rolls nothing, so it has nothing to reveal.
  return out.filter(([, state]) => !state.targetsOnly);
}

/**
 * Whether a whole card is hidden from players by its whisper. Read from the
 * message rather than `rollMode`: core's own Reveal/Conceal entries change the
 * whisper without touching the flags.
 */
function isPrivate(message, slot) {
  return !slot && (message.whisper?.length > 0 || message.blind);
}

/**
 * What one request currently hides from players.
 *
 * @param {ChatMessage} message
 * @param {string|null} slot
 * @param {object} state
 * @returns {{rolls: boolean, results: boolean, dc: boolean}}
 */
function hiddenParts(message, slot, state) {
  const priv = isPrivate(message, slot);
  const hasDC = state.dc != null;
  // Pass/fail covers the check marks, the opposed verdict, and summaries.
  const hasVerdict = hasDC || !!state.opposed || !!state.summaryKey;
  const saveDCObscured = !!state.isSaveRequest && !state.dcRevealed
    && game.settings.get("pf1", "obscureSaveDCs");
  return {
    rolls: priv || state.rollMode === "publicblind",
    results: hasVerdict && (priv || !state.showResults),
    dc: hasDC && (priv || !state.showDC || saveDCObscured),
  };
}

/**
 * Which parts are hidden on at least one request on the message.
 *
 * @param {ChatMessage|string} message
 * @returns {{rolls: boolean, results: boolean, dc: boolean}}
 */
export function revealable(message) {
  const msg = message?.id ? message : game.messages.get(message);
  const out = { rolls: false, results: false, dc: false };
  if (!msg) return out;
  for (const [slot, state] of requestsOn(msg)) {
    const hidden = hiddenParts(msg, slot, state);
    for (const part of REVEAL_PARTS) out[part] ||= hidden[part];
  }
  return out;
}

/**
 * Reveal parts of every request on a message to players.
 *
 * A whispered whole card is made public. Anything not being revealed is then
 * set hidden explicitly: on a whispered card `showResults` / `showDC` may be on
 * (they meant nothing to players there) and would otherwise leak with it.
 *
 * @param {ChatMessage|string} message
 * @param {string|string[]} [parts="all"] - "all", or any of "rolls", "results", "dc".
 * @returns {Promise<ChatMessage|undefined>}
 */
export async function reveal(message, parts = "all") {
  if (!game.user.isGM) {
    ui.notifications.warn(game.i18n.localize("RR.Notif.GMOnly"));
    return;
  }
  const msg = message?.id ? message : game.messages.get(message);
  if (!msg) return;

  const want = new Set(parts === "all" ? REVEAL_PARTS : [parts].flat());
  if (![...want].some(p => REVEAL_PARTS.includes(p))) return msg;

  await RollRequestChat._queued(msg, async () => {
    const update = {};
    for (const [slot, state] of requestsOn(msg)) {
      const priv = isPrivate(msg, slot);
      const changes = {};

      if (want.has("rolls")) {
        if (state.rollMode !== "roll") changes.rollMode = "roll";
      } else if (priv && state.rollMode !== "publicblind") {
        changes.rollMode = "publicblind";
      }

      if (want.has("results")) {
        if (!state.showResults) changes.showResults = true;
      } else if (priv && state.showResults) {
        changes.showResults = false;
      }

      if (want.has("dc") && state.dc != null) {
        if (!state.showDC) changes.showDC = true;
        if (state.isSaveRequest && !state.dcRevealed) changes.dcRevealed = true;
      } else if (priv && state.showDC) {
        changes.showDC = false;
      }

      if (!Object.keys(changes).length) continue;
      for (const [key, value] of Object.entries(changes)) {
        update[RollRequestChat._statePath(slot, key)] = value;
      }
      if (!slot) update.content = await RollRequestChat._rebuildCardContent({ ...state, ...changes });
      if (priv) {
        update.whisper = [];
        update.blind = false;
      }
    }
    if (Object.keys(update).length) await msg.update(update);
  });
  return msg;
}

/** Context-menu entries for request cards. GM only. */
export function revealContextOptions() {
  const forLi = (li) => game.messages.get(li?.dataset?.messageId);
  const entry = (label, icon, parts, condition) => ({
    label,
    icon: `<i class="fas ${icon}"></i>`,
    visible: (li) => {
      if (!game.user.isGM) return false;
      const msg = forLi(li);
      return !!msg && condition(revealable(msg));
    },
    onClick: (_event, li) => {
      const msg = forLi(li);
      if (msg) reveal(msg, parts);
    },
  });
  const count = (r) => REVEAL_PARTS.filter(p => r[p]).length;
  return [
    entry("RR.Reveal.Rolls", "fa-dice-d20", ["rolls"], r => r.rolls),
    entry("RR.Reveal.Results", "fa-check-double", ["results"], r => r.results),
    entry("RR.Reveal.DC", "fa-bullseye", ["dc"], r => r.dc),
    // Only when it would do more than a single entry already does.
    entry("RR.Reveal.All", "fa-eye", "all", r => count(r) > 1),
  ];
}
