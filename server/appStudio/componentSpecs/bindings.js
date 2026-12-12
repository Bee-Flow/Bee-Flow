// @typecheck strict
/**
 * App Studio catalog — the binding kinds and the formula scope: which value
 * shapes a prop or step field may carry, and which roots an expression may read.
 */

'use strict';

// ---------------------------------------------------------------------------
// Bindings & actions
// ---------------------------------------------------------------------------

// v1 binding kinds: static, actionResult. v2 adds data-oriented kinds:
//   formula   — { kind:'formula', expr }               (compiled, never executed)
//   record    — { kind:'record', tableId, recordId?, path? }
//   records   — { kind:'records', tableId, filter?, sort?, limit? }
//   dataset   — { kind:'dataset', datasetId, params? }
//   connector — { kind:'connector', connectorId, params? }  where each param is
//               a literal or { kind:'formula', expr } (client-resolved, then
//               POSTed to the connector-run endpoint — the connector executes
//               acts-as-owner server-side).
//   aggregate  — { kind:'aggregate', tableId, filter?, groupBy?, aggregates?,
//               sort?, limit?, pick? }. groupBy/aggregates use EXACTLY the
//               descriptor the server's compileAggregate already validates, so
//               there is no second vocabulary to keep in sync. This is what
//               makes "count per status" or "median first response" one binding
//               instead of an automation.
//   measures  — { kind:'measures', measures, by?, filters?, params?, sort?, limit?, range?, topN? }:
//               the numbers of the data model's measures (appStudio/measureRead.mts), since schema 4,
//               an entry a key or { measure, variant?, share?, ignore?, as? } (measureVariants.mts).
const BINDING_KINDS = ['static', 'actionResult', 'formula', 'record', 'records', 'dataset', 'connector', 'aggregate', 'measures'];
// A binding kind added after the base is listed here with the schema version
// that introduced it ({ kind: 3 }); BINDING_KINDS is a list of names and has no
// entry to carry it. Null-prototype: only own keys are kinds.
/** @type {Record<string, number>} */
const BINDING_KIND_SINCE = Object.create(null);
// What the AI builder reads about a kind listed in BINDING_KIND_SINCE: { kind: { shape, description } }.
// `shape` is the binding as the catalogue writes one ('{ "kind": "…", "tableId": "<tbl_…>" }'),
// `description` one sentence on what it resolves to. The base kinds are prompt text, not entries here.
/** @type {Record<string, { shape: string, description: string }>} */
const BINDING_KIND_DOCS = Object.create(null);
BINDING_KIND_SINCE.measures = 4;
BINDING_KIND_DOCS.measures = {
    shape: '{ "kind": "measures", "measures": ["<measure key>"], "by": [{ "path": "customer.region" } | { "date": "<date field>", "level": "month" }], "filters": [{ "field": "status", "op": "eq", "value": "paid" }], "params": { "<name>": 0.1 }, "sort": [{ "by": "<key>", "dir": "desc" }], "limit": 12 }',
    description: 'The numbers of the data model\'s measures, for the viewer. One row per group of the by entries, with a column per measure entry. '
        + 'An entry may be { "measure": "<key>", "variant": { "accumulate": "ytd" | "qtd" | "mtd" | "running" | { "rolling": { "n": 12, "level": "month" } }, "compare": "previousPeriod" | "previousYear", "as": "value" | "change" | "changePct", "toDate": true }, "as": "<column>" } '
        + '(time variants need the app\'s calendar and a date split or a range) or { "measure": "<key>", "share": "total" | "parent" | "all", "ignore": ["<filter path>"] }. '
        + '"range": "thisFiscalYear" | "last12Months" | … | { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" } reads a period of the calendar; '
        + '"topN": { "n": 5, "by": "<measure column>", "others": true } keeps the first n groups of the one split and folds the rest into a row with "_others" true. '
        + 'A split by a date on the calendar gives every period, an empty one as 0, and the levels fiscalYear, fiscalQuarter and fiscalPeriod.',
};
const INPUT_MAPPING_KINDS = ['static', 'field'];

// The ONLY root identifiers a formula/filter expression may reference. A root
// outside this set is a WARNING (unknown_formula_root) — the expr still
// compiles, but it will resolve to undefined at runtime. Keep in lockstep with
// the runtime scope object the executor (sibling wave) builds.
const FORMULA_SCOPE_ROOTS = [
    'actions',      // { [actionId]: <last result> }
    'form',         // current form field values
    'forms',        // { [formName]: values }
    'screen',       // current screen params
    'vars',         // set_variable state
    'item',         // current repeater/loop item
    'index',        // current repeater/loop index
    'value',        // current field/binding value
    'params',       // call_action params inside a called action ({} otherwise)
    'error',        // inside a step's onError handler: { message, step, code, attempts } (null otherwise)
    'currentUser',  // { id, name, roles, ... }
    'records',      // { [tableId]: rows }
    'datasets',     // { [datasetId]: rows }
    'connectors',   // { [connectorId]: rows } — external connector results
    'now',          // Date.now() ms
    'today',        // ISO date string
];

// Scope roots added after the base (schema 3 or later). Not in FORMULA_SCOPE_ROOTS: that
// list is prompt text and catalogue bytes. A root here is known to the validator; a
// `clientOnly` one is filled by the browser only, so a server step reading it gets a warning.
//   ui — the state components keep on screen: ui.tabs.<id>.active, ui.modals.<id>.open,
//        ui.selection.<id> (documented with the set_ui step, steps/set_ui.js).
/** @type {Readonly<Record<string, Readonly<{ since: number, clientOnly: boolean }>>>} */
const EXTENSION_SCOPE_ROOTS = Object.freeze({
    ui: Object.freeze({ since: 3, clientOnly: true }),
    // trigger — what started a run nobody started by hand: trigger.kind and the fields of that kind under
    //           trigger.<kind> (trigger.record.*, trigger.webhook.*; appStudio/triggers/triggerScope.mts).
    //           Filled by the server only; absent everywhere else.
    trigger: Object.freeze({ since: 3, clientOnly: false }),
});

/**
 * The `currentUser` attributes a formula may read.
 *
 * Lives here — with the rest of the vocabulary — rather than next to the
 * executor, because BOTH sides need it: actionExecutor.buildServerScope builds
 * exactly these keys, and validate.js rejects a formula that asks for anything
 * else. They drifted once already: the editor's scope panel offered
 * `currentUser.name`, the browser resolved it, and the server had only `id` and
 * `roles` — so every audit row an action wrote recorded an empty "Who", and
 * nothing anywhere said so.
 */
const CURRENT_USER_KEYS = ['id', 'name', 'email', 'roleKey', 'isOwner', 'roles'];

// Columns one `orderBy` may name (queryCompilerOrder.MAX_ORDER_BY; bindings.lockstep.test.js holds the two together).
const MAX_ORDER_BY = 3;

module.exports = {
    MAX_ORDER_BY,
    BINDING_KINDS,
    BINDING_KIND_SINCE,
    BINDING_KIND_DOCS,
    INPUT_MAPPING_KINDS,
    FORMULA_SCOPE_ROOTS,
    CURRENT_USER_KEYS,
    EXTENSION_SCOPE_ROOTS,
};
