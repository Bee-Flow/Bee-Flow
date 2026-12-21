// @typecheck
/**
 * App Studio — validate an app definition before save / publish.
 *
 * Assumes canonicalize.js ran first (defaults filled, sloppy shapes repaired)
 * but never crashes on raw garbage — every check degrades to a structured
 * error instead. Record shape matches automation/validate.js:
 *
 *   { code, severity: 'error'|'warning', path, message, hint }
 *
 * Reference-resolution philosophy mirrors the automation validator: broken
 * STRUCTURE is an error; a field mapping whose input name doesn't resolve is
 * only a warning (the runtime resolves it to undefined safely, and it
 * shouldn't stop the user from saving a draft).
 *
 * opts.ownedDocuments (optional) — the owner's designed documents, so a
 *   fill_document step naming one they do not have is refused where it is
 *   written rather than at publish.
 * opts.ownedAutomations (optional, publish-time) — array of
 * { id, userId, isActive } or a Map keyed by id. When provided, every
 * run_automation.automationId must exist there and be active.
 *
 * opts.dataModel (optional) — the app's CANONICAL data model (dataModel.js
 * shape), or null when the app has no model yet. When present (i.e. not
 * undefined), every table/dataset/field reference in bindings and sequence
 * steps is cross-checked against it: binding.unknown_table /
 * binding.unknown_dataset / binding.unknown_field and step.unknown_table /
 * step.unknown_field. opts.datasets supplies the dataset ids (array of ids or
 * { id } records, or a Set). opts.dataRefsAsWarnings demotes those
 * data-reference findings to warnings (human draft saves must stay saveable);
 * publish passes them as hard errors. When opts.dataModel is undefined the
 * checks are skipped entirely — existing callers are untouched.
 *
 * opts.datatables (optional) — the Studio datatable ids that the app OWNER has (array of
 *   ids or { id } records, or a Set). A model table can fetch its rows from such a
 *   datatable (model.tables[].source); if this list is present, a datatableId that is not in
 *   it is a hard error WITH the id in it (binding.unknown_datatable). If the list is NOT
 *   present, it is a warning — also with the id in it. Silently skipping happens in neither
 *   case: that gives an app that publishes and shows an empty screen.
 */

'use strict';

const {
    ID_RE,
    expandStyleKnobs,
    sectionHeightIsDefinite,
    SCREEN_SPEC,
    SECTION_STYLE_KNOBS,
    LIMITS,
    VARIABLE_TYPES,
    VARIABLE_NAME_RE,
    RESERVED_VARIABLE_NAMES,
    coerceVariableDefault,
} = require('./componentSpecs');
const { collectVariableWrites } = require('./collectVariableRefs');
const { schemaNewerVerdict, checkSchemaVersion, validateRegisteredKeys } = require('./validate/versionAndKeys.mts');
const { isObject } = require('./validate/shared');
const {
    validateRoleRefs,
    validateAdvancedSizing,
    validateNode,
    collectReferencedActions,
} = require('./validate/nodes');
const { checkDesignAndNav, checkPublicAccess } = require('./validate/designChecks');
const { checkMailboxHooks } = require('./validate/mailboxHookCheck');
const { validateAction, DATASET_QUERY_OUTPUTS } = require('./validate/actions');
const { checkCallGraph } = require('./validate/callChecks.mts');
const { buildFieldTypes } = require('./validate/writeToKeyChecks.mts');
const { validateRolesAndCollect } = require('./validate/roles.mts');
const { checkSectionKeys } = require('./validate/sectionChecks.mts');

const ID_HINT = 'Ids must match <prefix>_<4-12 lowercase alphanumerics> with prefix scr/sec/cmp/act. Use newId() from componentSpecs.';

// The budgets per screen and the screen count (settings of the installation), checked before the
// deep walk so pathological blobs never reach the O(n) per-node checks.
const { budgetProblems, definitionByteCeiling } = require('./appBudgets.mts');

// ---------------------------------------------------------------------------
// Top level
// ---------------------------------------------------------------------------

