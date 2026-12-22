// ============================================================
// Request Defaults config (ApplicationV2): per check and sub-option, the
// settings the request dialog fills in when the GM picks it.
//
// Left pane: every check the dialog offers, each opening to its sub-options.
// Right pane: the selected entry's fields. Edits go to a working copy that
// Save writes to the world setting.
// ============================================================

import { loadSkills, abilityOptions, saveOptions, skillOptions } from "../skills.mjs";
import { SPELLCASTING_KEYS, spellcastingName } from "../spellcasting.mjs";
import { subOptionsFor } from "../sub-options.mjs";
import {
  CHECK_MODES,
  DEFAULTS_SETTING,
  FIELDS,
  NEUTRAL,
  ROLL_MODES,
  cleanEntry,
  entryKey,
  inheritedFor,
  parseEntryKey,
  readableFormula,
  storedDefaults,
  takesSubDefaults,
} from "../request-defaults.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const MODULE_ID = "pf1-roll-requests";

const FIELD_LABELS = {
  checkMode: "RR.Dialog.CheckModeLegend",
  dc: "RR.Dialog.DC",
  showDC: "RR.Defaults.ShowDC",
  rollMode: "RR.Dialog.RollMode",
  flavor: "RR.Dialog.FlavorText",
  includeAid: "RR.Dialog.AidAnother",
  ignoreAidRequirement: "RR.Dialog.IgnoreAidRequirement",
  allowUnpassable: "RR.Dialog.AllowUnpassable",
};

const CONTROL_KINDS = {
  checkMode: "select",
  rollMode: "select",
  dc: "number",
  flavor: "text",
};

export class RequestDefaultsConfig extends HandlebarsApplicationMixin(ApplicationV2) {

  constructor(options = {}) {
    super(options);
    this._data = foundry.utils.deepClone(storedDefaults());
    this._selected = null;
    this._expanded = new Set();
    this._search = "";
  }

  static DEFAULT_OPTIONS = {
    id: "pf1-roll-request-defaults",
    tag: "form",
    classes: ["pf1-roll-requests", "request-defaults-config"],
    window: {
      title: "RR.Window.RequestDefaults",
      icon: "fa-solid fa-sliders",
      resizable: true,
    },
    actions: {
      selectEntry: RequestDefaultsConfig.#onSelectEntry,
      toggleCheck: RequestDefaultsConfig.#onToggleCheck,
      resetEntry: RequestDefaultsConfig.#onResetEntry,
      save: RequestDefaultsConfig.#onSave,
    },
    position: { width: 720, height: 560 },
  };

  static PARTS = {
    tree: {
      template: `modules/${MODULE_ID}/src/templates/request-defaults-tree.hbs`,
      scrollable: [".arr-defaults-tree"],
    },
    editor: { template: `modules/${MODULE_ID}/src/templates/request-defaults-editor.hbs` },
    footer: { template: "templates/generic/form-footer.hbs" },
  };

  // ---- Entries ----

  /** Every check the dialog offers, by category, without the categories it hides. */
  _checks() {
    const excluded = new Set(game.settings.get(MODULE_ID, "excluded-categories") ?? []);
    const spellcasting = Object.fromEntries(SPELLCASTING_KEYS.map((k) => [k, spellcastingName(k)]));
    return [
      { type: "ability", label: "RR.Category.Ability", options: abilityOptions() },
      { type: "save", label: "RR.Category.Save", options: saveOptions() },
      { type: "skill", label: "RR.Category.Skill", options: skillOptions() },
      { type: "spellcasting", label: "RR.Category.Spellcasting", options: spellcasting },
    ].filter((g) => !excluded.has(g.type));
  }

  /** A check's sub-options as entries; none for multi-pick types. */
  _subsOf(type, key) {
    if (!takesSubDefaults(type)) return [];
    return subOptionsFor(type, key).map((o) => ({ id: o.id, label: o.label }));
  }

  /** The names shown for an entry: `{ check, sub }`. */
  _entryNames(entry) {
    const { type, key, tag } = parseEntryKey(entry);
    const group = this._checks().find((g) => g.type === type);
    const check = group?.options[key] ?? key;
    const sub = tag ? (this._subsOf(type, key).find((s) => s.id === tag)?.label ?? tag) : null;
    return { check, sub };
  }

  _isSet(entry) {
    return !!cleanEntry(this._data[entry]);
  }

  // ---- Context ----

