// ============================================================
// Pathfinder 1e Roll Requests — Roll Request Dialog (ApplicationV2)
// ============================================================

import { getQuickActions } from "../roll-options.mjs";
import { attachSubOptions, refreshSubLines, tileName } from "./SubOptionFlyout.mjs";
import { SPELLCASTING_KEYS, spellcastingName } from "../spellcasting.mjs";
import { normalizeSubject, takesSubject } from "../subject.mjs";
import { abilityOptions, loadSkills, saveOptions, skillOptions } from "../skills.mjs";
import { FIELDS, defaultsKeyOf, readableFormula, resolveDefaults } from "../request-defaults.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { renderTemplate } = foundry.applications.handlebars;

const MODULE_ID = "pf1-roll-requests";

export class RollRequestDialog extends HandlebarsApplicationMixin(ApplicationV2) {

  static _lastSettings = null;

  constructor(options = {}) {
    super(options);
    const s = RollRequestDialog._lastSettings;
    this.checkMode = s?.checkMode ?? "multi";
    this.dc = s?.dc ?? "";
    this.showDC = s?.showDC ?? false;
    this.showResults = s?.showResults ?? false;
    this.rollMode = s?.rollMode ?? "roll";
    this.flavor = s?.flavor ?? "";
    this.includeAid = s?.includeAid ?? true;
    this.ignoreAidRequirement = s?.ignoreAidRequirement ?? false;
    this.allowUnpassable = s?.allowUnpassable ?? false;
    this.promptRecipients = s?.promptRecipients ?? false;
    this.selectedRequest = s?.selectedRequest ?? null;
    this.targetedActors = s?.targetedActors ?? [];
    // Roll mode remembered when DM Check forces Private GM Roll, restored when
    // the GM switches back to any other check mode within this dialog session.
    this._rollModeBeforeDM = null;

    // A seeded open (game.pf1RollRequests.openDialog) layers caller-supplied fields
    // over the remembered ones, so an unseeded call behaves exactly as before.
    const seed = options.seed;
    if (seed) {
      for (const key of RollRequestDialog.SEEDABLE) {
        if (seed[key] !== undefined) this[key] = seed[key];
      }
    }

    // The token Perception / Spellcraft is measured against (SUBJECT-SPEC §6).
    // Never remembered between opens: it names a token in one moment.
    this.subject = normalizeSubject(seed?.subject);

    // Request defaults: field → the GM's own value it replaced, in the order applied.
    this._defaulted = new Map();
    this._defaultSources = {};
    this._dcFormula = null;
    // A seeded open keeps the caller's fields; otherwise the first render applies the
    // remembered selection's defaults.
    this._defaultsKey = seed ? defaultsKeyOf(this.selectedRequest) : undefined;
  }

  /** Fields `openDialog` may pre-fill. Mirrors what the constructor assigns. */
  static SEEDABLE = [
    "checkMode", "dc", "showDC", "showResults", "rollMode", "flavor",
    "includeAid", "ignoreAidRequirement", "allowUnpassable", "promptRecipients",
    "selectedRequest", "targetedActors",
  ];

  /**
   * Open the dialog, optionally pre-filled.
   *
   * Note the shape of `targetedActors` differs by mode, because the card does:
   * Selection Check keys rows by **actor** id, while DM and Token Check read the
   * canvas selection at submit time and key by token id. Seeding a Selection Check
   * therefore passes actor ids.
   *
   *   RollRequestDialog.open({ checkMode: "selection",
   *                            targetedActors: [{ id: actor.id, name: actor.name, img: actor.img }] });
   */
  static open(seed = {}) {
    return new RollRequestDialog({ seed }).render({ force: true });
  }

  _saveSettings() {
    RollRequestDialog._lastSettings = {
      checkMode: this.checkMode,
      dc: this.dc,
      showDC: this.showDC,
      showResults: this.showResults,
      rollMode: this.rollMode,
      flavor: this.flavor,
      includeAid: this.includeAid,
      ignoreAidRequirement: this.ignoreAidRequirement,
      allowUnpassable: this.allowUnpassable,
      promptRecipients: this.promptRecipients,
      selectedRequest: this.selectedRequest,
      targetedActors: [...this.targetedActors],
    };
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    // A marquee drag fires controlToken once per token, so coalesce the burst.
    this._onControlToken = foundry.utils.debounce(() => {
      if (this.checkMode === "dmcheck" || this.checkMode === "token") this._refreshTokenPreview();
    }, 50);
    Hooks.on("controlToken", this._onControlToken);
  }

  async _onClose(options) {
    if (this._onControlToken) Hooks.off("controlToken", this._onControlToken);
    // Remember the GM's own values, not the ones a default filled in.
    this._revertDefaults();
    this._saveSettings();
    return super._onClose(options);
  }

  // ---- AppV2 Configuration ----