function normalizeOwnedRecords(owned) {
    if (!owned) return null;
    if (owned instanceof Map) return owned;
    if (Array.isArray(owned)) {
        const map = new Map();
        for (const rec of owned) {
            if (isObject(rec) && typeof rec.id === 'string') map.set(rec.id, rec);
        }
        return map;
    }
    return null;
}

const normalizeOwnedAutomations = normalizeOwnedRecords;

/**
 * opts.ownedDocuments → documentId → record, or null.
 *
 * Accepts the catalog shape builderDocumentCatalog produces
 * ({ id, name, placeholders }) as well as a ready Map, so the builder can hand
 * over exactly what it already has.
 */
const normalizeOwnedDocuments = normalizeOwnedRecords;

// opts.knownTables / opts.knownDatasets → a Set of ids (publish-gate), or null
// (draft — references are warned, not errored). Accepts a Set, an array of
// strings, or an array of { id } records.
function normalizeIdSet(known) {
    if (!known) return null;
    if (known instanceof Set) return known;
    if (Array.isArray(known)) {
        const set = new Set();
        for (const x of known) {
            if (typeof x === 'string') set.add(x);
            else if (isObject(x) && typeof x.id === 'string') set.add(x.id);
        }
        return set;
    }
    return null;
}

/**
 * opts.datasets → Map(datasetId → measure query) for the entries that read measures
 * (datasetParams.datasetEntry `measureRead`); null when there are none.
 * @param {unknown} datasets
 * @returns {Map<string, Record<string, unknown>> | null}
 */
function measureDatasetsOf(datasets) {
    if (!Array.isArray(datasets)) return null;
    const map = new Map();
    for (const d of datasets) if (isObject(d) && typeof d.id === 'string' && isObject(d.measureRead)) map.set(d.id, d.measureRead);
    return map.size ? map : null;
}

// opts.dataModel → Map(tableId → Set(fieldKeys)), or null when the option was
// not supplied at all (checks skipped). A null/malformed model yields an
// EMPTY map — the app has no tables, so every reference is unknown.
function buildDataTables(dataModel) {
    if (dataModel === undefined) return null;
    const map = new Map();
    const tables = isObject(dataModel) && Array.isArray(dataModel.tables) ? dataModel.tables : [];
    for (const t of tables) {
        if (!isObject(t) || typeof t.id !== 'string' || !t.id) continue;
        const fields = new Set();
        for (const f of (Array.isArray(t.fields) ? t.fields : [])) {
            if (isObject(f) && typeof f.key === 'string' && f.key) fields.add(f.key);
        }
        map.set(t.id, fields);
    }
    return map;
}

/**
 * opts.dataModel → Map(tableId → source) for the tables that CARRY a `source`, and null if
 * the option was not passed.
 *
 * Only the second kind is in it. A table with its own storage has no `source`, so `Map.get`
 * returns undefined there — precisely the answer "this table belongs to the app itself". A
 * `source` that is not an object DOES stay in it: that must be reported, not quietly read as
 * own storage.
 */
function buildTableSources(dataModel) {
    if (dataModel === undefined) return null;
    const map = new Map();
    const tables = isObject(dataModel) && Array.isArray(dataModel.tables) ? dataModel.tables : [];
    for (const t of tables) {
        if (!isObject(t) || typeof t.id !== 'string' || !t.id) continue;
        if (t.source === undefined || t.source === null) continue;
        map.set(t.id, t.source);
    }
    return map;
}

// opts.dataModel.connectors → a Set of connector ids (data-model mode only; null when opts.dataModel was not
// supplied, so connector refs are warned not errored). A null/malformed model yields an EMPTY set — every ref is unknown.
function buildConnectorIds(dataModel) {
    if (dataModel === undefined) return null;
    const set = new Set();
    const connectors = isObject(dataModel) && Array.isArray(dataModel.connectors) ? dataModel.connectors : [];
    for (const c of connectors) {
        if (isObject(c) && typeof c.id === 'string' && c.id) set.add(c.id);
    }
    return set;
}