  async _prepareContext(options) {
    await loadSkills();
    return super._prepareContext(options);
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (partId === "tree") return this._prepareTree(context);
    if (partId === "editor") return this._prepareEditor(context);
    if (partId === "footer") {
      context.buttons = [
        { type: "button", icon: "fa-solid fa-rotate-left", label: "RR.Defaults.ResetEntry", action: "resetEntry", disabled: !this._selected },
        { type: "button", icon: "fa-solid fa-save", label: "RR.OptionsConfig.SaveChanges", action: "save" },
      ];
    }
    return context;
  }

  _prepareTree(context) {
    const parsed = this._selected ? parseEntryKey(this._selected) : null;
    const selectedCheck = parsed ? entryKey(parsed.type, parsed.key) : null;
    context.search = this._search;
    context.groups = this._checks().map((group) => ({
      label: game.i18n.localize(group.label),
      checks: Object.entries(group.options).map(([key, label]) => {
        const check = entryKey(group.type, key);
        const subs = this._subsOf(group.type, key).map((s) => {
          const entry = entryKey(group.type, key, s.id);
          return { entry, label: s.label, set: this._isSet(entry), selected: entry === this._selected };
        });
        return {
          entry: check,
          label,
          set: this._isSet(check),
          subSet: subs.some((s) => s.set),
          selected: check === this._selected,
          subs,
          expanded: subs.length > 0 && (this._expanded.has(check) || check === selectedCheck),
        };
      }),
    }));
    return context;
  }

  _prepareEditor(context) {
    context.selected = !!this._selected;
    if (!this._selected) return context;
    const { type, key, tag } = parseEntryKey(this._selected);
    const names = this._entryNames(this._selected);
    const own = cleanEntry(this._data[this._selected]) ?? {};
    const inherited = inheritedFor(type, key, tag, this._data);

    context.title = names.sub ?? names.check;
    context.subtitle = names.sub ? names.check : null;
    context.isSub = !!tag;
    context.fields = FIELDS.map((field) => {
      const set = Object.hasOwn(own, field);
      const row = {
        field,
        label: FIELD_LABELS[field],
        set,
        kind: CONTROL_KINDS[field] ?? "checkbox",
      };
      if (set) {
        row.value = own[field];
        if (field === "checkMode") row.options = this._selectOptions(CHECK_MODES, own[field]);
        if (field === "rollMode") row.options = this._selectOptions(ROLL_MODES, own[field]);
        if (field === "dc" && inherited.formula) row.placeholder = readableFormula(inherited.formula);
        return row;
      }
      if (Object.hasOwn(inherited.values, field)) {
        row.inherited = this._display(field, inherited.values[field], field === "dc" ? inherited.formula : null);
        row.source = inherited.sources[field] === "pf1"
          ? game.i18n.localize("RR.Defaults.FromPF1")
          : game.i18n.format("RR.Defaults.FromCheck", { name: names.check });
      } else {
        row.inherited = game.i18n.localize("RR.Defaults.NotSet");
        row.unset = true;
      }
      return row;
    });
    return context;
  }

  _selectOptions(choices, value) {
    return Object.entries(choices).map(([id, label]) => ({ id, label: game.i18n.localize(label), selected: id === value }));
  }

  /** A field's value as text, for an inherited value. */
  _display(field, value, formula = null) {
    if (field === "checkMode") return game.i18n.localize(CHECK_MODES[value] ?? value);
    if (field === "rollMode") return game.i18n.localize(ROLL_MODES[value] ?? value);
    if (field === "dc") {
      if (value !== "") return String(value);
      return formula
        ? game.i18n.format("RR.Defaults.FormulaBlank", { formula: readableFormula(formula) })
        : game.i18n.localize("RR.Defaults.Blank");
    }
    if (field === "flavor") return value || game.i18n.localize("RR.Defaults.Blank");
    return game.i18n.localize(value ? "RR.Defaults.On" : "RR.Defaults.Off");
  }

  // ---- Render ----

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;

    const search = el.querySelector(".arr-defaults-search");
    if (search && !search.dataset.bound) {
      search.dataset.bound = "1";
      search.addEventListener("input", (event) => {
        this._search = event.currentTarget.value;
        this._applySearch();
      });
    }
    this._applySearch();

