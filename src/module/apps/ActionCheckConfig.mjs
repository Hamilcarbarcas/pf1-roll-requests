// ============================================================
// PF1 Roll Requests — Action Check Config
// Adds "Skill Check" and "Ability Check" to the Saving Throw "Type"
// dropdown on an action's sheet. PF1's `save.type` only understands
// fort/ref/will, so the check is stored in the action's own flags:
//
//   flags["pf1-roll-requests"].check = {
//     type: "skill" | "ability",
//     key: "<full skill id>" | "<ability id>",
//     dc: "<formula>",          // resolved at card-conversion time
//     description: "<effect>",
//   }
//
// A configured check is mutually exclusive with a real saving throw on the
// same action (one Type field, one choice). The auto-conversion side
// (SaveAutoRequest) reads the flag off the action to build a request on its
// card, exactly as it does for saves.
// ============================================================

import { registerSheetSection } from "../../common/sheet/inject.mjs";
import { abilityOptions, loadSkills, skillName, skillOptions } from "../skills.mjs";

const MODULE_ID = "pf1-roll-requests";

// Values of the two options added to PF1's Type select. Never written to the
// system field: the select loses its `name`, so the sheet's form does not
// submit it, and every change to it is handled here.
const TYPE_OPTIONS = { __rr_skill__: "skill", __rr_ability__: "ability" };

/** Marks the Type row once the select has been taken over; the section's anchor. */
const ROW_CLASS = "rr-check-type-row";

/** An action's configured check, or null. */
export function actionCheck(action) {
  const check = action?.flags?.[MODULE_ID]?.check;
  return check?.type === "skill" || check?.type === "ability" ? check : null;
}

/** Display name of a skill or ability check. */
export function checkName(type, key) {
  if (type === "skill") return skillName(key);
  return abilityOptions()[key] ?? key;
}

const updateCheck = (action, check) => action.update({ flags: { [MODULE_ID]: { check } } });

/** Add the two options to PF1's Type select and take its changes over. */
function takeOverTypeSelect(app, check) {
  // Unnamed once taken over, so a second pass over the same part finds nothing.
  const select = app.element.querySelector('[data-application-part="details"] select[name="save.type"]');
  const row = select?.closest(".form-group");
  if (!row) return;
  row.classList.add(ROW_CLASS);
  select.removeAttribute("name");
  select.append(
    new Option(game.i18n.localize("RR.Action.SkillCheck"), "__rr_skill__"),
    new Option(game.i18n.localize("RR.Action.AbilityCheck"), "__rr_ability__")
  );
  if (check) select.value = check.type === "skill" ? "__rr_skill__" : "__rr_ability__";

  select.addEventListener("change", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onTypeChange(app.action, select.value);
  });
}

/** Check and save settings change in one update, so the sheet redraws once. */
function onTypeChange(action, value) {
  const check = actionCheck(action);
  const type = TYPE_OPTIONS[value];
  if (!type) {
    // A real save, or None: the system field owns the value again.
    const update = { save: { type: value } };
    if (check) update.flags = { [MODULE_ID]: { check: _del } };
    return action.update(update);
  }
  return action.update({
    save: { type: "", dc: "" },
    flags: {
      [MODULE_ID]: {
        check: {
          type,
          key: check?.type === type ? check.key : type === "skill" ? "perception" : "str",
          dc: check?.dc ?? "",
          description: check?.description ?? "",
        },
      },
    },
  });
}

async function renderSection(app) {
  const check = actionCheck(app.action);
  takeOverTypeSelect(app, check);
  if (!check) return null;

  await loadSkills();
  const isSkill = check.type === "skill";
  const esc = foundry.utils.escapeHTML;
  const options = Object.entries(isSkill ? skillOptions(check.key) : abilityOptions())
    .map(([id, label]) => `<option value="${esc(id)}"${id === check.key ? " selected" : ""}>${esc(label)}</option>`)
    .join("");

  return `
    <div class="rr-action-check-config">
      <div class="form-group input-select">
        <label>${game.i18n.localize("PF1.DC.Formula")}</label>
        <div class="form-fields">
          <input class="formula" type="text" data-check="dc" value="${esc(String(check.dc ?? ""))}" placeholder="0">
          <select data-check="key" aria-label="${game.i18n.localize(isSkill ? "RR.Action.Skill" : "RR.Action.Ability")}">${options}</select>
        </div>
      </div>
      <div class="form-group input-select">
        <label>${game.i18n.localize("RR.Action.CheckEffect")}</label>
        <div class="form-fields">
          <input type="text" data-check="description" value="${esc(String(check.description ?? ""))}" placeholder="${game.i18n.localize("PF1.DC.DescriptionExample")}">
        </div>
      </div>
    </div>`;
}

/** Register the section. Call once, at init. */
export function registerActionCheckSection() {
  registerSheetSection({
    id: `${MODULE_ID}.check`,
    host: "action",
    part: "details",
    anchor: `.${ROW_CLASS}`,
    required: true,
    render: renderSection,
    activate: (app, el, { signal }) => {
      for (const field of el.querySelectorAll("[data-check]")) {
        field.addEventListener("change", () => updateCheck(app.action, { [field.dataset.check]: field.value }), { signal });
      }
    },
  });
}