  static DEFAULT_OPTIONS = {
    id: "pf1-roll-request-dialog",
    tag: "form",
    classes: ["pf1-roll-requests", "roll-request-dialog"],
    window: {
      title: "RR.Window.Dialog",
      resizable: false,
    },
    actions: {
      selectOption: RollRequestDialog.#onSelectOption,
      requestRoll: RollRequestDialog.#onRequestRoll,
      quickAction: RollRequestDialog.#onQuickAction,
      chooseSubject: RollRequestDialog.#onChooseSubject,
      clearSubject: RollRequestDialog.#onClearSubject,
    },
    position: { width: 700 },
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/src/templates/roll-request-dialog.html` },
    footer: { template: "templates/generic/form-footer.hbs" },
  };

  // ---- Context ----

  async _prepareContext(options) {
    await loadSkills();
    return super._prepareContext(options);
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    switch (partId) {
      case "body":
        return this._prepareBodyContext(context);
      case "footer":
        context.buttons = [
          {
            type: "button",
            icon: "fas fa-dice-d20",
            label: "RR.Common.RequestRoll",
            action: "requestRoll",
          },
        ];
        return context;
    }
    return context;
  }

  _prepareBodyContext(context) {
    // Build the request option groups
    const abilities = abilityOptions();
    const saves = saveOptions();
    const skills = skillOptions();

    const dice = {
      d4: "d4", d6: "d6", d8: "d8", d10: "d10", d12: "d12", d20: "d20",
    };

    const allGroups = [
      { id: "ability", text: game.i18n.localize("RR.Category.Ability"), groups: abilities },
      { id: "save", text: game.i18n.localize("RR.Category.Save"), groups: saves },
      { id: "skill", text: game.i18n.localize("RR.Category.Skill"), groups: skills },
      {
        id: "spellcasting",
        text: game.i18n.localize("RR.Category.Spellcasting"),
        groups: Object.fromEntries(SPELLCASTING_KEYS.map(k => [k, spellcastingName(k)])),
      },
      { id: "dice", text: game.i18n.localize("RR.Category.Dice"), groups: dice },
    ];

    // Quick Actions — execute immediately (built-in) or invoke a mod callback.
    const excludedQuick = new Set(game.settings.get(MODULE_ID, "excluded-quick-actions") ?? []);
    const quickItems = getQuickActions()
      .filter(qa => !excludedQuick.has(qa.key))
      .map(qa => ({ key: qa.key, label: game.i18n.localize(qa.label), icon: qa.icon ?? "fa-bolt" }));
    if (quickItems.length > 0) {
      allGroups.push({ id: "quick", text: game.i18n.localize("RR.Category.Quick"), isQuickAction: true, items: quickItems });
    }

    // Hide any categories disabled in the Roll Options config.
    const excludedCats = new Set(game.settings.get(MODULE_ID, "excluded-categories") ?? []);
    const optionGroups = allGroups.filter(g => !excludedCats.has(g.id));

    // Build the "Prompt Actors" list from two sources, deduped by actor id.
    const targetedSet = new Set(this.targetedActors.map(a => a.id));
    const promptActors = this._getPromptActors(targetedSet);

    // Read-only preview of the canvas selection, occupying the same slot as the
    // Prompt Actors list for the two check modes that read the canvas.
    const isDMCheck = this.checkMode === "dmcheck";

    return foundry.utils.mergeObject(context, {
      checkMode: this.checkMode,
      dc: this.dc,
      showDC: this.showDC,
      showResults: this.showResults,
      rollMode: this.rollMode,
      rollModeOption: this._getRollModeOption(),
      flavor: this.flavor,
      includeAid: this.includeAid,
      ignoreAidRequirement: this.ignoreAidRequirement,
      allowUnpassable: this.allowUnpassable,
      promptRecipients: this.promptRecipients,
      optionGroups,
      selectedRequest: this.selectedRequest,
      showSubject: takesSubject(this.selectedRequest),
      promptActors,
      showTokenPreview: isDMCheck || this.checkMode === "token",
      tokenPreview: RollRequestDialog.getSelectedTokenTargets({ npcOnly: isDMCheck }),
      tokenPreviewLabel: game.i18n.localize(isDMCheck ? "RR.Dialog.DMTargets" : "RR.Dialog.TokenTargets"),
      tokenPreviewEmpty: game.i18n.localize(isDMCheck ? "RR.Common.NoNPCTokensSelected" : "RR.Common.NoTokensSelected"),
    });
  }

  /**
   * Rebuild the canvas-selection preview in place.
   *
   * Called on every canvas selection change and on every check-mode switch, so
   * the list always names the tokens the request would actually go to. Patches
   * the DOM rather than re-rendering, because the DC and flavor inputs only
   * write back on blur and a re-render would discard whatever is being typed.
   */
  _refreshTokenPreview() {
    const list = this.element?.querySelector(".arr-token-preview-list");
    if (!list) return;

    const isDMCheck = this.checkMode === "dmcheck";
    const label = this.element.querySelector(".arr-token-preview-label");
    if (label) label.textContent = game.i18n.localize(isDMCheck ? "RR.Dialog.DMTargets" : "RR.Dialog.TokenTargets");

    const targets = RollRequestDialog.getSelectedTokenTargets({ npcOnly: isDMCheck });
    if (targets.length === 0) {
      const empty = document.createElement("span");
      empty.className = "arr-no-actors-msg";
      empty.textContent = game.i18n.localize(isDMCheck ? "RR.Common.NoNPCTokensSelected" : "RR.Common.NoTokensSelected");
      list.replaceChildren(empty);
      return;
    }

    list.replaceChildren(...targets.map(target => {
      const row = document.createElement("div");
      row.className = "arr-token-preview-row flexrow";

      const img = document.createElement("img");
      img.className = "arr-actor-check-img";
      img.src = target.img;
      img.alt = target.name;

      const name = document.createElement("span");
      name.className = "arr-actor-check-name";
      name.textContent = target.name;

      row.append(img, name);
      return row;
    }));
  }

  /**
   * Build the list of actors offered in Selection Check mode.
   *
   * Two sources, merged and deduped by actor id (configured PCs win):
   *   1. "assigned" — each non-GM user's configured character (always shown).
   *   2. "npc"      — NPC-type actors with a player owner that have a *linked*
   *                   token on the currently-viewed scene and are not blacklisted.
   *
   * @param {Set<string>} targetedSet - Actor ids currently checked, for restoring state.
   * @returns {Array<{id: string, name: string, img: string, source: string, checked: boolean}>}
   */
  _getPromptActors(targetedSet) {
    const rows = new Map();

    // Source 1: configured player characters (includes offline players).
    for (const user of game.users) {
      if (user.isGM || !user.character) continue;
      const c = user.character;
      if (rows.has(c.id)) continue;
      rows.set(c.id, { id: c.id, name: c.name, img: c.img, source: "assigned", checked: targetedSet.has(c.id) });
    }

    // Source 2: player-owned, linked NPCs with a token on the current scene.
    const blacklist = new Set(game.settings.get(MODULE_ID, "npc-blacklist") ?? []);
    const sceneActorIds = new Set(
      (canvas.scene?.tokens ?? [])
        .filter(t => t.actorLink && t.actorId)
        .map(t => t.actorId)
    );
    for (const id of sceneActorIds) {
      if (rows.has(id) || blacklist.has(id)) continue;
      const actor = game.actors.get(id);
      if (!actor || actor.type !== "npc" || !actor.hasPlayerOwner) continue;
      rows.set(id, { id, name: actor.name, img: actor.img, source: "npc", checked: targetedSet.has(id) });
    }

    // Configured PCs first, then NPCs; alphabetical within each group.
    return [...rows.values()].sort((a, b) => {
      if (a.source !== b.source) return a.source === "assigned" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  /**
   * Add an actor to the persistent blacklist so it no longer appears as a
   * player-owned NPC option, then refresh the dialog.
   *
   * @param {string} actorId
   */
  async _excludeActor(actorId) {
    const list = new Set(game.settings.get(MODULE_ID, "npc-blacklist") ?? []);
    list.add(actorId);
    await game.settings.set(MODULE_ID, "npc-blacklist", [...list]);
    // Drop it from the current selection if it was checked.
    this.targetedActors = this.targetedActors.filter(a => a.id !== actorId);
    const actor = game.actors.get(actorId);
    ui.notifications.info(game.i18n.format("RR.Notif.ActorExcluded", { name: actor?.name ?? game.i18n.localize("RR.ActorPlaceholder") }));
    this.render();
  }

  /** Context-menu entries for right-clicking a player-owned NPC row. */
  _getActorContextOptions() {
    return [
      {
        label: "RR.Dialog.ExcludeFromList",
        icon: '<i class="fa-solid fa-eye-slash"></i>',
        onClick: (_event, target) => {
          const actorId = target.dataset.actorId;
          if (actorId) this._excludeActor(actorId);
        },
      },
    ];
  }

  // ---- Quick Actions ----

  static async #onQuickAction(event, target) {
    const action = getQuickActions().find(a => a.key === target.dataset.key);
    if (!action) return;

    let selectedActors = null;
    if (action.promptActors) {
      const ids = await this._promptActorSelection(game.i18n.localize(action.label));
      if (ids === null) return; // cancelled / no eligible actors
      if (ids.length === 0) {
        ui.notifications.warn(game.i18n.localize("RR.Notif.SelectAtLeastOne"));
        return;
      }
      selectedActors = ids
        .map(id => game.actors.get(id))
        .filter(Boolean)
        .map(a => ({ id: a.id, name: a.name, img: a.img }));
    } else if (action.useSelectedTokens) {
      // Whatever is selected on the canvas, exactly as Token Check mode takes it.
      selectedActors = RollRequestDialog.getSelectedTokenTargets();
      if (selectedActors.length === 0) {
        ui.notifications.warn(game.i18n.localize("RR.Notif.SelectTokens"));
        return;
      }
    } else if (action.allActors) {
      // Pass every eligible actor without prompting.
      selectedActors = this._getPromptActors(new Set())
        .map(a => ({ id: a.id, name: a.name, img: a.img }));
    }

    // Optional DC / flavor popup. Asked once the targets are known, so a click
    // with nothing selected fails before the GM has typed anything into it.
    let promptedOptions = null;
    if (action.promptOptions) {
      promptedOptions = await this._promptQuickOptions(game.i18n.localize(action.label));
      if (!promptedOptions) return; // Cancelled
    }

    // External (mod-provided) quick action: invoke its callback.
    if (typeof action.callback === "function") {
      try {
        await action.callback({ app: this, actors: selectedActors, options: promptedOptions, event });
      } catch (err) {
        console.error(`pf1-roll-requests | Quick action '${action.key}' threw:`, err);
        ui.notifications.error(game.i18n.format("RR.Notif.QuickActionFailed", { label: game.i18n.localize(action.label) }));
      }
      if (action.closeOnUse) this.close();
      return;
    }

    // Built-in declarative quick action.
    this._executeQuickAction(action, selectedActors ?? [], promptedOptions);
  }

  /**
   * The tokens currently selected on the canvas, as targeted-card entries.
   *
   * Keyed by *token* id rather than actor id so several unlinked copies of one
   * actor each get their own row and result; the actor is resolved at roll time
   * from `tokenUUID`.
   *
   * @param {object} [options]
   * @param {boolean} [options.npcOnly=false] - Only NPC-type actors (DM Check).
   * @returns {Array<{id: string, name: string, img: string, tokenUUID: string}>}
   */
  static getSelectedTokenTargets({ npcOnly = false } = {}) {
    return (canvas.tokens?.controlled ?? [])
      .filter(t => t.actor && (!npcOnly || t.actor.type === "npc"))
      .map(t => ({
        id: t.id,
        name: t.name ?? t.actor.name,
        img: t.actor.img,
        tokenUUID: t.document.uuid,
      }));
  }

  /**
   * Ask for a DC and flavor text before a quick action fires. Both fields are
   * optional — confirming an empty form is the same as never having been asked.
   *
   * @param {string} label - The quick action's label (for the title).
   * @returns {Promise<{dc: number|null, flavor: string}|null>} Null if cancelled.
   */
  async _promptQuickOptions(label) {
    const content = await renderTemplate(
      `modules/${MODULE_ID}/src/templates/quick-options.html`,
      { label }
    );

    const result = await foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.format("RR.Dialog.QuickOptionsTitle", { label }), icon: "fa-solid fa-sliders" },
      classes: ["pf1-roll-requests"],
      position: { width: 340 },
      content,
      buttons: [
        {
          action: "ok",
          label: game.i18n.localize("RR.Common.OK"),
          icon: "fas fa-dice-d20",
          default: true,
          callback: (_event, _button, dialog) => {
            const root = dialog.element;
            const raw = (root.querySelector("#arr-quick-dc")?.value ?? "").trim();
            const dc = raw === "" ? null : Number(raw);
            return {
              dc: Number.isFinite(dc) ? dc : null,
              flavor: (root.querySelector("#arr-quick-flavor")?.value ?? "").trim(),
            };
          },
        },
        { action: "cancel", label: game.i18n.localize("RR.Common.Cancel"), icon: "fas fa-times" },
      ],
      rejectClose: false,
    });

    return (result && typeof result === "object") ? result : null;
  }

  /**
   * Public helper for external quick actions: the actors eligible for the
   * Prompt Actors / Quick Action picker (configured PCs + player-owned NPCs
   * with a linked token on the current scene), minus blacklisted ones.
   *
   * @returns {Array<{id: string, name: string, img: string, source: string}>}
   */
  getEligibleActors() {
    return this._getPromptActors(new Set())
      .map(a => ({ id: a.id, name: a.name, img: a.img, source: a.source }));
  }

  /**
   * Show a popup to pick which actors a quick action prompts. Uses the same
   * actor list as the main Prompt Actors checklist, all unchecked by default,
   * with Select All / Select None shortcuts.
   *
   * @param {string} label - The quick action's label (for the title).
   * @returns {Promise<string[]|null>} Selected actor ids, or null if cancelled.
   */
  async _promptActorSelection(label) {
    const actors = this._getPromptActors(new Set());
    if (actors.length === 0) {
      ui.notifications.warn(game.i18n.localize("RR.Notif.NoEligibleActors"));
      return null;
    }

    const content = await renderTemplate(
      `modules/${MODULE_ID}/src/templates/quick-actor-select.html`,
      { label, actors }
    );

    const result = await foundry.applications.api.DialogV2.wait({
      window: { title: game.i18n.format("RR.Dialog.SelectActorsTitle", { label }), icon: "fa-solid fa-eye" },
      classes: ["pf1-roll-requests"],
      position: { width: 320 },
      content,
      buttons: [
        {
          action: "prompt",
          label: game.i18n.localize("RR.Common.Prompt"),
          icon: "fas fa-dice-d20",
          default: true,
          callback: (_event, _button, dialog) => {
            const root = dialog.element;
            return [...root.querySelectorAll(".arr-actor-checkbox:checked")].map(cb => cb.dataset.actorId);
          },
        },
        { action: "cancel", label: game.i18n.localize("RR.Common.Cancel"), icon: "fas fa-times" },
      ],
      render: (_event, dialog) => {
        // Select All / Select None shortcuts under the list.
        dialog.element.querySelectorAll(".arr-bulk-select").forEach(button => {
          button.addEventListener("click", () => {
            const checked = button.dataset.select === "all";
            dialog.element.querySelectorAll(".arr-actor-checkbox").forEach(cb => { cb.checked = checked; });
          });
        });
      },
      rejectClose: false,
    });

    return Array.isArray(result) ? result : null;
  }

  /**
   * Fire a quick action's pre-configured roll request, bypassing the left panel.
   *
   * @param {QuickAction} action
   * @param {Array<{id: string, name: string, img: string}>} selectedActors
   * @param {{dc: number|null, flavor: string}|null} [prompted] - Values from the
   *   DC/flavor popup, when the action asked for one. Blank fields fall back to
   *   the baked-in config.
   */
  _executeQuickAction(action, selectedActors, prompted = null) {
    const cfg = action.config;
    const isTargeted = cfg.mode === "targeted";

    const requestData = {
      mode: cfg.mode,
      dc: prompted?.dc ?? cfg.dc,
      showDC: cfg.showDC,
      showResults: cfg.showResults,
      rollMode: cfg.rollMode,
      flavor: prompted?.flavor ?? "",
      includeAid: cfg.includeAid,
      // Token-derived cards get their own check-kind tag, as Token Check does.
      isTokenCheck: action.useSelectedTokens ?? false,
      ignoreAidRequirement: cfg.ignoreAidRequirement ?? false,
      allowUnpassable: cfg.allowUnpassable ?? false,
      request: { ...action.request, name: game.i18n.localize(action.request.name) },
      rolledActors: {},
      aidResults: {},
      aidTotal: 0,
      targetedActors: isTargeted ? selectedActors : [],
      actorResults: {},
      actorAidResults: {},
      usedActorIds: [],
    };

    import("./RollRequestChat.mjs").then(({ RollRequestChat }) => {
      RollRequestChat.createChatCard(requestData);
    });

    this.close();
  }

  // ---- Compute compound roll mode option value ----

  _getRollModeOption() {
    if (this.rollMode === "roll" || this.rollMode === "gmroll" || this.rollMode === "publicblind") {
      return this.showResults ? `${this.rollMode}|show` : `${this.rollMode}|hidden`;
    }
    return this.rollMode; // blindroll
  }

  /** Reflect the current rollMode/showResults onto the roll-mode <select>. */
  _applyRollModeToSelect() {
    const sel = this.element?.querySelector("#arr-rollmode");
    if (sel) sel.value = this._getRollModeOption();
  }

  // ---- After Render — bind form listeners ----

  async _onRender(context, options) {
    await super._onRender(context, options);

    const el = this.element;

    // Skill uses and save categories on the check tiles (SUB-OPTIONS-SPEC §4).
    attachSubOptions(this);

    // Prompt Actors and the canvas preview share the same slot; which one is
    // shown depends on checkMode.
    // Check mode radios.
    el.querySelectorAll('input[name="checkMode"]').forEach(radio => {
      radio.addEventListener("change", (e) => {
        this._ownEdit("checkMode");
        this._setCheckMode(e.currentTarget.value);
      });
    });

    // A field the GM edits is the GM's own value from then on.
    el.querySelector("#arr-dc")?.addEventListener("change", (e) => {
      this._ownEdit("dc");
      this.dc = e.currentTarget.value;
    });
    el.querySelector("#arr-show-dc")?.addEventListener("change", (e) => {
      this._ownEdit("showDC");
      this.showDC = e.currentTarget.checked;
    });
    el.querySelector("#arr-rollmode")?.addEventListener("change", (e) => {
      this._ownEdit("rollMode");
      this._setField("rollMode", e.currentTarget.value);
    });
    el.querySelector("#arr-flavor")?.addEventListener("change", (e) => {
      this._ownEdit("flavor");
      this.flavor = e.currentTarget.value;
    });
    el.querySelector("#arr-allow-unpassable")?.addEventListener("change", (e) => {
      this._ownEdit("allowUnpassable");
      this.allowUnpassable = e.currentTarget.checked;
    });
    el.querySelector("#arr-include-aid")?.addEventListener("change", (e) => {
      this._ownEdit("includeAid");
      this.includeAid = e.currentTarget.checked;
      this._syncAidCheckbox();
    });
    el.querySelector("#arr-ignore-aid-req")?.addEventListener("change", (e) => {
      this._ownEdit("ignoreAidRequirement");
      this.ignoreAidRequirement = e.currentTarget.checked;
    });
    el.querySelector("#arr-prompt-recipients")?.addEventListener("change", (e) => { this.promptRecipients = e.currentTarget.checked; });

    // Actor checkboxes
    el.querySelectorAll(".arr-actor-checkbox").forEach(cb => {
      cb.addEventListener("change", (e) => {
        const actorId = e.currentTarget.dataset.actorId;
        if (e.currentTarget.checked) {
          if (!this.targetedActors.find(a => a.id === actorId)) {
            const actor = game.actors.get(actorId);
            if (actor) this.targetedActors.push({ id: actorId, name: actor.name, img: actor.img });
          }
        } else {
          this.targetedActors = this.targetedActors.filter(a => a.id !== actorId);
        }
      });
    });

    // Right-click a player-owned NPC row to exclude it from the prompt list.
    // ContextMenu.create() is V1-only; AppV2 must instantiate the namespaced class.
    new foundry.applications.ux.ContextMenu(
      el,
      ".arr-actor-check-label[data-source='npc']",
      this._getActorContextOptions(),
      { jQuery: false, fixed: true }
    );

    this._syncAidCheckbox();
    this._syncPromptCheckbox();
    this._refreshSubjectChip();

    if (options.isFirstRender) this._applyRequestDefaults();
    else this._writeDefaultMarkers();
  }

  /** Show the selection or the canvas preview, whichever the check mode reads. */
  _syncActorSelectionVisibility() {
    const el = this.element;
    if (!el) return;
    const actorSelectionEl = el.querySelector(".arr-actor-selection");
    if (actorSelectionEl) actorSelectionEl.style.display = this.checkMode === "selection" ? "" : "none";
    const tokenPreviewEl = el.querySelector(".arr-token-preview");
    if (tokenPreviewEl) {
      const show = this.checkMode === "dmcheck" || this.checkMode === "token";
      tokenPreviewEl.style.display = show ? "" : "none";
      if (show) this._refreshTokenPreview();
    }
  }

  /**
   * Switch the check mode. DM Check forces Private GM Roll and remembers the prior roll
   * mode, which any other check mode restores.
   */
  _setCheckMode(next) {
    const prev = this.checkMode;
    this.checkMode = next;
    if (next === "dmcheck" && prev !== "dmcheck") {
      this._rollModeBeforeDM = { rollMode: this.rollMode, showResults: this.showResults };
      this.rollMode = "gmroll";
      this.showResults = true;
      this._applyRollModeToSelect();
    } else if (prev === "dmcheck" && next !== "dmcheck" && this._rollModeBeforeDM) {
      this.rollMode = this._rollModeBeforeDM.rollMode;
      this.showResults = this._rollModeBeforeDM.showResults;
      this._rollModeBeforeDM = null;
      this._applyRollModeToSelect();
    }
    this._syncActorSelectionVisibility();
    this._syncAidCheckbox();
    this._syncPromptCheckbox();
  }

  // ---- Request defaults ----

  /** A field's value as a default stores it. */
  _fieldValue(field) {
    return field === "rollMode" ? this._getRollModeOption() : this[field];
  }

  _setField(field, value) {
    if (field === "checkMode") return this._setCheckMode(value);
    if (field === "rollMode") {
      const [mode, vis] = String(value).split("|");
      this.rollMode = mode;
      this.showResults = vis === "show";
      return;
    }
    this[field] = value;
  }

  /** The GM changed a field by hand: it no longer goes back when the check changes. */
  _ownEdit(field) {
    if (!this._defaulted.delete(field)) return;
    delete this._defaultSources[field];
    if (field === "dc") this._dcFormula = null;
    this._writeDefaultMarkers();
  }

  /**
   * Put back the GM's own values in reverse order: check mode last, since leaving DM Check
   * restores the roll mode it forced.
   */
  _revertDefaults() {
    for (const [field, own] of [...this._defaulted].reverse()) this._setField(field, own);
    this._defaulted.clear();
    this._defaultSources = {};
    this._dcFormula = null;
  }

  /** Fill the fields from the selected check's defaults; re-picking the same entry does nothing. */
  _applyRequestDefaults() {
    const key = defaultsKeyOf(this.selectedRequest);
    if (key === this._defaultsKey) return;
    this._defaultsKey = key;
    this._revertDefaults();

    const resolved = resolveDefaults(this.selectedRequest);
    if (resolved) {
      for (const field of FIELDS) {
        if (!Object.hasOwn(resolved.values, field)) continue;
        this._defaulted.set(field, this._fieldValue(field));
        this._setField(field, resolved.values[field]);
      }
      this._defaultSources = { ...resolved.sources };
      this._dcFormula = resolved.formula;
    }
    this._writeForm();
  }

  /** Copy every field into the form, in place: a re-render would close the sub-option flyout. */
  _writeForm() {
    const el = this.element;
    if (!el) return;
    el.querySelectorAll('input[name="checkMode"]').forEach(radio => { radio.checked = radio.value === this.checkMode; });
    const dc = el.querySelector("#arr-dc");
    if (dc) dc.value = this.dc ?? "";
    const flavor = el.querySelector("#arr-flavor");
    if (flavor) flavor.value = this.flavor ?? "";
    const boxes = {
      "#arr-show-dc": this.showDC,
      "#arr-include-aid": this.includeAid,
      "#arr-ignore-aid-req": this.ignoreAidRequirement,
      "#arr-allow-unpassable": this.allowUnpassable,
    };
    for (const [selector, checked] of Object.entries(boxes)) {
      const box = el.querySelector(selector);
      if (box) box.checked = !!checked;
    }
    this._applyRollModeToSelect();
    this._syncActorSelectionVisibility();
    this._syncAidCheckbox();
    this._syncPromptCheckbox();
    this._writeDefaultMarkers();
  }

  /** The control that shows a field. */
  _fieldControl(field) {
    const el = this.element;
    const selectors = {
      dc: "#arr-dc",
      showDC: "#arr-show-dc",
      rollMode: "#arr-rollmode",
      flavor: "#arr-flavor",
      includeAid: "#arr-include-aid",
      ignoreAidRequirement: "#arr-ignore-aid-req",
      allowUnpassable: "#arr-allow-unpassable",
    };
    if (field === "checkMode") return el.querySelector('input[name="checkMode"]:checked')?.closest("label") ?? null;
    return el.querySelector(selectors[field]);
  }

  /** Mark the fields a default filled in, and show PF1's DC formula when it needs inputs. */
  _writeDefaultMarkers() {
    const el = this.element;
    if (!el) return;
    el.querySelectorAll(".arr-from-default").forEach(node => {
      node.classList.remove("arr-from-default");
      delete node.dataset.tooltip;
    });
    const tips = {
      check: "RR.Defaults.FromCheckTip",
      sub: "RR.Defaults.FromUseTip",
      pf1: "RR.Defaults.FromPF1Tip",
    };
    for (const field of this._defaulted.keys()) {
      const control = this._fieldControl(field);
      if (!control) continue;
      control.classList.add("arr-from-default");
      control.dataset.tooltip = game.i18n.localize(tips[this._defaultSources[field]] ?? tips.check);
    }
    const hint = el.querySelector(".arr-dc-formula");
    if (hint) {
      hint.textContent = this._dcFormula
        ? game.i18n.format("RR.Defaults.DCFormula", { formula: readableFormula(this._dcFormula) })
        : "";
      hint.style.display = this._dcFormula ? "" : "none";
    }
  }

  /**
   * Whether the request about to be sent has a fixed set of recipients to
   * prompt: a Selection or Token Check that posts a targeted card. A Selection
   * Check of raw dice collapses to a single check (see #onRequestRoll), so it
   * has no rows to prompt.
   */
  _canPromptRecipients() {
    if (this.checkMode === "token") return true;
    return this.checkMode === "selection" && this.selectedRequest?.type !== "dice";
  }

  /** Grey out "Prompt recipients" (keeping its state) where it can't apply. */
  _syncPromptCheckbox() {
    const checkbox = this.element?.querySelector("#arr-prompt-recipients");
    if (!checkbox) return;
    const disable = !this._canPromptRecipients();
    checkbox.disabled = disable;
    const label = checkbox.closest(".arr-suboption");
    if (label) label.style.opacity = disable ? "0.4" : "";
  }

  _syncAidCheckbox() {
    const checkbox = this.element?.querySelector("#arr-include-aid");
    if (!checkbox) return;
    const disableAid = this.checkMode === "dmcheck"
      || this.selectedRequest?.type === "save"
      || this.selectedRequest?.type === "spellcasting"
      || this.selectedRequest?.type === "dice";
    checkbox.disabled = disableAid;
    const group = checkbox.closest(".form-group");
    if (group) group.style.opacity = disableAid ? "0.4" : "";

    // The "Ignore aid requirement" sub-option is only meaningful while aid is
    // both available and enabled; grey it out (but keep its state) otherwise.
    const subCheckbox = this.element?.querySelector("#arr-ignore-aid-req");
    if (subCheckbox) {
      const disableSub = disableAid || !checkbox.checked;
      subCheckbox.disabled = disableSub;
      const subGroup = subCheckbox.closest(".form-group");
      if (subGroup) subGroup.style.opacity = disableSub ? "0.4" : "";
    }
  }

  // ---- Actions ----

  static #onSelectOption(_event, target) {
    const type = target.dataset.type;
    const key = target.dataset.key;
    const name = tileName(target);

    // Deselect all, then select clicked
    this.element.querySelectorAll(".request-option.selected").forEach(el => el.classList.remove("selected"));
    target.classList.add("selected");

    // Clicking the tile is the plain check; sub-options come from its flyout.
    this.selectedRequest = { type, key, name, tags: [] };
    refreshSubLines(this);
    this._syncAidCheckbox();
    this._syncPromptCheckbox();
    this._syncSubjectControl();
    this._applyRequestDefaults();
  }

  // ---- Subject (SUBJECT-SPEC §6) ----

  /** The chip's name and portrait, or null when there is no live subject. */
  _subjectDisplay() {
    const doc = this.subject?.tokenUuid ? fromUuidSync(this.subject.tokenUuid) : null;
    if (!doc) return null;
    return { name: doc.name, img: doc.actor?.img ?? doc.texture?.src };
  }

  /**
   * Show the subject control only for a check it modifies. Toggled in place
   * rather than re-rendered, since the DC and flavor inputs only save on blur.
   */
  _syncSubjectControl() {
    const control = this.element?.querySelector(".arr-subject-control");
    if (control) control.style.display = takesSubject(this.selectedRequest) ? "" : "none";
  }

  /** Redraw the subject chip in place, for the same reason as above. */
  _refreshSubjectChip() {
    const slot = this.element?.querySelector(".arr-subject-chip-slot");
    if (!slot) return;
    const subject = this._subjectDisplay();
    if (!subject) {
      slot.replaceChildren();
      return;
    }

    const chip = document.createElement("span");
    chip.className = "arr-subject-chip flexrow";
    chip.title = game.i18n.localize("RR.Subject.ChipHint");

    const img = document.createElement("img");
    img.src = subject.img;
    img.alt = subject.name;

    const name = document.createElement("span");
    name.className = "arr-subject-name";
    name.textContent = subject.name;

    const clear = document.createElement("a");
    clear.className = "arr-subject-clear";
    clear.dataset.action = "clearSubject";
    clear.title = game.i18n.localize("RR.Subject.Clear");
    clear.innerHTML = '<i class="fas fa-times" inert></i>';

    chip.append(img, name, clear);
    slot.replaceChildren(chip);
  }

  static #onChooseSubject() {
    const controlled = canvas.tokens?.controlled ?? [];
    if (controlled.length !== 1) {
      ui.notifications.warn(game.i18n.localize("RR.Subject.SelectOne"));
      return;
    }
    this.subject = normalizeSubject(controlled[0].document);
    this._refreshSubjectChip();
  }

  static #onClearSubject() {
    this.subject = null;
    this._refreshSubjectChip();
  }

  static #onRequestRoll(_event, _target) {
    if (!this.selectedRequest) {
      ui.notifications.warn(game.i18n.localize("RR.Notif.SelectCheckType"));
      return;
    }

    const isDMCheck = this.checkMode === "dmcheck";
    const isTokenCheck = this.checkMode === "token";

    // Both modes read the canvas selection: DM Check auto-rolls its NPCs, while
    // Token Check posts the same per-target card a Selection Check does and waits
    // for whoever owns each token.
    let tokenTargets;
    if (isDMCheck || isTokenCheck) {
      tokenTargets = RollRequestDialog.getSelectedTokenTargets({ npcOnly: isDMCheck });
      if (tokenTargets.length === 0) {
        ui.notifications.warn(game.i18n.localize(isDMCheck ? "RR.Notif.SelectNPCTokens" : "RR.Notif.SelectTokens"));
        return;
      }
    }

    // Force includeAid off for DM checks, and for dice-type and save-type requests
    const includeAid = isDMCheck
      ? false
      : ["dice", "save", "spellcasting"].includes(this.selectedRequest.type) ? false : this.includeAid;

    // Selection Check requires at least one actor to be chosen
    if (this.checkMode === "selection" && this.targetedActors.length === 0) {
      ui.notifications.warn(game.i18n.localize("RR.Notif.SelectAtLeastOne"));
      return;
    }

    // Selection, DM and Token checks all render as per-actor "targeted" cards.
    // A Selection Check of raw dice has no per-actor component, so it collapses
    // to a single check; a Token Check does not — its whole point is the tokens.
    const isTargeted = isDMCheck || isTokenCheck
      || (this.checkMode === "selection" && this.selectedRequest.type !== "dice");
    const mode = isTargeted ? "targeted" : this.checkMode === "selection" ? "single" : this.checkMode;

    const requestData = {
      mode,
      dc: this.dc !== "" ? Number(this.dc) : null,
      showDC: this.showDC,
      showResults: this.showResults,
      rollMode: this.rollMode,
      flavor: this.flavor,
      includeAid,
      // "Ignore aid requirement" only matters when aid is actually offered.
      ignoreAidRequirement: includeAid ? this.ignoreAidRequirement : false,
      allowUnpassable: this.allowUnpassable,
      // Each recipient's client opens the roll for its own rows (onCreateChatMessage).
      prompt: this.promptRecipients && this._canPromptRecipients(),
      isDMCheck,
      isTokenCheck,
      request: { ...this.selectedRequest, tags: [...(this.selectedRequest.tags ?? [])] },
      // Sent only with a check it modifies; kept on the dialog otherwise.
      subject: takesSubject(this.selectedRequest) ? this.subject : null,
      rolledActors: {},
      aidResults: {},
      aidTotal: 0,
      // Targeted mode data
      targetedActors: (isDMCheck || isTokenCheck) ? tokenTargets : isTargeted ? this.targetedActors : [],
      actorResults: {},
      actorAidResults: {},
      usedActorIds: [],
    };

    // Import dynamically to avoid circular deps
    import("./RollRequestChat.mjs").then(({ RollRequestChat }) => {
      RollRequestChat.createChatCard(requestData);
    });

    this.close();
  }
}
