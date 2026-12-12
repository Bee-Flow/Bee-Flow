// @typecheck strict
/**
 * App Studio catalog — the hard ceilings a definition is measured against.
 * canonicalize clamps to them and validate refuses past them.
 */

'use strict';

// The step error-handling bounds live with the step-tree helpers (mirrored to
// the editor), so the browser coordinator and the server read one number.
const { STEP_RETRY, MAX_TRANSACTION_STEPS } = require('../../shared/appDefinition/stepFlow.mjs');
// The parallel rules are shared with the browser coordinator the same way.
const { MAX_PARALLEL_BRANCHES } = require('../../shared/appDefinition/parallelRules.mjs');
// The client trigger bounds (schema 3) live with their shapes, for the same reason.
const { CLIENT_TRIGGER_LIMITS } = require('../../shared/appDefinition/clientTriggers.mjs');
// The budgets per screen and the screen count are settings of the installation (appBudgets.mts):
// the numbers here are their defaults, for the catalogue the editor reads.
const { BUDGET_DEFAULTS, appBudgets, definitionByteCeiling, assertWithinBudgets } = require('../appBudgets.mts');

// ---------------------------------------------------------------------------
// Hard ceilings (abuse guards; far above any real app)
// ---------------------------------------------------------------------------

const LIMITS = {
    // Screens in one app. The budgets hold per screen, so an app may be large.
    MAX_SCREENS: BUDGET_DEFAULTS.screens,          // STUDIO_APP_MAX_SCREENS
    MAX_SECTIONS_PER_SCREEN: 40,
    MAX_SCREEN_NODES: BUDGET_DEFAULTS.screenNodes,  // sections + components on ONE screen (STUDIO_APP_SCREEN_MAX_NODES)
    MAX_SCREEN_BYTES: BUDGET_DEFAULTS.screenBytes,  // one screen as stored JSON (STUDIO_APP_SCREEN_MAX_BYTES)
    MAX_ACTIONS: 200,            // was 60 (2026-11): per-document pipelines + helper actions
    // v3: section → container → container → container → container → leaf.
    // Raised from 5 because at 5 a `tab` could only hold LEAF components:
    // section → pane → tabs → tab → x left no room for a page_header (itself a
    // container, holding its buttons) inside the tab. "A tabbed pane with a
    // toolbar" is the most ordinary professional layout there is, and it was
    // the one shape the limit forbade.
    // 8 since 2026-11 (was 6): two wrapper levels over section→tabs→tab→modal→form→input.
    MAX_DEPTH: 8,
    MAX_STRING: 5000,            // any single string prop
    // The whole stored document (STUDIO_APP_MAX_DEFINITION_BYTES): it is still stored, checked and saved as one.
    get MAX_DEFINITION_BYTES() { return definitionByteCeiling(appBudgets()); },
    MAX_SELECT_OPTIONS: 100,
    MAX_TABLE_COLUMNS: 12,
    MAX_KEYVALUE_FIELDS: 20,
    MAX_STATIC_ROWS: 200,
    MAX_NAME_LEN: 80,
    // v2 additions
    MAX_FORMULA_LEN: 2000,             // any single formula expression string
    MAX_VALIDATIONS_PER_FIELD: 10,     // input.validations entries
    // Raised from 30/4 (2026-08-17). These were sized for hand-written button
    // flows, and a real document pipeline outgrew them: a quote-intake
    // "process with AI" action sat at exactly 29 steps and depth 4, so it
    // could not gain a single progress update, let alone the per-document read
    // loop it needed. The caps exist to keep ONE action comprehensible and to
    // bound the client-side dispatch loop, not to cap real work — and the true
    // runtime bound is MAX_ACTION_LOOP_ITERATIONS below, which is unchanged.
    // Depth matches MAX_DEPTH (component nesting) rather than inventing a
    // second number for "how deeply may things nest".
    // 120 since 2026-11-03 (was 60): a document pipeline with a per-document loop and its
    // progress updates sat at the old ceiling. One number for every app: there is no per-app limits mechanism.
    MAX_ACTION_STEPS: 120,             // steps in one action sequence (recursive count)
    MAX_ACTION_DEPTH: 8,               // sequence nesting: condition/loop/switch branches (8 since 2026-11, was 6; stays === MAX_DEPTH)
    MAX_ACTION_LOOP_ITERATIONS: 200,   // ceiling for loop.maxIterations
    // call_action (2026-11): an action runs another one as a subroutine. Three
    // levels keep a chain readable; a cycle is refused outright.
    MAX_CALL_DEPTH: 3,                 // call_action hops below the clicked action
    MAX_CALL_PARAMS: 20,               // call_action params map entries
    // Step error handling (2026-11): `retry` on a server step, `transaction` of record writes.
    MAX_STEP_RETRY_TIMES: STEP_RETRY.MAX_TIMES,             // retry.times
    MAX_STEP_RETRY_DELAY_MS: STEP_RETRY.MAX_DELAY_MS,       // retry.delayMs
    DEFAULT_STEP_RETRY_DELAY_MS: STEP_RETRY.DEFAULT_DELAY_MS,
    MAX_TRANSACTION_STEPS,                                  // record writes in one transaction
    // Background actions (2026-11): a sequence that runs as a server job.
    MAX_LOCK_KEY_LEN: 200,             // a resolved lockKey; longer keys are hashed
    MAX_PROGRESS_TEXT_LEN: 200,        // the progressVar text a job shows
    MAX_DEFERRED_EFFECTS: 10,          // toast/refresh steps a job replays at the end
    MAX_CLIENT_WAIT_SECONDS: 30,       // wait (schema 3): the longest pause the browser holds a sequence
    // Bulk writes (2026-11): update/delete_record with a filter, writeTo upsertKey/replaceWhere.
    MAX_BULK_WRITE_ROWS: 500,          // rows one filter-mode update/delete (or replaceWhere) may change
    MAX_WRITE_FILTER_CLAUSES: 20,      // clauses in a write filter / replaceWhere
    MAX_UPSERT_KEY_COLUMNS: 5,         // columns in writeTo.upsertKey
    MAX_DATA_GRID_COLUMNS: 20,         // data_grid columns
    // AI step limits (2026-11). Plain constants, not env: they decide whether a
    // definition is valid, and that must not differ per instance.
    MAX_AI_PROMPT_LEN: 32000,          // ai_generate prompt (was 8000)
    MAX_AI_SCHEMA_FIELDS: 40,          // aiSchema entries
    MAX_AI_SCHEMA_FIELD_DESC: 2000,    // one schema field description (was 500); for ai_extract it IS the instruction
    MAX_CONTEXT_SOURCES: 12,           // contextSources entries per AI step (was 4)
    MAX_CONTEXT_SOURCE_LABEL: 120,     // one contextSource label (was 60)
    MAX_AI_REPAIR_ROUNDS: 3,           // ai_generate / ai_extract repairRounds: extra model calls after failed checks
    MAX_CHART_SERIES: 12,              // chart series entries
    MAX_CHART_REFERENCES: 8,           // chart referenceLines / referenceBands entries —
                                       // a clinical range is one or two bands; past
                                       // eight the plot is annotation, not data
    MAX_CHART_INTERACTIONS: 40,        // chart interactions entries (one per other visual of the screen)
    MAX_CHART_DRILL_LEVELS: 6,         // chart drill levels (year, quarter, month, day and a few more)
    MAX_ROLES: 20,                     // def.roles entries
    MAX_NAVIGATE_PARAMS: 20,           // navigate params map entries
    MAX_KANBAN_COLUMNS: 12,            // kanban columns entries (the LITERAL list;
                                       // a bound columnsSource is capped at runtime)
    MAX_KANBAN_SWIMLANES: 12,          // kanban swimlanes entries (same split)
    MAX_KANBAN_CARD_FIELDS: 6,         // kanban cardFields entries — a card that
                                       // needs a 7th field wants the detail view
    MAX_RECORD_DETAIL_FIELDS: 30,      // record_detail fields entries
    MAX_FILTER_BAR_FIELDS: 8,          // filter_bar fields entries
    MAX_STEPPER_STEPS: 10,             // stepper steps entries
    // v2.2 — declared variables (definition.variables)
    MAX_VARIABLES: 30,                 // between MAX_ROLES (20) and MAX_ACTIONS (200):
                                       // a 40-screen app with per-screen filter
                                       // state plausibly wants 20-25.
    MAX_VARIABLE_DEFAULT_BYTES: 2048,  // one seeded record/list. Exists so the
                                       // error can name the variable instead of
                                       // "your app is too big" at 512KB.
    MAX_PARALLEL_BRANCHES,             // branches of one parallel step
    // The code step (schema 3): its source and its named inputs.
    MAX_CODE_STEP_CHARS: 20000,        // code: the JavaScript source
    MAX_CODE_STEP_INPUTS: 20,          // inputs: named bindings
    MAX_HTTP_STEP_ENTRIES: 30,         // http_request: entries in `query`, and in `headers`
    // Client triggers (schema 3): several actions per event, screen timers, watchers.
    MAX_ACTIONS_PER_EVENT: CLIENT_TRIGGER_LIMITS.MAX_ACTIONS_PER_EVENT,
    MIN_TIMER_SECONDS: CLIENT_TRIGGER_LIMITS.MIN_TIMER_SECONDS,
    MAX_TIMER_SECONDS: CLIENT_TRIGGER_LIMITS.MAX_TIMER_SECONDS,
    MAX_SCREEN_TIMERS: CLIENT_TRIGGER_LIMITS.MAX_SCREEN_TIMERS,
    MAX_WATCHERS: CLIENT_TRIGGER_LIMITS.MAX_WATCHERS,
    MAX_WATCHER_DEBOUNCE_MS: CLIENT_TRIGGER_LIMITS.MAX_WATCHER_DEBOUNCE_MS,
    MAX_ALLOWED_LINK_HOSTS: 50,        // definition.allowedLinkHosts entries (hosts an open_url formula may open)
    MAX_SECTION_TITLE_LEN: 80,         // section.title, the heading drawn above a section
    MAX_SECTION_NAME_LEN: 60,          // section.name, the builder-only label (as a screen name)
    // The app's own stylesheet (2026-11): design.customCss and a node's cssClass.
    MAX_CUSTOM_CSS_LEN: 20000,         // characters of design.customCss
    MAX_CSS_CLASS_LEN: 40,             // characters of node.cssClass
    // Value formatting (schema 3): definition.format and formatOptions. The cleaner is
    // server/shared/format/formatClean.mjs (FORMAT_LIMITS); formatLimits.test.js holds both equal.
    MAX_FORMAT_DECIMALS: 10,           // decimals / currencyDecimals
    MAX_FORMAT_PATTERN_LEN: 40,        // a date pattern ("dd-MM-yyyy")
    MAX_FORMAT_LANGUAGE_LEN: 35,       // a BCP 47 language tag
    MAX_FORMAT_TIME_ZONE_LEN: 64,      // an IANA time zone name
    // Conditional style (schema 3): node.styleWhen and columns[].cellStyle (componentSpecs/styleRuleShape.js).
    MAX_STYLE_WHEN_RULES: 6,           // rules in one node's styleWhen
    MAX_CELL_STYLE_RULES: 6,           // rules in one column's cellStyle
};

module.exports = {
    LIMITS,
    // The store refuses a definition over a budget with it (stores/studioApp/apps.js reads it here,
    // through componentSpecs, the one appStudio module the store already depends on).
    assertWithinBudgets,
};