// The subset of one kind (httpRequestChecks.mts). A send_email step pointed at a REST connector would validate
// against dataConnectors and then fail at runtime with nothing an author could act on; an http_request step
// pointed at anything but a REST connector likewise.
const { connectorIdsOfKind } = require('./validate/httpRequestChecks.mts');

/**
 * definition.variables — structure only. Runs BEFORE the deep walk, because
 * validateFormula consults the resulting name set while walking.
 *
 * This is the defensive gate for canonical bytes handed in directly (the same
 * role the design/nav checks play): canonicalize repairs or drops anything
 * malformed, so in the normal save path none of these fire.
 * @param {(value: { code: string; severity: string; path: string; message: string; hint: string; }) => void} pushE
 */
function validateVariablesAndCollect(def, pushE) {
    const declared = new Map();
    if (def.variables === undefined) return declared;
    if (!Array.isArray(def.variables)) {
        pushE({ code: 'variables.invalid', severity: 'error', path: 'variables', message: 'variables must be an array of { name, label, type, default, description }.', hint: 'Omit the key entirely when the app has no variables.' });
        return declared;
    }
    if (def.variables.length > LIMITS.MAX_VARIABLES) {
        pushE({ code: 'variables.too_many', severity: 'error', path: 'variables', message: `App declares ${def.variables.length} variables — the maximum is ${LIMITS.MAX_VARIABLES}.`, hint: 'Remove unused variables.' });
    }
    def.variables.forEach((v, i) => {
        const path = `variables[${i}]`;
        if (!isObject(v) || typeof v.name !== 'string' || !v.name) {
            pushE({ code: 'variable.invalid', severity: 'error', path, message: 'Each variable needs a non-empty string name.', hint: 'Use { name, label, type, default, description }.' });
            return;
        }
        if (!VARIABLE_NAME_RE.test(v.name)) {
            pushE({ code: 'variable.name_invalid', severity: 'error', path: `${path}.name`, message: `Variable name ${JSON.stringify(v.name)} is not usable.`, hint: 'It has to be a single word a formula can write as vars.<name>: a letter or _ first, then letters, digits or _.' });
            return;
        }
        if (RESERVED_VARIABLE_NAMES.includes(v.name)) {
            pushE({ code: 'variable.name_reserved', severity: 'error', path: `${path}.name`, message: `${JSON.stringify(v.name)} is reserved.`, hint: v.name === 'filters' ? 'vars.filters belongs to the filter bar component — add a filter_bar and read vars.filters.<field>.' : 'true, false and null are literals, not names.' });
            return;
        }
        if (declared.has(v.name)) {
            pushE({ code: 'variable.duplicate', severity: 'error', path: `${path}.name`, message: `Duplicate variable ${JSON.stringify(v.name)}.`, hint: 'Variable names must be unique.' });
            return;
        }
        if (!VARIABLE_TYPES.includes(v.type)) {
            pushE({ code: 'variable.type_invalid', severity: 'error', path: `${path}.type`, message: `Unknown variable type ${JSON.stringify(v.type)}.`, hint: `Use one of: ${VARIABLE_TYPES.join(', ')}.` });
            return;
        }
        const { value, coerced } = coerceVariableDefault(v.type, v.default);
        if (coerced) {
            pushE({ code: 'variable.default_invalid', severity: 'error', path: `${path}.default`, message: `Starting value for ${JSON.stringify(v.name)} does not match its type (${v.type}).`, hint: `Expected ${v.type}; canonicalize would have adjusted it to ${JSON.stringify(value)}.` });
        }
        declared.set(v.name, v);
    });
    return declared;
}

