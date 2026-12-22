# PF1 Roll Requests — API

Developer reference for driving the module from other modules or macros.

## Opening the dialog

```js
// Same window the token-control button opens.
game.pf1RollRequests.openDialog();

// Pre-filled: a Selection Check with one actor already ticked.
game.pf1RollRequests.openDialog({
  checkMode: "selection",
  targetedActors: [{ id: actor.id, name: actor.name, img: actor.img }],
});
```

Use this when the GM should finish the request by hand — picking the check, the DC and the
roll mode — rather than having it posted for them. `createRequest` is the other end: it
posts a card with no dialog at all.

Seedable fields, all optional:

| Field | Notes |
|---|---|
| `checkMode` | `"multi"`, `"single"`, `"selection"`, `"token"`, `"dmcheck"` |
| `dc` | number or `""` |
| `showDC`, `showResults` | booleans |
| `rollMode` | `"roll"`, `"gmroll"`, `"publicblind"`, `"blindroll"` |
| `flavor` | string |
| `includeAid`, `ignoreAidRequirement`, `allowUnpassable`, `promptRecipients` | booleans |
| `selectedRequest` | `{ type, key, name, tags }` — the check itself; `tags` are [sub-options](#sub-options) |
| `targetedActors` | see below |
| `subject` | a token uuid, TokenDocument or Token; see [Subjects](#subjects-distance). Not remembered between opens |

Anything you do not seed comes from the settings the dialog remembers between opens, so an
unseeded `openDialog()` is exactly the button's behavior.

**`targetedActors` does not have one shape.** A Selection Check keys its rows by **actor**
id and takes `{ id, name, img }`; DM Check and Token Check key by **token** id and carry a
`tokenUUID`. Seeding those two modes has no effect regardless — both re-read the canvas
selection at the moment the GM sends the request. In practice only a Selection Check is
worth seeding.

## Creating requests

Other modules or scripts can create roll requests programmatically:

```js
// Basic request
game.pf1RollRequests.createRequest({
  type: "skill",  // "ability", "save", "skill", "spellcasting", or "dice"
  key: "perception", // system key (e.g. "str", "ref", "perception", "knowledge.arcana", "d20")
  dc: 15,
});

// Full options (multi / single mode)
game.pf1RollRequests.createRequest({
  type: "skill",
  key: "diplomacy",
  dc: 20,
  mode: "single",       // "single", "multi", or "targeted" (default: "multi")
  showDC: false,        // show DC to players (default: false)
  showResults: false,   // show pass/fail to players (default: false)
  rollMode: "roll",     // "roll", "gmroll", "publicblind", or "blindroll" (default: "roll")
  flavor: "Diplomacy",  // optional flavor text
  includeAid: true,     // include Aid Another section (default: true; forced off for saves and dice)
  tags: ["gatherInfo"], // sub-option ids from the registered provider (see Sub-options)
  awaitResult: true,    // return a Promise with the roll result (single mode only)
  onResult: (payload) => {},  // streaming callback fired on every roll (any mode; best for "multi")
});

// Targeted mode — pin specific actors/tokens to the card
const message = await game.pf1RollRequests.createRequest({
  type: "save",
  key: "fort",
  dc: 15,
  mode: "targeted",
  showDC: true,
  showResults: true,
  flavor: "Massive Damage Save",
  targetedActors: [{ id: tokenDoc.id }],
  autoRoll: false,      // true = roll every target immediately, GM-side, no dialogs
  prompt: false,        // true = open each target's roll dialog for its player as the card posts
});

// After setting any pending-result tracking, you can auto-roll all targets:
await game.pf1RollRequests.bulkRollTargeted(message);
```

`mode: "targeted"` pins one or more specific tokens to the card rather than letting any player roll — this is what the dialog's Selection Check and DM Check modes produce. It requires a non-empty `targetedActors`. Returns the created chat message.

Each `targetedActors` entry requires only `id` (the token document ID). All other fields are automatically resolved from the canvas token:

| Field | Auto-resolved from | Override effect |
|---|---|---|
| `tokenUUID` | `tokenDoc.uuid` | Use a different token document for actor/ownership lookup |
| `name` | `tokenDoc.name` | Show a different display name on the card |
| `img` | `tokenDoc.actor.img` (falls back to the token texture) | Show a different portrait |
| `isHidden` | `tokenDoc.hidden` | Force a token visible or hidden on the card regardless of its canvas state |
| `check` | the card's own `request` | Roll a **different check** on that row — `{ type, key }`, with `name` resolved from the key if omitted |
| `allowUntrained` | `false` | Let this row's actor roll a trained-only skill without ranks. For a caller whose rules allow the check untrained in this case, such as Linguistics for a race's bonus languages |

### Per-row checks

An entry's `check` override travels with the row everywhere: its roll button, its share of **Roll All**, an Aid Another aimed at it, and any roll fed to it with [Apply Roll](#applying-an-existing-roll) — which matches the row against *its* check rather than the card's. The resolved name is shown beside that row's portrait, so a card whose rows do not all roll the same thing still says what each one is rolling.

```js
// One card, two different checks
game.pf1RollRequests.createRequest({
  type: "skill", key: "stealth", name: "Stealth vs. Perception",
  mode: "targeted",
  targetedActors: [
    { id: rogueToken.id, check: { type: "skill", key: "stealth" } },
    { id: guardToken.id, check: { type: "skill", key: "perception" } },
  ],
});
```

### Subjects: distance

`subject` names the token a check is about. Perception and Spellcraft rolls on the request then take a `Distance` penalty per roller: −1 per full 10 ft between the roller's token and the subject, measured between their nearest squares with elevation included.

```js
game.pf1RollRequests.createRequest({
  type: "skill", key: "spellcraft", dc: 18, mode: "multi",
  subject: casterToken.document.uuid,   // a token uuid, TokenDocument, or Token
});
```

- Accepted by `createRequest`, `embed`, `updateEmbed` (`subject: null` clears it) and `openDialog`. Stored as `subject: { tokenUuid }`; the token is looked up again at each roll.
- A `targetedActors` entry may carry its own `subject`, overriding the card's for that row and for Aid Another aimed at it.
- The penalty goes in PF1's situational bonus next to any banked aid, so it shows in the roll dialog and the breakdown, and it counts against the natural-20 gate. Roll All and Apply Roll apply it too.
- A distance that cannot be measured (no roller token on the subject's scene, a deleted subject) is not applied. The roll is never blocked.
- Result entries carry `distance: { feet, penalty }`, or `null` when not measured.
- A subject on any other check is kept but has no effect, with a console warning.

### Spellcraft DC

```js
game.pf1RollRequests.spellcraftDC({ level: 3, verbal: false, somatic: true }); // 18, or 23 with House Rules
```

The DC to identify a spell as it is cast: 15 + spell level, plus 5 for each missing verbal or somatic component when the **House Rules** setting is on. Take the DC from here rather than reading the setting.

### Opposed requests

`opposed: true` on a targeted request with **exactly two** targets compares the two totals with each other instead of measuring them against a DC. This is what the **Opposed Check** Quick Action posts.

The card names the winner in its summary slot and marks the winning row. `dc` is forced to `null` (so there are no pass/fail marks) and the highest/average aggregate line is suppressed. Ties follow RAW: the higher check modifier wins, and two identical modifiers are reported as a dead tie calling for a reroll.

The verdict is recomputed from the card's results on every roll, so replacing a result later — with Apply Roll, say — re-decides the contest. Its visibility follows `showResults`, like every other verdict on a card.

```js
game.pf1RollRequests.createRequest({
  type: "skill", key: "stealth", name: "Stealth vs. Perception",
  mode: "targeted", opposed: true, showResults: true,
  targetedActors: [
    { id: rogueToken.id, check: { type: "skill", key: "stealth" } },
    { id: guardToken.id, check: { type: "skill", key: "perception" } },
  ],
});
```

`game.pf1RollRequests.bulkRollTargeted(message)` rolls all pending targets on a targeted card without a dialog, exactly like the Roll All button. Call it after any pending-result bookkeeping is in place. Pass `{ slot }` as a second argument to roll an [embedded request](#embedded-requests) instead of the card itself, and `{ which: "npcs" }` to skip every character-type actor and every target an active player owns — what the card's **Roll NPCs** button does.

Passing `autoRoll: true` to `createRequest` does the same thing one step earlier — the card is posted and every target rolled before the call resolves, so the returned message's flags already carry the full results. Use `bulkRollTargeted` instead when you need to do something between posting the card and rolling it. Both are GM-side and dialog-free: the rolls execute on the GM's client regardless of who owns the token, which is also what **Roll All** does.

`prompt: true` is the player-side counterpart: when the card is posted, each row's player gets that row's roll dialog straight away, as though they had clicked its button. The dialog opens even for a player with **Skip Roll Dialog** on, since they did not start the roll. Each row prompts one player: the token's active owner, or for an actor row (no `tokenUUID`) the connected user whose character it is. A row no connected player can roll prompts nobody, and is left for the GM's button or **Roll NPCs**. A player offline when the card goes up is not prompted later; they roll from the card as usual. Ignored, with a console warning, outside `mode: "targeted"` or alongside `autoRoll`.

## Closing requests

```js
await game.pf1RollRequests.closeRequest(message);          // one card
await game.pf1RollRequests.closeRequest([msgA, msgB]);     // or several, in one broadcast
```

Deletes request cards that have served their purpose — a multi-step sequence that has finished collecting its rolls and written the outcome elsewhere, for instance. Accepts messages or message IDs, singly or as an array, and returns the IDs actually deleted (unknown ones are skipped).

Prefer this over deleting the messages yourself. `closeRequest` unregisters each card's `onResult` stream **before** deleting, so your handler does not receive the terminal `{ rollType: "cancelled", reason: "deleted" }` event for a request that in fact completed normally. Deleting directly always fires it. Any still-unresolved `awaitResult` promise resolves `null` either way.

Batching also matters cosmetically: one `deleteDocuments` call means a group of cards vanishes from players' logs at once rather than popping one at a time.

Call it from the resolution point — the awaited result, or the final `onResult` — rather than from a timer. Card updates run through a per-message queue, and resolving first guarantees it has drained. If a player happens to be mid-roll-dialog when you delete, their result arrives at a message that no longer exists and is logged and dropped.

### Closing without deleting (`lockRequest`)

```js
await game.pf1RollRequests.lockRequest(message);
```

Leaves the card exactly where it is and stops it accepting input. The roll and selection buttons disappear, a lock appears beside the title, and a click that races the re-render is refused with a notification. Use it where the card is worth keeping as a visible record — a re-pickable selection whose choices are now final, for instance.

Like `closeRequest` it unregisters the `onResult` stream first, so a locked request never delivers the terminal `cancelled` event. Any unresolved `awaitResult` promise resolves `null`, since the roll it was waiting on can no longer happen. Locking is one-way and idempotent; a locked card that is later deleted behaves like any other deleted message.

It also closes every [embedded request](#embedded-requests) on the card, and accepts a message that carries only embeds and no request of its own.

| | `closeRequest` | `lockRequest` |
|---|---|---|
| Card | deleted | stays, visibly locked |
| Buttons | gone with the card | hidden |
| Further results | impossible | refused |
| `onResult` | unregistered, no terminal event | unregistered, no terminal event |
| Batching | accepts an array | one card per call |

## Revealing results

```js
await game.pf1RollRequests.reveal(message);                       // everything
await game.pf1RollRequests.reveal(message, ["results", "dc"]);    // pass/fail and DC only
game.pf1RollRequests.revealable(message);  // { rolls, results, dc }
```

What the chat context menu's **Reveal** entries call. `reveal` lifts player-facing restrictions on the card's own request and every [embedded request](#embedded-requests) on it. `parts` is `"all"` (default) or any of:

| Part | Effect |
|---|---|
| `"rolls"` | `rollMode` becomes `"roll"`: totals and roll details show. |
| `"results"` | `showResults` becomes `true`: pass/fail marks, opposed winner and summaries show. |
| `"dc"` | `showDC` becomes `true`. On an auto-save request, also overrides PF1's **Obscure Save DCs** for that request. |

A whispered card is made public. Parts not being revealed are then set hidden on it (`rollMode: "publicblind"`, `showResults` and `showDC` off), so a private card that recorded `showResults: true` does not expose its results along with the totals. An embed never changes its host message's whisper. GM only.

`revealable` reports which parts are still hidden from players on at least one request on the message. Targets-only embeds are skipped by both.

## Applying an existing roll

```js
// Record a roll that already happened in chat as a request's result.
await game.pf1RollRequests.applyRoll(requestMessage, null, sourceMessage);

// On an embedded request, name its slot instead of null.
await game.pf1RollRequests.applyRoll(hostMessage, "reflex", sourceMessage);
```

The programmatic form of the **Apply Roll** control. Lifts the Roll off `sourceMessage` and records it on the request exactly as a roll made on the card would be — total, formula and dice breakdown intact, with the notes PF1 put on that roll. Returns `true` when the result was recorded.

GM-only; a non-GM call warns and returns `false` rather than going over the socket. Since the dice are already thrown, the trained-only gate, the natural-20 feasibility gate and the Dice So Nice animation are all skipped.

Options:

| Option | Type | Default | Meaning |
|---|---|---|---|
| `asAid` | boolean | `false` | Record as an Aid Another result rather than the check itself. Single and multi cards only, and only where the request has `includeAid`. |
| `confirmed` | boolean | `false` | Skip the "replace the existing result?" prompt. Set it when you have already asked, or are applying a batch. |

Every call is checked before it lands, and a failing one warns and returns `false`:

- The request must be open (not locked) and must roll a check — `skill`, `save` or `ability`. Raw-formula and `selectFromTable` requests have no check type to match against and are refused.
- `sourceMessage` must carry a roll whose PF1 subject (`message.system.subject`) matches the request's `type` **and** `key` exactly. This is the guarantee that an unrelated roll cannot be fed into a request, and it is enforced here rather than only in the UI.
- The roll's speaker must have a slot on the request — a row on a targeted card, or any token on a single/multi card. The speaker is what decides *which* slot is filled.

Where a card has banked Aid Another, an applied check has that bonus folded into the stored roll as a real term, so the expanded breakdown still adds up to the total displayed. The fold happens inside the per-message update queue, on freshly-read flags, so it cannot race an aid result arriving at the same moment.

Applied entries carry an `applied: { messageId, time }` field, which drives the GM-only provenance mark on the row and is visible to `onResult` and the `rollComplete` hook like any other entry field. The source message is stamped with `flags["pf1-roll-requests"].appliedTo`, a list of `{ messageId, slot, resultKey }`.

### Finding candidates

```js
const candidates = game.pf1RollRequests.applyRollCandidates(requestMessage, null);
```

Returns the eligible source rolls for a request, best first — each `{ message, roll, actor, tokenDoc, route, playerOwned, appliedAlready }`. `route` describes the slot the roll would fill, including whether it is `occupied`. Useful for driving your own picker, or for auto-applying under conditions of your own.

## Amending a result

```js
// Reroll a recorded result's d20 (Good Fortune and the like).
await game.pf1RollRequests.amendResult(requestMessage, {
  key: tokenId,                // the result's key: rolledActors, or actorResults on a targeted card
  amendment: {
    kind: "reroll",
    delta: -7,                 // new total minus the current one
    source: { name: "Good Fortune" },
    reroll: { from: 16, to: 9, results: [{ result: 9, active: true }], kept: "new" },
  },
});

// Add a bonus or penalty after the fact, here on an embedded request.
await game.pf1RollRequests.amendResult(hostMessage, {
  slot: "reflex", key, amendment: { kind: "bonus", delta: 3, source: { name: "Timely Inspiration" } },
});
```

Changes a result that is already on the card. The change is folded into the entry itself, so the total, pass/fail, result-table label and opposed-check winner all follow it:

- **`reroll`** replaces the stored roll's d20 term: the old die's results are kept but marked inactive (`rerolled`), and `reroll.results` (the new term's results) are appended. `kept: "original"` instead appends the new results as discarded, for a reroll that keeps the better or worse of the two. `naturalRoll` takes `reroll.to` unless the original was kept.
- **`bonus`** appends a numeric term flavored with `source.name`, the same way banked aid is folded into an applied roll, so the expanded breakdown still adds up. A negative `delta` is a penalty.

The entry gains `originalTotal` (the total before the first change) and `amendments`, the list of changes in order, each with an `id`, `at`, and `userId`. The row shows the original total struck through and an icon per kind of change (reroll, bonus, penalty), with each change listed on hover; the expanded breakdown strikes the old die and highlights the new one and each added row. Where the card hides totals from players, so do the marks.

Callable from any client. The active GM makes the write, inside the per-message update queue; a player's call goes over the socket and waits up to 8 seconds for the reply. Resolves `true` once the card carries the change, `false` if the request, slot or result can't be found, or no GM answered. An amendment arriving twice (same `id`) is applied once.

`rollComplete` and `onResult` are **not** fired again: a consumer may already have acted on the original result (applied a condition, rolled damage), and running it a second time could apply it twice. The [`pf1RollRequests.resultAmended`](#hook) hook fires instead, for consumers that want to react to a change.

## Custom formulas and result tables

`type: "dice"` takes any valid roll formula as its `key`, not just a bare die:

```js
game.pf1RollRequests.createRequest({ type: "dice", key: "2d6+2", mode: "multi" });
```

The formula is validated when the request is created, so a typo surfaces on your call rather than on whichever player clicks the roll button.

### Mapping totals to labels

A `resultTable` maps the total onto a label, so the card shows **Banana** where it would otherwise show **2**:

```js
await game.pf1RollRequests.createRequest({
  type: "dice", key: "2d4-2", mode: "single",
  flavor: "Foraging",
  resultTable: [
    { label: "Nothing" },          // open-ended below — everything under the next min
    { min: 1, label: "Apple" },
    { min: 2, label: "Banana" },   // covers 2–3
    { min: 4, label: "Cherry" },
    { min: 5, label: "Everything" },  // open-ended above
  ],
  showTable: true,
});
```

Rows are **thresholds**, not explicit ranges: each row covers from its `min` up to the next row's `min - 1`, and the lowest row may omit `min` entirely. Two consequences worth knowing:

- **A table cannot contain a gap.** Writing `{min, max}` pairs by hand makes it easy to leave a value unmapped — the example above, expressed as "less than 0 / 1 / 2–3 / 4 / more than 5", silently drops **0** and **5**, two of the seven outcomes `2d4-2` can produce. Thresholds cover every value by construction.
- **Declaration order doesn't matter.** Rows are sorted when the request is created.

Non-integer totals (`1d6/2`) resolve fine. A total that somehow matches no row falls back to displaying the number.

Setting a table also forces `dc` to `null` — a mapped label has no numeric pass/fail — and suppresses the highest/average aggregate line, which would otherwise print an average of numbers that appear nowhere on the card.

Labels are rendered **unescaped**, so simple markup (`"<b>Cherry</b>"`) works.

### Displaying the table

`showTable: true` renders the whole table into the card: every row with its derived range, the rolled row highlighted, and the portrait of each actor who landed there appended to it. It recomputes on every roll, so the highlight maintains itself — no follow-up call needed. On a multi-check where several people roll, every matched row is highlighted and carries its own set of portraits.

| Option | Default | Effect |
|---|---|---|
| `showTable` | `false` | Render the table into the card |
| `clampTable` | `false` | Trim the open ends to the formula's reachable range — `≤0` → `0`, `5+` → `5–6` for `2d4-2` |

`clampTable` is off by default because a formula that can only reach part of its table should still display the table in full. Rows the formula cannot reach at all keep their open-ended form rather than rendering an inverted range.

On `publicblind` cards the highlight and portraits are GM-only while the table itself stays visible to everyone — otherwise the highlighted row would hand players the total the card is deliberately showing them as `?`.

The numeric roll is never lost: expanding a result row shows the full formula and dice breakdown as usual.

### Choosing instead of rolling

`selectFromTable: true` turns the card's roll into a **choice**. The die becomes a list button; clicking it opens a dropdown of the table's rows, and the picked row is recorded as that actor's result — same result row on the card, same `showTable` highlight and portrait, same `onResult` / `awaitResult` delivery.

```js
const message = await game.pf1RollRequests.createRequest({
  mode: "multi",
  flavor: "Choose your watch",
  selectFromTable: true,
  showTable: true,
  resultTable: [
    { label: "First watch" },
    { min: 1, label: "Second watch" },
    { min: 2, label: "Third watch" },
  ],
  onResult: ({ result }) => console.log(`${result.actorName} chose ${result.selectedLabel}`),
});
```

It requires a `resultTable` — that table is the list of choices — and works in `single`, `multi`, and `targeted` mode. Rows whose label is empty are not offered; labels carrying markup are flattened to plain text for the dropdown.

The result entry keeps the same shape as a rolled one, with three differences:

| Field | Value |
|---|---|
| `total` | The chosen row's threshold (`min`), so the table still maps it back to the label. The open-ended lowest row uses the value just below the next row's `min`. |
| `selectedIndex` / `selectedLabel` | The row picked, exactly — use these rather than re-deriving from `total`. |
| `rollData` / `formula` / `naturalRoll` | `null`. The result row has no expandable dice breakdown, because there are no dice. |

Because nothing is rolled, several roll-side behaviours drop out: `type` and `key` become optional (they default to an unused `dice` request, and the card is named from `flavor`), Aid Another is forced off, `clampTable` is ignored, trained-only and natural-20 feasibility gating do not apply, and no Dice So Nice animation fires. `showTable` also drops the range column, since the numbers behind the rows are bookkeeping rather than outcomes.

`autoRoll` and **Roll All** are unavailable on a selection card — every result is a person's deliberate choice, so there is nothing to fire on their behalf. Passing `autoRoll: true` logs a console warning and is ignored; `bulkRollTargeted()` returns without doing anything.

Dismissing the dropdown is treated exactly like cancelling a roll dialog: nothing is recorded and the actor can still choose later.

#### Changing a selection (`allowRepick`)

A pick is final by default, exactly like a roll. Set `allowRepick: true` to let it be changed for as long as the card is up: the button stays live after a choice, clicking it again reopens the dropdown on the current one, and confirming replaces the old entry in place. The card, the `showTable` highlight, and any summary all recompute from the new value.

```js
game.pf1RollRequests.createRequest({
  mode: "multi", flavor: "Choose your watch",
  selectFromTable: true, allowRepick: true, showTable: true,
  resultTable: [{ label: "First watch" }, { min: 1, label: "Second watch" }, { min: 2, label: "Third watch" }],
});
```

Re-picking is confined to the slot the clicker already filled — their own token in `single` and `multi` mode, and in `targeted` the target they were already allowed to roll for — so one player cannot overwrite another's choice. Everyone else still gets the usual "already used their action" warning.

Two consequences for consumers of a re-pickable request:

- **`onResult` fires again** for the same actor, carrying the new entry. Treat each payload as the current state of that actor's slot rather than a new participant — `results` still holds one entry per actor.
- **`awaitResult` resolves on the first pick only.** The promise is consumed at that point, so later changes are not delivered through it. Use `onResult` (or read the card's flags at the moment you need them) when a request is meant to stay open to changes.

Close the window for changes when it should end — while the card is live, `allowRepick` choices are editable by design. `closeRequest(message)` removes the card; [`lockRequest(message)`](#closing-without-deleting-lockrequest) leaves it up with the choices frozen, which is usually what you want when the picks themselves are the record.

## The description slot

`description` drops raw HTML into a slot near the top of the card, below the flavor line:

```js
const message = await game.pf1RollRequests.createRequest({
  type: "dice", key: "1d100", mode: "single",
  description: `<table><tr><td>01–50</td><td>Minor effect</td></tr>…</table>`,
});

// Later — e.g. once the roll is in, to highlight the row that came up
await game.pf1RollRequests.setDescription(message, updatedHtml);
```

It is **not escaped and not gated**: whatever you pass renders as-is and every player sees it. Intended for caller-supplied context — a lookup table you maintain yourself, a rules reminder, a link.

`setDescription(message, html)` replaces it on an existing card. It rebuilds and re-renders the card content, which a bare `setFlag` would not do — the card's HTML lives in `message.content`, regenerated from flags, so the flag and the content have to move together.

Note this is a different mechanism from a [card summary](#card-summaries-live-aggregates): a summary is a *registered formatter*, held in memory per-client, so a GM reload leaves the card without it. A description is stored on the message and survives reloads. Use a summary for something computed from results, a description for content you author.

`createRequest` returns the created `ChatMessage` in every mode, so you always have a handle for reading flags, correlating with `onResult` / the `rollComplete` hook, or later passing to `closeRequest`. It returns `undefined` only when the request was rejected — bad type, invalid formula, empty `targetedActors`, or a non-GM caller.

The one exception is `awaitResult: true` (single-check mode only), where it instead returns a Promise resolving with the roll result object once a player completes the roll, or `null` if the chat card is deleted before completion.

### Streaming results from a multi-check (`onResult`)

A multi-check has no single "done" moment — any number of actors roll whenever they like — so instead of a Promise it takes an `onResult` callback, invoked on **every** roll completed on the card. `createRequest` also returns the created `ChatMessage` in `multi` mode, so you have a handle to read flags or correlate with the hook.

```js
const message = await game.pf1RollRequests.createRequest({
  type: "skill", key: "knowledge.nature", dc: 18, mode: "multi", includeAid: true,
  flavor: "Identify Monster Components",
  onResult: ({ result, results, dc }) => {
    // `result` = the entry just rolled; `results` = every primary entry so far.
    // Both carry a computed `passed` (total >= dc, or null when no DC).
    const best = results.reduce((b, r) => (r.total > b.total ? r : b));
    console.log(`Best so far: ${best.actorName} rolled ${best.total} (${best.passed ? "pass" : "fail"})`);
  },
});
```

Callback payload: `{ messageId, rollType, result, results, aidResults, dc }`. `rollType` distinguishes primary multi rolls (`"multi"`) from Aid Another rolls (`"multiAid"`). The callback runs on the GM client that created the request (even when a player performs the roll); like `awaitResult` it is held in memory, so a GM reload mid-sequence drops it (the card and its stored results persist).

**Terminal event.** If the chat card is deleted, `onResult` fires one final time with `rollType: "cancelled"` and a `reason` (currently `"deleted"`), so you can tear down. This terminal payload is empty-shaped — `result: null`, `results: []`, `aidResults: []` — so always branch on `rollType` before reading the roll fields:

```js
onResult: (payload) => {
  if (payload.rollType === "cancelled") return; // or clean up; payload.reason tells you why
  // ...payload.result / payload.results are guaranteed populated here...
}
```

(A GM reload still drops the callback silently — there's no memory left to fire from — so `"cancelled"` covers deletion, not reload.)

## Registering Quick Actions

Other modules can contribute their own buttons to the **Quick Actions** category. The module decides entirely what the button does — this API only provides the slot and, optionally, the actor selection.

```js
game.pf1RollRequests.registerQuickAction({
  key: "my-mod-darkvision-check",   // required, unique
  label: "Darkvision Check",        // button label (defaults to key)
  icon: "fa-eye-low-vision",        // optional Font Awesome icon (default: fa-bolt)
  promptActors: true,               // optional: show the actor picker first (default: false)
  useSelectedTokens: false,         // optional: use the canvas selection as the actor list
                                    //           (default: false; ignored if promptActors is true)
  allActors: false,                 // optional: pass all eligible actors without prompting
                                    //           (default: false; ignored by either of the above)
  promptOptions: false,             // optional: ask for a DC and flavor text first (default: false)
  closeOnUse: false,                // optional: close the dialog afterwards (default: false)
  callback: ({ app, actors, options, event }) => {
    // app     — the RollRequestDialog instance (call app.close() to dismiss it,
    //           or app.getEligibleActors() for the full eligible list)
    // actors  — [{ id, name, img }]: the picker selection (promptActors), the canvas
    //           selection (useSelectedTokens, keyed by token id and carrying tokenUUID),
    //           or the full eligible list (allActors); null when none is set
    // options — { dc, flavor } from the popup (promptOptions); null when not asked.
    //           `dc` is null and `flavor` "" when the field was left blank
    // event   — the originating click event
    myModule.doSomething(actors);
  },
});
```

The actor-passing modes are mutually ordered: `promptActors` (show picker) takes precedence, then `useSelectedTokens` (canvas selection), then `allActors` (send everyone), otherwise `actors` is `null`. The picker opens with nothing checked and offers **Select All** / **Select None** buttons; cancelling it, or confirming with an empty selection, aborts the quick action without invoking the callback. `useSelectedTokens` likewise aborts with a warning when nothing is selected on the canvas.

`promptOptions` opens its popup *after* the actor list is settled, so a click that has nothing to act on fails before anything is typed into it. Both fields may be left blank; cancelling the popup aborts the action.

- Register during the `ready` hook (or later) so `game.pf1RollRequests` exists.
- The `callback` may be async; it is awaited, and the dialog is closed afterward only if `closeOnUse` is `true` (you can also call `app.close()` yourself at any time).
- Registered actions appear in **Configure Roll Options** and can be hidden there like the built-ins.
- `game.pf1RollRequests.unregisterQuickAction(key)` removes one; `game.pf1RollRequests.getQuickActions()` returns the current list.

## Skill ids

Skills are named by PF1 v12's full ids. A subskill is its parent's id, a dot, and its own:
`knowledge.arcana`, `craft.alchemy`. A request naming a skill that is in none of the world's
skill packs, and on no target's sheet, is refused with an error.

Up to version 1 of this module, which ran on PF1 v11, skills had three-letter ids. They are not
translated. The new ones:

| Old | New | Old | New | Old | New |
|---|---|---|---|---|---|
| `acr` | `acrobatics` | `int` | `intimidate` | `lor` | `lore` |
| `apr` | `appraise` | `kar` | `knowledge.arcana` | `per` | `perception` |
| `art` | `artistry` | `kdu` | `knowledge.dungeoneering` | `prf` | `perform` |
| `blf` | `bluff` | `ken` | `knowledge.engineering` | `pro` | `profession` |
| `clm` | `climb` | `kge` | `knowledge.geography` | `rid` | `ride` |
| `crf` | `craft` | `khi` | `knowledge.history` | `sen` | `senseMotive` |
| `dip` | `diplomacy` | `klo` | `knowledge.local` | `slt` | `sleightOfHand` |
| `dev` | `disableDevice` | `kna` | `knowledge.nature` | `spl` | `spellcraft` |
| `dis` | `disguise` | `kno` | `knowledge.nobility` | `ste` | `stealth` |
| `esc` | `escapeArtist` | `kpl` | `knowledge.planes` | `sur` | `survival` |
| `han` | `handleAnimal` | `kre` | `knowledge.religion` | `swm` | `swim` |
| `hea` | `heal` | `lin` | `linguistics` | `umd` | `useMagicDevice` |

Nothing else in the API changed. `rollMode` keeps its name and values: it describes the request
card, not a Foundry message mode.

## Checks stored on actions

A skill or ability check set on an action's sheet is stored on that action, at
`flags["pf1-roll-requests"].check`: `{ type, key, dc, description }`. The Foundry v13 versions
stored it on the item, at `flags["pf1-roll-requests"].checks[<actionId>]`. The first time a GM
loads the world, stored checks move to their actions. For compendiums, unlock them and run:

```js
await game.pf1RollRequests.migrateActionChecks({ packs: true });                // report only
await game.pf1RollRequests.migrateActionChecks({ packs: true, dryRun: false }); // write
```

## Spellcasting checks

`type: "spellcasting"` with `key: "concentration"` or `key: "cl"` requests a concentration
or caster level check. PF1 rolls both from a spellcasting profile: an actor with one rolls
from it, one with several is asked which (the last choice is offered first), and one with
none is told so and skipped. Aid Another is always off. The natural-20 gate uses the
actor's best profile.

```js
game.pf1RollRequests.createRequest({ type: "spellcasting", key: "concentration", dc: 17 });
```

## Sub-options

A check can carry **sub-options**: what a skill check is for ("Acrobatics, to jump") or
what a save is against ("Will, against fear and poison"). The roll is made with them, so
a bonus aimed at that use or category applies. Roll Requests owns no list of them; one
module per request type registers a **provider** that does.

```js
game.pf1RollRequests.registerSubOptions({
  id: "my-mod",
  types: ["save", "skill"],
  // The sub-options one check offers; [] means none.
  options: (type, key) => [{ id: "jump", label: "Jump", group: "Uses" }],
  // Optional: several at once (true) or one (false, the default).
  multiple: (type) => type === "save",
  // Optional: the ids a long list shows before "All tags…".
  common: (type, key) => ["fear", "poison"],
  // Optional: a full selector behind "All tags…"; resolves to ids, or null.
  pick: async (type, key, current) => [...current],
  // Required: options merged into rollSkill / rollSavingThrow when the check is rolled.
  // details.hidden: the request keeps its tags off the cards (hideTags).
  rollOptions: (type, key, ids, details) => ({ myTags: ids }),
  // Optional: ids implied by the card an auto-save request was made from.
  forMessage: (message) => [],
  // Optional: ids for a check about a creature, given PF1 creature type and subtype keys.
  forCreature: (type, key, { type: creatureType, subtypes }) => [],
  // Optional: notes the roll's sub-options produced, shown on the request card.
  notes: (type, key, roll) => [],
  // Optional: true lets the actor roll this trained-only skill without ranks for these ids.
  allowsUntrained: (type, key, ids, actor) => false,
});
```

- One provider per type; registering another for the same type replaces it with a
  console warning. `game.pf1RollRequests.unregisterSubOptions(id)` removes one.
- Register at `setup` or later.
- In the request dialog, a tile whose check has sub-options gets a small arrow. Hovering
  opens a list beside it, right-clicking keeps it open; clicking the tile itself is the
  plain check. Skills pick one; with `multiple`, ticks stay open for several.
- `createRequest({ tags })` and a targeted row's `check: { type, key, tags }` take ids
  directly. Ids the provider no longer offers are dropped from the dialog's remembered
  selection.
- Card titles name them: "Acrobatics (Jump)", "Will (against Fear, Poison)".
  `createRequest({ hideTags: true })` leaves them off the title and tells the provider
  (`details.hidden`), for checks whose tags would give something away.
- Monster Lore requests carry `forCreature`'s ids for the chosen type (and the reference
  monster's subtypes), hidden.
- `allowsUntrained` is asked when an actor without ranks rolls a trained-only skill, after
  the Knowledge DC 10 and `allowUntrained` exceptions; `true` lets the roll go ahead.
- Aid Another rolls never carry them. Apply Roll matches on the check alone.

### Authoring sub-options from another module

A module with its own save option can offer the same Save Against choice without knowing the
provider's vocabulary:

```js
const sub = game.pf1RollRequests.subOptions;
if (sub.available("save")) {
  sub.labels("save", "fort", ["poison"]);           // ["Poison"]
  const ids = await sub.pick("save", "fort", current, { locked: ["poison"], title: "Save Against" });
  sub.rollOptions("save", "fort", ids);             // spread into actor.rollSavingThrow
}
```

- `pick` resolves to the chosen ids without the `locked` ones, or `null` when dismissed.
- Requests and embeds take the ids as `tags`.
- A card with a PF1 save button that no action describes can name them in
  `flags["pf1-roll-requests"].saveTags` (`sub.CARD_FLAG`). Auto-save requests made from that card
  carry them, and so does the provider's own reading of the save button.

## Card Summaries (live aggregates)

A request can display a running aggregate line in its card — for example, a cumulative tally derived from every roll as results come in. Register a formatter and reference it by key on the request:

```js
// Register once (e.g. in your "ready" hook)
game.pf1RollRequests.registerSummary("monster-lore", (flags) => {
  const dc = flags.dc;
  let questions = 0;
  for (const r of Object.values(flags.rolledActors ?? {})) {
    if (dc != null && r.total >= dc) questions += 1 + Math.floor((r.total - dc) / 5);
  }
  return `<strong>Questions earned:</strong> ${questions}`;
});

// Then create a request that uses it
game.pf1RollRequests.createRequest({
  type: "skill", key: "knowledge.nature", dc: 18,
  mode: "multi",
  summaryKey: "monster-lore",
});
```

- The formatter receives the card's current `flags` (including `rolledActors`, `dc`, `rollMode`, etc.) and returns an HTML string, or `""` for nothing. **Recompute from the results each call** rather than accumulating — the formatter runs on every roll, so it stays correct through re-rolls or deletions.
- The summary is recomputed and re-rendered automatically on every roll result.
- **Player visibility follows `showResults`**: when results are hidden from players (`showResults: false`), the summary is GM-only; when results are public, players see it too.
- The summary slot is present in all card types (single, multi-check, and targeted).
- `game.pf1RollRequests.unregisterSummary(key)` removes a formatter.

## Excluding targets from an auto-save request

An action's chat card lists the tokens it was used against in `message.system.targets`, and the [auto-save request](README.md#auto-save-requests) turns that list into the card's roll rows. Sometimes a token belongs in that list — other modules read it as "who this action was used against", for instance Little Helper's apply-damage sanity check — but should *not* be asked to roll the check.

Set `excludeTargets` in the module's flag scope on the message, and those uuids are skipped when the card is built:

```js
// At message-creation time (e.g. from an ActionUse pipeline):
chatData["flags.pf1-roll-requests.excludeTargets"] = [token.document.uuid];

// Or on an existing message:
await message.setFlag("pf1-roll-requests", "excludeTargets", [token.document.uuid]);
```

- Values are **token uuids**, matching the entries in `message.system.targets`.
- Applies to the automatic conversion only — it does not affect requests you create yourself with `createRequest`, where you pass the actor list directly.
- If every target is excluded, no request card is created at all.
- The module never asks *why* a target was excluded; the caller decides.

The motivating case is a thrown splash weapon: the token taking the direct hit is a genuine target of the action, but only the creatures caught in the burst roll the Reflex save.

## Declaring a check on a card

The [auto-save request](README.md#auto-save-requests) finds a check in two places: a saving throw in `message.system.save`, or a skill or ability check configured on the action that posted the card. A module that posts its own PF1 action card (`type: "action"`, rendered from PF1's `attack-roll.hbs`) with no item behind it can name the check on the card instead:

```js
await ChatMessage.create({
  type: "action",
  content,                       // PF1's attack-roll.hbs, with the targets drawn
  system: { targets: tokenUuids, rolls, config },
  flags: {
    "pf1-roll-requests": {
      check: { type: "ability", key: "con", dc: 12 },
    },
  },
});
```

- `type` is `"ability"` or `"skill"`, and `key` the system key (`"con"`, `"perception"`). `dc` is a number or a formula; a formula resolves against empty roll data, since there is no actor. `name` overrides the check's title; `tags` are sub-option ids, as in `createRequest`.
- The card then gets what a configured check gets: the request in place of PF1's target list, with each target's row, defenses, **Roll All**, and results, plus a **Con check DC 12** button for selected tokens.
- A saving throw in `message.system.save` takes priority over a declared check.
- Like every auto-save request, it needs **Auto-Request Saving Throws** on and targets in `message.system.targets`, and is built by the GM's client. A target may be an actor uuid when the character has no token on the canvas: its row then has no token controls or defenses panel, and only the GM or the player whose assigned character it is can roll it, as with a dialog request's linked-actor rows.

## Embedded requests

A request normally *is* a card. It can instead be **embedded** — a live request placed inside a card another module owns, with neither module taking the other's card away from it.

This is a second, separate mechanism from the auto-save request that converts PF1 attack cards. That one works by rewriting `message.content`, which is right for converting a *finished* card once, and wrong for a host that redraws its card from its own flags on every render: the host's injections get snapshotted into the stored content and replayed forever, stale, and there is room for exactly one request per message. An embedded request **never reads or writes `message.content`**. Its state lives at `flags["pf1-roll-requests"].embeds.<slot>`, and it is drawn explicitly into an element the host supplies.

```js
// GM-side. Creates the request state; renders nothing by itself.
await game.pf1RollRequests.embed(message, {
  slot: "ce-crit-save",
  type: "save",
  key: "fort",
  dc: 22,
  mode: "targeted",
  targetedActors: [{ id: tokenDoc.id }],
  showDC: true,
  showResults: true,
  controls: false,
});

// Any client, from the host's own render hook, once its container exists.
await game.pf1RollRequests.renderEmbed(message, { slot: "ce-crit-save", into: element });
```

Two calls deliberately: **`embed()` owns state, `renderEmbed()` owns placement.** Because the host places the widget itself, from its own hook, after building the container, there is no hook-ordering dependency between the two modules and no retry loop.

| Call | Does |
|---|---|
| `embed(message, options)` | create the request state (GM only) |
| `renderEmbed(message, { slot, into })` | draw and bind it into `into`, replacing its contents (any client) |
| `getEmbed(message, slot)` | a copy of the slot's state, or `null` |
| `updateEmbed(message, slot, changes)` | patch state — a DC correction, a new target |
| `closeEmbed(message, slot, { lock })` | stop accepting rolls |
| `listEmbeds(message)` | the slot keys present on a message |

### Slots

A `slot` is the caller's key for one request on a host card. It is a flag key, so it must match `/^[\w-]+$/` — **no dots**, which Foundry would expand into nesting. Namespace it yourself, by convention, with something traceable to your module (`"ce-crit-save"`). Embedding onto a slot that already exists replaces it and logs a warning; a collision is never silent, but it is not prevented either.

### Options

`embed()` takes the `createRequest` option set minus the parts that are properties of *being a card*:

- no `flavor` or `description` — the host has its own header and prose;
- no `awaitResult` — a Promise held on one client dies on reload. Use the hook.
- `rollMode` is limited to `"roll"` and `"publicblind"`. The other two are whisper modes: they work by restricting who the *message* is delivered to, and an embed does not own the message. Passing one warns and falls back to `"roll"`; use `"publicblind"` to obscure the totals.

Two options are its own:

**`controls`** (default `true`). Setting it `false` strips the widget to its rows: no bulk action row (Roll All / Roll NPCs / Select All / Select Failed), no title, no GM mode footer. Those buttons exist because a whole-card request is usually a fireball against six tokens; an embedded one is usually a single target with a single row, where they are four buttons that each do what the one row already does. A `showDC` chip survives on its own, since a caller who asked for it meant it. `bulkRollTargeted(message, { slot })` stays available either way — suppressing the buttons is not the same as suppressing the capability.

**`mount`** — a CSS selector, resolved against the message's rendered element on this module's own render hook, to place the widget without a host hook of your own. A convenience path only: it can only find containers that already exist by the time our hook runs, and it skips silently when nothing matches. **Hosts that draw their card from flags should use `renderEmbed`.**

**`targetsOnly`** (default `false`). A target list with nothing to roll, the same widget **Replace All Target Lists** puts on a plain attack card: portrait rows, the defenses dropdown and the token controls, with no roll buttons. It needs only `targetedActors`; `type`, `key`, `dc` and the other check options are ignored. `name` titles it (default "Targets"), and `autoExpand` (default `true`) controls whether a sole target's defenses dropdown opens by itself. Useful for a host card that keeps its own target box away from the auto-conversion, such as a splash weapon's direct-hit section.

```js
await game.pf1RollRequests.embed(message, {
  slot: "my-direct-target",
  targetsOnly: true,
  controls: false,
  targetedActors: [{ id: tokenDoc.id }],
});
```

### Re-rendering

A roll writes to `flags["pf1-roll-requests"].embeds.<slot>.actorResults` and stops. Foundry re-renders the message, the host's render hook fires, the host rebuilds its block and calls `renderEmbed` again. No content update, no second re-render, and the host's own state and the request's stay independent.

Permissions are unchanged. `embed()` is GM-gated exactly like `createRequest`, and a player's roll crosses the existing socket to the GM — still the only writer to the message, and still serialised per message, so two embeds on one card cannot clobber each other.

### Results

`pf1RollRequests.rollComplete` carries **`slot`** in its payload, `null` for a whole-card request. Existing listeners that ignore it keep working; a host filters on it to pick out its own embed. `onResult` is accepted per embed and carries `slot` too, with the same caveat it already has: it lives in memory on the creating client, so a reload drops it. The hook is the durable channel.

### Closing

```js
await game.pf1RollRequests.closeEmbed(message, "ce-crit-save");                // remove the slot
await game.pf1RollRequests.closeEmbed(message, "ce-crit-save", { lock: true }); // keep the results
```

By default the slot is removed outright — the counterpart to `closeRequest`, for a request that has served its purpose. `renderEmbed` on a removed slot empties the container and returns `null`. With `lock: true` the state stays and is marked closed instead: the results remain on the host's card as a record, the roll buttons disappear, and a click racing the re-render is refused. Either way the slot's `onResult` stream is unregistered first, so a consumer never gets a terminal `"cancelled"` event for a request that completed.

`lockRequest` on the *host* message closes every embed on it as well — a card that stops accepting rolls should not still be handing them out. Deleting the message (or `closeRequest`) fires the terminal `"cancelled"` event on every stream it carried, each tagged with its own `slot`.

## Hook

`pf1RollRequests.rollComplete` fires whenever a roll is completed on a request card, passing the message ID, the `slot` (`null` unless the roll was on an [embedded request](#embedded-requests)), roll type, result data, and updated flags.

`pf1RollRequests.resultAmended` fires when a recorded result is [amended](#amending-a-result), passing `{ messageId, slot, key, amendment, result, flags }`, where `result` is the entry after the change. `rollComplete` does not fire for an amendment.