    // Parts not redrawn keep their elements, and their listeners.
    for (const box of el.querySelectorAll(".arr-defaults-editor input[data-set-field]:not([data-bound])")) {
      box.dataset.bound = "1";
      box.addEventListener("change", (event) => this._toggleField(event.currentTarget.dataset.setField, event.currentTarget.checked));
    }
    for (const input of el.querySelectorAll(".arr-defaults-editor [data-field]:not([data-bound])")) {
      input.dataset.bound = "1";
      input.addEventListener("change", (event) => this._writeField(event.currentTarget));
    }
  }

  /** Hide checks and sub-options that do not match the search. Done in place to keep focus. */
  _applySearch() {
    const term = this._search.trim().toLocaleLowerCase(game.i18n.lang);
    const matches = (node) => !term || node.dataset.label.toLocaleLowerCase(game.i18n.lang).includes(term);
    for (const check of this.element.querySelectorAll(".arr-defaults-check")) {
      const checkHit = matches(check);
      let subHit = false;
      for (const sub of check.querySelectorAll(".arr-defaults-sub")) {
        const hit = !term || checkHit || matches(sub);
        sub.hidden = !hit;
        subHit ||= (term && matches(sub));
      }
      check.hidden = !(checkHit || subHit);
      check.classList.toggle("arr-search-open", !!subHit);
    }
    for (const group of this.element.querySelectorAll(".arr-defaults-group")) {
      group.hidden = !group.querySelector(".arr-defaults-check:not([hidden])");
    }
  }

  /** Refresh one entry's markers in the list, and its check's, without redrawing the list. */
  _refreshMarkers(entry) {
    const { type, key } = parseEntryKey(entry);
    const check = entryKey(type, key);
    const tree = this.element.querySelector(".arr-defaults-tree");
    const row = (e) => tree?.querySelector(`[data-entry="${CSS.escape(e)}"]`);
    row(entry)?.classList.toggle("arr-set", this._isSet(entry));
    const checkNode = row(check)?.closest(".arr-defaults-check");
    if (checkNode) {
      const anySub = [...checkNode.querySelectorAll(".arr-defaults-sub [data-entry]")].some((n) => this._isSet(n.dataset.entry));
      checkNode.querySelector(":scope > .arr-defaults-row")?.classList.toggle("arr-sub-set", anySub);
    }
  }

  // ---- Edits ----

  _toggleField(field, on) {
    const entry = this._selected;
    if (!entry) return;
    const values = { ...(this._data[entry] ?? {}) };
    if (on) {
      const { type, key, tag } = parseEntryKey(entry);
      const inherited = inheritedFor(type, key, tag, this._data);
      values[field] = Object.hasOwn(inherited.values, field) ? inherited.values[field] : NEUTRAL[field];
    } else {
      delete values[field];
    }
    this._store(entry, values);
    this.render({ parts: ["editor"] });
  }

  _writeField(input) {
    const entry = this._selected;
    if (!entry) return;
    const field = input.dataset.field;
    const value = input.type === "checkbox" ? input.checked : input.value;
    this._store(entry, { ...(this._data[entry] ?? {}), [field]: value });
  }

  _store(entry, values) {
    const clean = cleanEntry(values);
    if (clean) this._data[entry] = clean;
    else delete this._data[entry];
    this._refreshMarkers(entry);
  }

  // ---- Actions ----

  static #onSelectEntry(_event, target) {
    const entry = target.dataset.entry;
    if (!entry || entry === this._selected) return;
    this.element.querySelector(".arr-defaults-row.selected")?.classList.remove("selected");
    target.classList.add("selected");
    this._selected = entry;
    this.render({ parts: ["editor", "footer"] });
  }

  static #onToggleCheck(event, target) {
    event.stopPropagation();
    const check = target.closest(".arr-defaults-check");
    const entry = check?.querySelector(":scope > .arr-defaults-row")?.dataset.entry;
    if (!entry) return;
    const open = !check.classList.contains("arr-open");
    check.classList.toggle("arr-open", open);
    if (open) this._expanded.add(entry);
    else this._expanded.delete(entry);
  }

  static #onResetEntry() {
    if (!this._selected) return;
    this._store(this._selected, {});
    this.render({ parts: ["editor"] });
  }

  static async #onSave(event) {
    event.preventDefault();
    const data = {};
    for (const [entry, values] of Object.entries(this._data)) {
      const clean = cleanEntry(values);
      if (clean) data[entry] = clean;
    }
    await game.settings.set(MODULE_ID, DEFAULTS_SETTING, data);
    ui.notifications.info(game.i18n.localize("RR.Notif.RequestDefaultsUpdated"));
    this.close();
  }
}