/** Deep walk: screens → sections → nodes. */
function walkScreens(screens, ctx) {
    const { pushE } = ctx;
    screens.forEach((screen, si) => {
        const sp = `screens[${si}]`;
        if (!isObject(screen)) {
            pushE({ code: 'screen.not_object', severity: 'error', path: sp, message: 'Each screen must be an object.', hint: 'Remove the malformed entry.' });
            return;
        }
        if (typeof screen.name !== 'string' || !screen.name.trim()) {
            pushE({ code: 'screen.name_missing', severity: 'error', path: `${sp}.name`, message: 'Screen needs a non-empty name.', hint: 'It labels the nav entry.' });
        }
        if (screen.menuLabel != null && (typeof screen.menuLabel !== 'string' || screen.menuLabel.length > SCREEN_SPEC.menuLabel.maxLen)) {
            pushE({ code: 'screen.menu_label_invalid', severity: 'error', path: `${sp}.menuLabel`, message: 'A menu label must be at most 40 characters.', hint: 'Use a short name or clear the label.' });
        }
        if (screen.kind !== undefined && screen.kind !== null && !SCREEN_SPEC.kind.values.includes(screen.kind)) {
            pushE({ code: 'screen.kind_invalid', severity: 'error', path: `${sp}.kind`, message: `screen.kind ${JSON.stringify(screen.kind)} is not legal.`, hint: `Use ${SCREEN_SPEC.kind.values.filter((v) => v).map((v) => JSON.stringify(v)).join(', ')} or omit it.` });
        }
        if (screen.visibleToRoles !== undefined) validateRoleRefs(screen.visibleToRoles, `${sp}.visibleToRoles`, ctx);
        if (!Array.isArray(screen.sections)) {
            pushE({ code: 'screen.sections_invalid', severity: 'error', path: `${sp}.sections`, message: '`sections` must be an array.', hint: 'Every screen is a vertical stack of sections.' });
            return;
        }
        require('./validate/customBlockChecks.mts').checkReactBlockPlacement(screen, sp, ctx); // react_block per row, too many per screen
        screen.sections.forEach((section, ci) => {
            const secPath = `${sp}.sections[${ci}]`;
            if (!isObject(section)) {
                pushE({ code: 'section.not_object', severity: 'error', path: secPath, message: 'Each section must be an object.', hint: 'Remove the malformed entry.' });
                return;
            }
            if (!Array.isArray(section.children)) {
                pushE({ code: 'section.children_invalid', severity: 'error', path: `${secPath}.children`, message: 'Section `children` must be an array.', hint: 'Use [] for an empty section.' });
                return;
            }
            checkSectionKeys(section, secPath, ctx); // title, visibleWhen, visibleToRoles … (validate/sectionChecks.mts)
            // A section's own sizing, then what it hands its children (no `span` knob: only the height pair).
            const sectionKnobs = expandStyleKnobs(SECTION_STYLE_KNOBS);
            if (isObject(section.style)) {
                validateAdvancedSizing(section.style, `${secPath}.style`, ctx, {
                    what: 'the section', allowedKnobs: sectionKnobs,
                    parentHeightDefinite: false, parentLabel: 'screen', isSection: true,
                });
            }
            // A section IS the grid its children sit in — no wrapper in
            // between — so its own height is what they measure against, and
            // 'fill' counts here (the screen grows the full-height chain above
            // a fill section). 'always' is therefore the right route: whatever
            // height a section has, its children get.
            const sectionParent = {
                label: 'section',
                heightDefinite: sectionHeightIsDefinite(section.style),
                heightRoute: 'always',
            };
            section.children.forEach((node, ni) => validateNode(node, `${secPath}.children[${ni}]`, 2, null, ctx, sectionParent));
        });
    });
}

/** Actions (after the walk — mapping checks need the input names), then the variable warnings. */
function checkActionsAndVariables(actionsObj, screens, declaredVars, varWrites, ctx) {
    const { pushW } = ctx;
    if (actionsObj) {
        for (const [id, action] of Object.entries(actionsObj)) validateAction(id, action, `actions.${id}`, ctx);

        // An action nothing can reach. Not an error — an app may keep one around
        // while it is being wired up — but it is invisible, and "the button that
        // was never added" looks exactly like "the feature that does not work".
        // The support desk shipped with an assign action wired to nothing, so
        // its "My queue" screen was permanently empty and there was no way to
        // put anything in it.
        // checkCallGraph also checks call_action across actions; what a reachable action calls is reachable.
        const referenced = collectReferencedActions(screens, ctx.watchers);
        // Schema 3: a server trigger starts its action (definitionKeys/triggers.js), so that action is reachable.
        for (const trigger of (Array.isArray(ctx.triggers) ? ctx.triggers : [])) {
            if (trigger && typeof trigger === 'object' && typeof trigger.actionId === 'string') referenced.add(trigger.actionId);
        }
        const reached = checkCallGraph(actionsObj, ctx, referenced);
        for (const id of Object.keys(actionsObj)) {
            if (reached.has(id)) continue;
            pushW({
                code: 'action.unreachable', severity: 'warning', path: `actions.${id}`,
                message: `Action "${id}" is not wired to anything — no button, row or event can run it.`,
                hint: 'Wire it to a component event (onClick / onRowClick / onSubmit) or a row action, or remove it.',
            });
        }
    }

    // A write to a name no formula can read. `set_variable.name = "my var"`
    // lands in vars["my var"], while `vars.my var` is a parse error — so the
    // value is computed, stored, and never arrives anywhere. A WARNING, never
    // an error: published apps may already contain such a name, and they must
    // keep publishing.
    for (const { name, path, kind } of varWrites.invalid) {
        pushW({
            code: 'variable.write_unreferenceable', severity: 'warning', path,
            message: `${kind} writes "${name}", which no formula can read (vars.${name} is not a valid expression).`,
            hint: 'Use a single word: a letter or _ first, then letters, digits or _.',
        });
    }

    // Declared, but nothing reads it and nothing writes it. Same family as
    // action.unreachable: a thing that exists and does nothing reads as a
    // feature that is broken rather than one that was never finished.
    for (const [name] of declaredVars) {
        if (ctx.varReads.has(name) || varWrites.names.has(name)) continue;
        pushW({
            code: 'variable.unused', severity: 'warning', path: 'variables',
            message: `Variable "${name}" is declared but nothing reads or writes it.`,
            hint: 'Use it in a formula or a "Set a variable" step, or remove it.',
        });
    }
}

/** The shared context every phase of the walk reads (and the finding sinks). */
function buildValidationContext(def, opts, { pushE, pushW, actionIds, screenIds, roleIds, knownVars }) {
    return {
        pushE, pushW, actionIds, screenIds, roleIds,
        knownVars, watchers: def.watchers, triggers: def.triggers, // watchers and triggers: schema 3, their actions are reachable
        knownVarList: knownVars ? [...knownVars].filter((n) => n !== 'true' && n !== 'false' && n !== 'null').sort() : null,
        varReads: new Set(),
        modalIds: new Set(),
        formIds: new Set(),
        inputNamesByForm: new Map(),
        allInputNames: new Set(),
        ownedAutomations: normalizeOwnedAutomations(opts.ownedAutomations),
        // The OWNER's designed documents, for a fill_document step's id. Same
        // three-way meaning as ownedAutomations: null = the caller could not
        // tell (draft; references are not checked), a map = check against it.
        ownedDocuments: normalizeOwnedDocuments(opts.ownedDocuments),
        knownTables: normalizeIdSet(opts.knownTables),
        knownDatasets: normalizeIdSet(opts.knownDatasets),
        // Data-model mode (opts.dataModel !== undefined): tableId → Set of field keys, plus the known
        // dataset ids. null model = "no model yet" (every table/dataset reference is unknown); see the header.
        dataTables: buildDataTables(opts.dataModel),
        dataMeasureModel: opts.dataModel === undefined ? null : (opts.dataModel || {}), // a measures binding compiles against it
        dataFieldTypes: buildFieldTypes(opts.dataModel),
        dataRelationTargets: require('./validate/aggregateChecks.mts').buildRelationTargets(opts.dataModel),
        // The second table kind: tableId → model.tables[].source; empty when every table has its own storage.
        dataTableSources: buildTableSources(opts.dataModel),
        ...require('./validate/layerTableChecks.mts').layerCtx(opts.dataModel), // dataLayerTables: raw tables, which nothing of the app names
        // Column rights (field.access): which fields some role may not read or write. Null for a
        // model without any, so no reference is looked at twice.
        dataRestrictedFields: require('./validate/columnRightsChecks.mts').buildRestrictedFields(opts.dataModel),
        pendingWrites: [],
        // The Studio datatables that the OWNER has. Unlike opts.datasets this does NOT get an empty
        // collection when it is absent: "no list" and "an empty list" are different answers, and the
        // second would reject every linked table from a caller who never asked the question. Without
        // a list checkTableSource reports the id by name as a warning; with a list it is a hard error.
        knownDatatables: normalizeIdSet(opts.datatables),
        dataDatasets: opts.dataModel !== undefined ? (normalizeIdSet(opts.datasets) || new Set()) : null,
        // The saved datasets that read measures, by id: a chart on one draws the columns they answer (validate/measureBinding.mts).
        dataMeasureDatasets: measureDatasetsOf(opts.datasets),
        // Publication: a chart on measures with one stale series but data in another is a warning (measureBinding.mts).
        partialChartsAsWarnings: opts.partialChartsAsWarnings === true,
        // Connector ids ride on the data model itself (model.connectors[]), so
        // the publish gate — which already passes opts.dataModel — verifies them
        // with no extra plumbing. binding.unknown_connector mirrors dataset.
        dataConnectors: buildConnectorIds(opts.dataModel),
        dataMailboxConnectors: connectorIdsOfKind(opts.dataModel, 'mailbox'),
        dataRestConnectors: connectorIdsOfKind(opts.dataModel, 'rest'),
        dataRefsAsWarnings: !!opts.dataRefsAsWarnings,
        // The per-app AI-browsing opt-in (HUMAN-set — see canonicalize), consulted per ai_browse step: a step
        // in an app whose flag is off is an authoring error the builder must surface, not a runtime surprise.
        aiBrowsingEnabled: def.aiBrowsing?.enabled === true,
        ...require('./validate/serverScopeChecks.mts').since3Ctx(def), // allowedLinkHosts (HUMAN-set hosts an open_url formula may open), serverScopeWide
        actions: isObject(def.actions) ? def.actions : null,
    };
}

function validateAppDefinition(def, opts = {}) {
    /**
     * @type {{ code: string; severity: string; path: string; message: string; hint: string; }[]}
     */
    const errors = [];
    const warnings = [];
    const pushE = (/** @type {{ code: string; severity: string; path: string; message: string; hint: string; }} */ rec) => errors.push(rec);
    const pushW = (rec) => warnings.push(rec);

    if (!isObject(def)) {
        return {
            ok: false,
            errors: [{ code: 'shape.not_object', severity: 'error', path: '', message: 'Definition must be an object.', hint: 'Pass the JSON produced by canonicalizeAppDefinition.' }],
            warnings: [],
        };
    }

    // ── Basic shape ──────────────────────────────────────────────────────
    const newer = schemaNewerVerdict(def);
    if (newer) return newer;
    checkSchemaVersion(def, pushE);
    const metaName = isObject(def.meta) ? def.meta.name : undefined;
    if (typeof metaName !== 'string' || !metaName.trim()) {
        pushE({ code: 'meta.name_missing', severity: 'error', path: 'meta.name', message: 'meta.name must be a non-empty string.', hint: 'Give the app a name.' });
    } else if (metaName.length > LIMITS.MAX_NAME_LEN) {
        pushE({ code: 'meta.name_too_long', severity: 'error', path: 'meta.name', message: `meta.name is ${metaName.length} chars — the maximum is ${LIMITS.MAX_NAME_LEN}.`, hint: 'Shorten the name.' });
    }
    const screens = Array.isArray(def.screens) ? def.screens : [];
    if (!Array.isArray(def.screens) || def.screens.length === 0) {
        pushE({ code: 'screens.missing', severity: 'error', path: 'screens', message: '`screens` must be a non-empty array.', hint: 'An app needs at least one screen.' });
    }
    const actionsObj = isObject(def.actions) ? def.actions : null;
    if (def.actions !== undefined && actionsObj === null) {
        pushE({ code: 'actions.invalid', severity: 'error', path: 'actions', message: '`actions` must be an object map of { actionId: action }.', hint: 'Run the definition through canonicalize.' });
    }

    // ── LIMITS ceilings (fail fast — skip the deep walk on abuse) ────────
    let bytes = 0;
    try { bytes = Buffer.byteLength(JSON.stringify(def), 'utf8'); }
    catch {
        pushE({ code: 'shape.unserializable', severity: 'error', path: '', message: 'Definition is not JSON-serializable.', hint: 'Remove circular references / non-JSON values.' });
        return { ok: false, errors, warnings };
    }
    const capErrorsBefore = errors.length;
    const ceiling = definitionByteCeiling();
    if (bytes > ceiling) {
        pushE({ code: 'shape.too_large', severity: 'error', path: '', message: `Definition is ${bytes} bytes — this installation's maximum is ${ceiling} (STUDIO_APP_MAX_DEFINITION_BYTES).`, hint: 'Trim large static values; bind data from automations instead of inlining it.' });
    }
    screens.forEach((screen, i) => {
        if (isObject(screen) && Array.isArray(screen.sections) && screen.sections.length > LIMITS.MAX_SECTIONS_PER_SCREEN) {
            pushE({ code: 'screen.too_many_sections', severity: 'error', path: `screens[${i}].sections`, message: `Screen has ${screen.sections.length} sections — the maximum is ${LIMITS.MAX_SECTIONS_PER_SCREEN}.`, hint: 'Merge sections.' });
        }
    });
    for (const problem of budgetProblems(def)) pushE({ ...problem, severity: 'error' });
    const actionCount = actionsObj ? Object.keys(actionsObj).length : 0;
    if (actionCount > LIMITS.MAX_ACTIONS) {
        pushE({ code: 'shape.too_many_actions', severity: 'error', path: 'actions', message: `App has ${actionCount} actions — the maximum is ${LIMITS.MAX_ACTIONS}.`, hint: 'Remove unused actions.' });
    }
    if (errors.length > capErrorsBefore) return { ok: false, errors, warnings };

    // ── Id collection: format + GLOBAL uniqueness ─────────────────────────
    const idSeen = new Map(); // id → path of first occurrence
    /**
     * @param {string} id
     * @param {string} path
     * @param {string} what
     */
    const checkId = (id, path, what) => {
        if (typeof id !== 'string' || !ID_RE.test(id)) {
            pushE({ code: 'id.format', severity: 'error', path, message: `${what} id ${JSON.stringify(id)} is invalid.`, hint: ID_HINT });
        } else if (idSeen.has(id)) {
            pushE({ code: 'id.duplicate', severity: 'error', path, message: `Duplicate id "${id}" (first used at ${idSeen.get(id)}) — ids are globally unique.`, hint: 'Re-key one of the entities with newId().' });
        } else {
            idSeen.set(id, path);
        }
    };

    const screenIds = new Set();
    const actionIds = new Set();
    // Actions first so node event checks can resolve against them.
    if (actionsObj) {
        for (const key of Object.keys(actionsObj)) {
            checkId(key, `actions.${key}`, 'Action');
            if (typeof key === 'string') actionIds.add(key);
        }
    }
    /**
     * @param {string} path
     * @param {number} depth
     */
    const collectNodeIds = (node, path, depth) => {
        if (!isObject(node) || depth > LIMITS.MAX_DEPTH + 1) return;
        checkId(node.id, `${path}.id`, 'Component');
        if (Array.isArray(node.children)) node.children.forEach((c, i) => collectNodeIds(c, `${path}.children[${i}]`, depth + 1));
    };
    screens.forEach((screen, si) => {
        if (!isObject(screen)) return;
        checkId(screen.id, `screens[${si}].id`, 'Screen');
        if (typeof screen.id === 'string') screenIds.add(screen.id);
        if (!Array.isArray(screen.sections)) return;
        screen.sections.forEach((section, ci) => {
            if (!isObject(section)) return;
            checkId(section.id, `screens[${si}].sections[${ci}].id`, 'Section');
            if (Array.isArray(section.children)) {
                section.children.forEach((n, ni) => collectNodeIds(n, `screens[${si}].sections[${ci}].children[${ni}]`, 2));
            }
        });
    });

    // ── homeScreenId ──────────────────────────────────────────────────────
    if (screens.length && !screenIds.has(def.homeScreenId)) {
        pushE({ code: 'home.unresolved', severity: 'error', path: 'homeScreenId', message: `homeScreenId ${JSON.stringify(def.homeScreenId)} does not resolve to a screen.`, hint: 'Point it at one of the screen ids.' });
    }

    checkDesignAndNav(def, screens, pushE, pushW);

    // ── Roles (v2 — key list; refs elsewhere resolve against these) ───────
    const roleIds = validateRolesAndCollect(def, pushE);
    const declaredVars = validateVariablesAndCollect(def, pushE);
    // Writes must be known BEFORE the walk: validateFormula consults the
    // set while walking to decide whether a `vars.<name>` read is a typo.
    const varWrites = collectVariableWrites(def);
    // The check stays OFF for an app that declares nothing, so no existing
    // app gains a warning it did not have before the check existed.
    const knownVars = declaredVars.size
        ? new Set([...declaredVars.keys(), ...varWrites.names, ...RESERVED_VARIABLE_NAMES])
        : null;

    const ctx = buildValidationContext(def, opts, { pushE, pushW, actionIds, screenIds, roleIds, knownVars });
    walkScreens(screens, ctx);
    require('./validate/codeComponentChecks.mts').checkCodeComponents(def, opts.dataModel, ctx, require('./validate/bindings').validateBinding);
    // Schema 3 variable keys: before the unused check, so a derived formula's reads count.
    require('./validate/variableChecks.mts').checkVariableBehaviour(def, declaredVars, varWrites.names, ctx);

    checkActionsAndVariables(actionsObj, screens, declaredVars, varWrites, ctx);
    checkMailboxHooks(opts.dataModel, actionsObj, pushE);
    require('./validate/formulaFieldTypes.mts').checkFormulaFieldTypes(def, opts.dataModel, ctx); // a text field used as a number
    if (isObject(def.publicAccess)) checkPublicAccess(def, pushE, pushW);
    validateRegisteredKeys(def, pushE, pushW, opts);
    require('./validate/columnRightsChecks.mts').reportRestrictedWrites(ctx, errors.length ? null : def);

    return { ok: errors.length === 0, errors, warnings };
}

module.exports = {
    validateAppDefinition,
    // The reachability walk, shared with appStudio/publicAccess.js so "which
    // actions can this set of screens run?" has ONE answer. A second copy is
    // exactly how a public surface drifts wider than the validated one.
    collectReferencedActions,
    // The dataset_query writeTo vocabulary — shared with datasetQueryStep so
    // the executor's row shape and the validator's list cannot drift.
    DATASET_QUERY_OUTPUTS,
};

/**
 * @typedef {import('./validate/shared').Finding} Finding
 * @typedef {import('./validate/shared').ValidationCtx} ValidationCtx
 * @typedef {(finding: Finding) => void} PushFinding
 * @typedef {{ ownedAutomations?: unknown, ownedDocuments?: unknown, knownTables?: unknown, knownDatasets?: unknown, dataModel?: unknown, datasets?: unknown, datatables?: unknown, dataRefsAsWarnings?: boolean, partialChartsAsWarnings?: boolean, assetIds?: unknown }} ValidateOpts
 */
