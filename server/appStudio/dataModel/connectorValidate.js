// @typecheck
/**
 * App Studio data model — the persisted-shape gate for model.connectors[]: url
 * templates, chains, sync blocks (children + dependents) and the mailbox kind.
 */

'use strict';

const { isPlainObject } = require('./shared');
const { planRetention } = require('./retentionPlan');
const { validateRestBody } = require('../connectors/restBody.mts');
const { validateSyncChildren, validateSyncDependents } = require('./connectorSyncTables');
const {
    CONNECTOR_KINDS,
    MAX_CONNECTOR_ROWS,
    DATA_LIMITS,
    KEY_RE,
    CONNECTOR_ID_RE,
    CONNECTOR_PARAM_KEY_RE,
    CONNECTOR_INTEGRATION_ID_RE,
    CONNECTOR_SECRET_KEY_RE,
    MAX_CONNECTOR_PARAMS,
    MAX_CHAIN_STEPS,
    SOURCE_PATH_RE,
    CHAIN_MERGE_MODES,
    SYNC_MODES,
    SYNC_INCREMENTAL_FORMATS,
    minSyncMinutes,
    MAILBOX_PROVIDERS,
    MAILBOX_MODES,
    MAILBOX_EMAIL_RE,
    MAX_MAILBOX_QUERY_LEN,
    MAX_MAILBOX_CONNECTORS,
    MAILBOX_KEY_FIELD,
    MAILBOX_THREAD_KEY_FIELD,
    MAX_MAILBOX_RETENTION_DAYS,
} = require('./vocabulary');
const { planOutlookQuery } = require('../../core/integrations/outlookQuery.mts');
const { mailboxFolderErrors } = require('./mailboxFolderName.mts');

// A REST url TEMPLATE: https-only, host fixed by the owner (never templated),
// and every {placeholder} must be a declared param. Mirrors the runtime guards
// in connectors.js runRestConnector so what validates here also runs there.
/**
 * @param {string} where
 * @param {string[]} errors
 */
function validateConnectorUrl(url, declaredKeys, where, errors) {
    /** @type {URL} */
    let probeUrl;
    try {
        const probe = String(url).replace(/\{[a-zA-Z0-9_]+\}/g, '0');
        probeUrl = new URL(probe);
    } catch {
        errors.push(`${where}.url is not a valid https URL template`);
        return;
    }
    if (probeUrl.protocol !== 'https:') errors.push(`${where}.url must be https`);
    // The scheme://host[:port] authority may not contain a placeholder — a
    // viewer param must never be able to steer the host.
    const authorityPart = String(url).split(/[/?#]/).slice(0, 3).join('/');
    if (/\{[a-zA-Z0-9_]+\}/.test(authorityPart)) errors.push(`${where}.url may not template the host`);
    const placeholders = [...String(url).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]);
    for (const p of placeholders) {
        if (!declaredKeys.has(p)) errors.push(`${where}.url references undeclared param {${p}} — add it to params[]`);
    }
}

/**
 * A connector's CHAIN — follow-up actions run once per row of the previous step
 * ("read each message that search found", "download each attachment that read
 * found"). Validated here because a chain multiplies calls made with the
 * OWNER's credentials, so its shape must be bounded before it is ever persisted.
 *
 *   chain: [{ tool, argsFrom?, fixedArgs?, expand?, ownTable?, merge?, alias? }]
 *
 * `argsFrom` maps a parameter of the follow-up tool to a path on the CURRENT
 * row. Nothing here can name a credential — the same inline-secret refusal that
 * guards the top level is applied to every step's fixedArgs by the caller.
 * @param {string} where
 * @param {string[]} errors
 */
function validateConnectorChain(chain, where, errors) {
    if (chain === undefined) return;
    if (!Array.isArray(chain)) { errors.push(`${where}.chain must be an array of follow-up steps`); return; }
    if (chain.length > MAX_CHAIN_STEPS) {
        errors.push(`${where}.chain has too many steps: ${chain.length} > ${MAX_CHAIN_STEPS}`);
    }
    for (const [si, step] of chain.entries()) {
        const sw = `${where}.chain[${si}]`;
        if (!isPlainObject(step)) { errors.push(`${sw} must be an object`); continue; }
        if (typeof step.tool !== 'string' || !step.tool) errors.push(`${sw} requires a tool name`);
        if (step.argsFrom !== undefined) {
            if (!isPlainObject(step.argsFrom)) {
                errors.push(`${sw}.argsFrom must be an object { param: rowPath }`);
            } else {
                for (const [param, path] of Object.entries(step.argsFrom)) {
                    if (!CONNECTOR_PARAM_KEY_RE.test(param)) {
                        errors.push(`${sw}.argsFrom key "${param}" must match ${CONNECTOR_PARAM_KEY_RE}`);
                    }
                    if (typeof path !== 'string' || !SOURCE_PATH_RE.test(path)) {
                        errors.push(`${sw}.argsFrom["${param}"] must be a field path on the previous step's rows`);
                    }
                }
            }
        }
        if (step.fixedArgs !== undefined && !isPlainObject(step.fixedArgs)) {
            errors.push(`${sw}.fixedArgs must be an object`);
        }
        if (step.expand !== undefined && step.expand !== null
            && (typeof step.expand !== 'string' || !SOURCE_PATH_RE.test(step.expand))) {
            errors.push(`${sw}.expand must be a field path to fan out over`);
        }
        // "Keep this step's result in its own table, linked to the previous
        // one." An expanding step ALREADY opens a table of its own, so the two
        // together are a contradiction rather than a stronger request — said
        // out loud instead of silently picking one.
        if (step.ownTable !== undefined && typeof step.ownTable !== 'boolean') {
            errors.push(`${sw}.ownTable must be true or false`);
        }
        if (step.ownTable === true && typeof step.expand === 'string' && step.expand) {
            errors.push(`${sw} cannot both expand and be its own table — expanding already gives it one`);
        }
        if (step.merge !== undefined && !CHAIN_MERGE_MODES.includes(step.merge)) {
            errors.push(`${sw}.merge must be one of ${CHAIN_MERGE_MODES.join(', ')}`);
        }
        if (step.merge === 'nest' && (typeof step.alias !== 'string' || !CONNECTOR_PARAM_KEY_RE.test(step.alias))) {
            errors.push(`${sw}.alias is required for merge:'nest' and must be an identifier`);
        }
    }
}

/**
 * A connector's SYNC block — "keep these rows in an app table".
 *
 * The load-bearing rule is that `sync.tableId` must resolve to a table in THIS
 * model. That single check does double duty: it rejects a dangling reference,
 * and it makes deleting a table that a connector fills a validation failure
 * instead of a silently broken sync that errors nightly.
 *
 * Runtime state (last run, watermark, cursor) deliberately lives in Postgres
 * (studio_app_connector_sync), never here — writing it into the model would
 * churn model_version under the open editor on every refresh.
 */
// `kind` is optional and trailing so every existing call site keeps working; it
// only selects the schedule floor (see minSyncMinutes). `tablesById` (also
// trailing, also optional) carries the tables' field metadata — dependents are
// validated against real columns, which a bare id-set cannot answer.
/**
 * @param {string} where
 * @param {string[]} errors
 */
function validateConnectorSync(sync, tableIds, where, errors, kind = null, tablesById = null) {
    if (sync === undefined) return;
    if (!isPlainObject(sync)) { errors.push(`${where}.sync must be an object`); return; }

    if (typeof sync.tableId !== 'string' || !sync.tableId) {
        errors.push(`${where}.sync requires the tableId of the table it fills`);
    } else if (!tableIds.has(sync.tableId)) {
        errors.push(`${where}.sync.tableId "${sync.tableId}" is not a table in this app — the connector fills it, so it cannot be removed while the connector exists`);
    }

    if (sync.mode !== undefined && !SYNC_MODES.includes(sync.mode)) {
        errors.push(`${where}.sync.mode must be one of ${SYNC_MODES.join(', ')}`);
    }
    if (sync.mode === 'upsert' && (typeof sync.keyField !== 'string' || !SOURCE_PATH_RE.test(sync.keyField))) {
        errors.push(`${where}.sync.keyField is required for mode 'upsert' — it is the field that identifies a row`);
    }
    if (sync.keyField !== undefined && sync.mode !== 'upsert'
        && (typeof sync.keyField !== 'string' || !SOURCE_PATH_RE.test(sync.keyField))) {
        errors.push(`${where}.sync.keyField must be a field path`);
    }

    if (sync.incremental !== undefined && sync.incremental !== null) {
        const inc = sync.incremental;
        const iw = `${where}.sync.incremental`;
        if (!isPlainObject(inc)) {
            errors.push(`${iw} must be an object { field, param?, format? }`);
        } else {
            if (typeof inc.field !== 'string' || !SOURCE_PATH_RE.test(inc.field)) {
                errors.push(`${iw}.field must be the field path carrying the last-changed stamp`);
            }
            if (inc.param !== undefined && inc.param !== null && !CONNECTOR_PARAM_KEY_RE.test(String(inc.param))) {
                errors.push(`${iw}.param must be the name of a parameter on the action`);
            }
            if (inc.format !== undefined && !SYNC_INCREMENTAL_FORMATS.includes(inc.format)) {
                errors.push(`${iw}.format must be one of ${SYNC_INCREMENTAL_FORMATS.join(', ')}`);
            }
        }
    }

    if (sync.schedule !== undefined && sync.schedule !== null) {
        const sch = sync.schedule;
        const sw = `${where}.sync.schedule`;
        if (!isPlainObject(sch)) {
            errors.push(`${sw} must be an object { everyMinutes } or { cron, tz? }`);
        } else if (sch.cron !== undefined && sch.cron !== null) {
            // Validated with the SAME parser the automation scheduler uses, so a
            // cron the editor accepts is one the job can actually schedule.
            /** @type {string | null} */
            let next = null;
            try { next = require('../../core/scheduling/cron').nextRunAt(String(sch.cron), typeof sch.tz === 'string' ? sch.tz : undefined); } catch { next = null; }
            if (!next) errors.push(`${sw}.cron "${sch.cron}" is not a valid 5-field cron expression`);
        } else if (sch.everyMinutes !== undefined) {
            const m = sch.everyMinutes;
            const floor = minSyncMinutes(kind);
            if (typeof m !== 'number' || !Number.isInteger(m) || m < floor) {
                errors.push(`${sw}.everyMinutes must be a whole number of at least ${floor}`);
            }
        } else {
            errors.push(`${sw} needs either everyMinutes or cron`);
        }
    }

    if (sync.refreshOnView !== undefined && typeof sync.refreshOnView !== 'boolean') {
        errors.push(`${where}.sync.refreshOnView must be true or false`);
    }

    if (sync.retentionField !== undefined
        && (typeof sync.retentionField !== 'string' || !KEY_RE.test(sync.retentionField))) {
        errors.push(`${where}.sync.retentionField must be the column holding the timestamp retention is measured from`);
    }

    validateSyncChildren(sync, tableIds, where, errors);
    validateSyncDependents(sync, tableIds, tablesById, where, errors);
}

/**
 * params[] declaration hygiene; returns the declared keys a url or body
 * template may reference.
 * @param {unknown} params
 * @param {string} where
 * @param {string[]} errors
 * @returns {Set<string>}
 */
function validateConnectorParams(params, where, errors) {
    const declaredKeys = new Set();
    if (params === undefined) return declaredKeys;
    if (!Array.isArray(params)) {
        errors.push(`${where}.params must be an array of { key, type?, required? }`);
        return declaredKeys;
    }
    if (params.length > MAX_CONNECTOR_PARAMS) {
        errors.push(`${where} has too many params: ${params.length} > ${MAX_CONNECTOR_PARAMS}`);
    }
    for (const [pi, p] of params.entries()) {
        if (!isPlainObject(p) || typeof p.key !== 'string' || !CONNECTOR_PARAM_KEY_RE.test(p.key)) {
            errors.push(`${where}.params[${pi}].key must match ${CONNECTOR_PARAM_KEY_RE}`);
            continue;
        }
        if (declaredKeys.has(p.key)) errors.push(`${where}.params[${pi}].key "${p.key}" is duplicated`);
        declaredKeys.add(p.key);
        if (p.type !== undefined && typeof p.type !== 'string') errors.push(`${where}.params[${pi}].type must be a string`);
    }
    return declaredKeys;
}

/**
 * NO inline secrets. Any top-level or header key that reads like a credential
 * is refused — auth.credentialProvider is the only channel. A chain step's
 * pinned args are a second place an author could paste a key, so the same
 * refusal walks them.
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateNoInlineSecrets(c, where, errors) {
    for (const key of Object.keys(c)) {
        if (key !== 'auth' && CONNECTOR_SECRET_KEY_RE.test(key)) {
            errors.push(`${where}.${key} looks like an inline secret — attach credentials via auth.credentialProvider instead`);
        }
    }
    for (const hk of isPlainObject(c.headers) ? Object.keys(c.headers) : []) {
        if (CONNECTOR_SECRET_KEY_RE.test(hk)) {
            errors.push(`${where}.headers["${hk}"] looks like a secret header — use auth.credentialProvider instead of an inline value`);
        }
    }
    for (const [si, step] of Array.isArray(c.chain) ? c.chain.entries() : []) {
        if (!isPlainObject(step) || !isPlainObject(step.fixedArgs)) continue;
        for (const ak of Object.keys(step.fixedArgs)) {
            if (CONNECTOR_SECRET_KEY_RE.test(ak)) {
                errors.push(`${where}.chain[${si}].fixedArgs.${ak} looks like an inline secret — attach credentials via auth.credentialProvider instead`);
            }
        }
    }
}

/**
 * @param {ConnectorCfg["auth"]} auth
 * @param {string} where
 * @param {string[]} errors
 */
function validateConnectorAuth(auth, where, errors) {
    if (auth === undefined) return;
    if (!isPlainObject(auth)) {
        errors.push(`${where}.auth must be an object { type, header?, credentialProvider }`);
        return;
    }
    for (const ak of Object.keys(auth)) {
        if (ak !== 'type' && ak !== 'header' && ak !== 'credentialProvider') {
            errors.push(`${where}.auth.${ak} is not allowed — auth may only carry { type, header?, credentialProvider }`);
        }
    }
    if (auth.credentialProvider !== undefined && typeof auth.credentialProvider !== 'string') {
        errors.push(`${where}.auth.credentialProvider must be a string provider id`);
    }
}

/**
 * A retention promise the purge cannot keep is worse than no promise: the app
 * tells its users data is deleted after N days and it is not. Decided with the
 * SAME pure function the purge runs on, so the gate and the behaviour cannot
 * drift apart. It lives in ./retentionPlan (a pure leaf), so neither this
 * module nor connectorSync has to require the other.
 * @param model the app data model
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateRetentionPromise(model, c, where, errors) {
    if (!isPlainObject(c.sync) || !Number.isInteger(c.sync.retentionDays) || c.sync.retentionDays <= 0) return;
    /** @type {{ days: number; steps: Array<object>; unreachable: string[]; } | null} */
    let plan = null;
    try { plan = planRetention(model, c); } catch { plan = null; }
    if (plan && plan.unreachable.length) {
        errors.push(`${where}.sync.retentionDays promises data is deleted after ${plan.days} days, but nothing would ever delete rows from ${plan.unreachable.join(', ')} — give the table a date column, or set retentionCascade on the child so it is removed with its parent`);
    }
}

/**
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateToolConnector(c, where, errors) {
    if (typeof c.tool !== 'string' || !c.tool) errors.push(`${where} (integration_tool) requires a tool name`);
    if (c.fixedArgs !== undefined && !isPlainObject(c.fixedArgs)) errors.push(`${where}.fixedArgs must be an object`);
    if (c.integrationId !== undefined && (typeof c.integrationId !== 'string' || !CONNECTOR_INTEGRATION_ID_RE.test(c.integrationId))) { // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, one class with a bounded count (at most 63), no nesting: linear
        errors.push(`${where}.integrationId must be a provider id (letters/digits/_/:/-)`);
    }
    if (c.runAs !== undefined && c.runAs !== 'owner' && c.runAs !== 'viewer') {
        errors.push(`${where}.runAs must be 'owner' or 'viewer'`);
    }
    // rowsPath is the escape hatch when a response envelope holds more than
    // one candidate list, so the runtime heuristic can't pick.
    if (c.rowsPath !== undefined && typeof c.rowsPath !== 'string') {
        errors.push(`${where}.rowsPath must be a string dot-path`);
    }
    validateConnectorChain(c.chain, where, errors);
}

/**
 * A rest feed's row cap: a positive integer up to the runtime ceiling.
 * @param {unknown} maxRows
 * @param {string} where
 * @param {string[]} errors
 */
function validateMaxRows(maxRows, where, errors) {
    if (maxRows === undefined) return;
    if (typeof maxRows !== 'number' || !Number.isInteger(maxRows) || maxRows < 1) {
        errors.push(`${where}.maxRows must be a positive integer`);
    } else if (maxRows > MAX_CONNECTOR_ROWS) {
        errors.push(`${where}.maxRows ${maxRows} exceeds the cap of ${MAX_CONNECTOR_ROWS}`);
    }
}

/**
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {Set<string>} declaredKeys
 * @param {string[]} errors
 */
function validateRestConnector(c, where, declaredKeys, errors) {
    if (typeof c.url !== 'string' || !c.url) errors.push(`${where} (rest) requires a url template`);
    else validateConnectorUrl(c.url, declaredKeys, where, errors);
    validateMaxRows(c.maxRows, where, errors);
    if (c.method !== undefined && c.method !== 'GET' && c.method !== 'POST') errors.push(`${where}.method must be 'GET' or 'POST'`);
    if (c.body !== undefined) {
        if (c.method !== 'POST') errors.push(`${where}.body needs method: 'POST'`);
        else validateRestBody(c.body, declaredKeys, where, errors);
    }
    if (c.rowsPath !== undefined && typeof c.rowsPath !== 'string') errors.push(`${where}.rowsPath must be a string dot-path`);
    if (c.nextPagePath !== undefined && typeof c.nextPagePath !== 'string') errors.push(`${where}.nextPagePath must be a string dot-path`);
}

/**
 * The per-kind required fields, one entry per CONNECTOR_KINDS member; a mailbox's include its file import (mailboxFileImport.mts).
 * @type {Record<string, (c: any, where: string, declaredKeys: Set<string>, errors: string[], tablesById: Map<string, any>) => void>}
 */
const KIND_RULES = {
    integration_tool: (c, where, _declared, errors) => validateToolConnector(c, where, errors),
    automation: (c, where, _declared, errors) => {
        if (typeof c.automationId !== 'string' || !c.automationId) errors.push(`${where} (automation) requires an automationId`);
    },
    rest: validateRestConnector,
    mailbox: (c, where, _declared, errors, tablesById) => { validateMailboxConnector(c, where, errors); errors.push(...require('../mailboxFileImport.mts').fileImportErrors(c, where, tablesById)); },
};

/**
 * One connector whose kind is known: everything after the id and the kind.
 * @param model the app data model
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {{ tableIds: Set<string>, tablesById: Map<string, any> }} tables
 * @param {string[]} errors
 */
function validateKnownConnector(model, c, where, { tableIds, tablesById }, errors) {
    if (typeof c.name === 'string' && c.name.length > DATA_LIMITS.MAX_NAME_LEN) {
        errors.push(`${where}.name exceeds ${DATA_LIMITS.MAX_NAME_LEN} chars`);
    }
    const declaredKeys = validateConnectorParams(c.params, where, errors);
    validateNoInlineSecrets(c, where, errors);
    validateConnectorAuth(c.auth, where, errors);
    // Materialisation into a table — available to every kind (a REST feed or
    // an automation's output is as worth caching as a tool's).
    validateConnectorSync(c.sync, tableIds, where, errors, c.kind, tablesById);
    validateRetentionPromise(model, c, where, errors);
    // Chaining is an integration_tool concept: it binds one tool call's
    // parameters to the previous call's rows. An automation already owns its
    // own sequencing, and a REST feed has no second call to make.
    if (c.chain !== undefined && c.kind !== 'integration_tool') {
        errors.push(`${where}.chain is only supported for app connectors (integration_tool)`);
    }
    if (c.kind !== 'rest' && (c.method !== undefined || c.body !== undefined)) {
        errors.push(`${where}.method and .body are only supported for rest connectors`);
    }
    KIND_RULES[c.kind](c, where, declaredKeys, errors, tablesById);
}

/**
 * Validate model.connectors[] — the OWNER-authored external data sources
 * (connectors.js runs them acts-as-owner). Shape is documented in
 * connectors.js's CONNECTOR SHAPE header; this is the persisted-model gate:
 *   • conn_<hex> ids, unique; kind ∈ CONNECTOR_KINDS
 *   • params[] declaration hygiene (identifier keys, bounded count)
 *   • chain[]: bounded follow-up steps with field-path bindings
 *   • sync{}: a resolvable destination table, a key for upserts, a schedule
 *   • rest: https url template, host not templated, placeholders ⊆ declared
 *     params, maxRows ≤ the runtime ceiling
 *   • NO inline secrets — the only credential reference allowed is
 *     auth.credentialProvider (resolved server-side from the owner's store)
 * @param {string[]} errors
 */
function validateConnectors(model, errors) {
    if (model.connectors === undefined) return;
    if (!Array.isArray(model.connectors)) { errors.push('model.connectors must be an array'); return; }
    if (model.connectors.length > DATA_LIMITS.MAX_CONNECTORS) {
        errors.push(`too many connectors: ${model.connectors.length} > ${DATA_LIMITS.MAX_CONNECTORS}`);
    }
    // The tables a sync block may point at. Built once so a connector that fills
    // a table keeps that table alive: removing it fails validation rather than
    // leaving a sync that errors on every tick. The full metadata map rides
    // along because dependents are checked against real columns, not just ids.
    const tablesById = new Map(
        (Array.isArray(model.tables) ? model.tables : [])
            .filter((t) => isPlainObject(t) && typeof t.id === 'string')
            .map((t) => [t.id, t]),
    );
    const tables = { tableIds: new Set(tablesById.keys()), tablesById };
    const seenIds = new Set();
    let mailboxCount = 0;
    for (const [ci, c] of model.connectors.entries()) {
        const where = `connectors[${ci}]`;
        if (!isPlainObject(c)) { errors.push(`${where} must be an object`); continue; }

        if (typeof c.id !== 'string' || !CONNECTOR_ID_RE.test(c.id)) {
            errors.push(`${where}.id must match conn_<hex>`);
        } else if (seenIds.has(c.id)) {
            errors.push(`${where}.id "${c.id}" is duplicated`);
        } else { seenIds.add(c.id); }

        if (['file', 'database', 'push'].includes(c.kind)) { errors.push(...require('../warehouse/sourceKindRules.mts').sourceKindErrors(c, where, DATA_LIMITS.MAX_NAME_LEN, validateNoInlineSecrets)); continue; } // load block: warehouseValidate.mts
        if (!CONNECTOR_KINDS.includes(c.kind)) {
            errors.push(`${where}.kind "${c.kind}" is not a known connector kind`);
            continue;
        }
        validateKnownConnector(model, c, where, tables, errors);
        if (c.kind === 'mailbox') mailboxCount += 1;
    }

    if (mailboxCount > MAX_MAILBOX_CONNECTORS) {
        // Each one is a live poll against a user's mail quota; three is already
        // generous for a single app.
        errors.push(`an app may have at most ${MAX_MAILBOX_CONNECTORS} mailbox connectors (found ${mailboxCount})`);
    }
}

/**
 * Validate a `mailbox` connector.
 *
 * Two of these rules are security, not tidiness:
 *   • address must match a strict pattern — it is interpolated into a Graph
 *     URL path, so anything else is a traversal primitive (a folder is a name
 *     that is looked up and sent encoded, see mailboxFolderName.mts);
 *   • query may not contain a double quote — it is wrapped in Graph's
 *     $search="..." and would otherwise break out of the literal.
 * @param {string} where
 * @param {string[]} errors
 */
function validateMailboxConnector(c, where, errors) {
    validateMailboxSource(c, where, errors);
    validateMailboxQuery(c, where, errors);
    validateMailboxLimits(c, where, errors);
    // The hook that runs an app action for each new row. Only its shape is checked
    // here; the action lives in the definition, which the app validator reads.
    errors.push(...require('../mailboxHookPolicy.mts').onNewRecordErrors(c.onNewRecord, c, where));
    if (c.runAs !== undefined && c.runAs !== 'owner' && c.runAs !== 'viewer') {
        errors.push(`${where}.runAs must be 'owner' or 'viewer'`);
    }
    if (c.integrationId !== undefined && c.integrationId !== c.provider) {
        errors.push(`${where}.integrationId is derived from the provider and must match it`);
    }
    if (c.auth !== undefined) {
        // Credentials come from the user's own vault grant — there is no
        // per-mailbox secret to attach, and accepting one would create a second,
        // unaudited credential path.
        errors.push(`${where}.auth is not used by a mailbox — it runs on the connected account`);
    }
    validateMailboxSync(c, where, errors);
}

/**
 * Which mailbox: the provider, personal or shared (and the shared address),
 * and the folder.
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateMailboxSource(c, where, errors) {
    if (!MAILBOX_PROVIDERS.includes(c.provider)) {
        errors.push(`${where}.provider must be one of ${MAILBOX_PROVIDERS.join(', ')}`);
    }
    if (c.mode !== undefined && !MAILBOX_MODES.includes(c.mode)) {
        errors.push(`${where}.mode must be one of ${MAILBOX_MODES.join(', ')}`);
    }
    if (c.mode === 'shared' && (typeof c.address !== 'string' || !MAILBOX_EMAIL_RE.test(c.address))) { // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, three classes with bounded counts (64, 255, 24), no nesting
        errors.push(`${where}.address must be the shared mailbox's e-mail address`);
    }
    // Derived from the provider (Gmail cannot delegate, so its "shared" is a
    // delivered alias). An author must not be able to claim a capability the
    // runtime cannot deliver — but canonicalize STAMPS the correct value, so
    // the rule is "must match what we derive", not "must be absent".
    // Validating a canonical model has to be a no-op.
    const derived = c.provider === 'outlook' ? 'delegated_mailbox' : 'delivered_alias';
    if (c.sharedMode !== undefined && c.sharedMode !== null && c.sharedMode !== derived) {
        errors.push(`${where}.sharedMode is derived from the provider and must be "${derived}"`);
    }
    errors.push(...mailboxFolderErrors(c.folder, where));
}

/**
 * The search query; the first rule it breaks is the one reported.
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateMailboxQuery(c, where, errors) {
    const q = c.query;
    if (q === undefined) return;
    if (typeof q !== 'string') {
        errors.push(`${where}.query must be a string`);
    } else if (q.length > MAX_MAILBOX_QUERY_LEN) {
        errors.push(`${where}.query exceeds ${MAX_MAILBOX_QUERY_LEN} chars`);
    } else if ([...q].some((ch) => (ch.codePointAt(0) ?? 0) < 32)) {
        errors.push(`${where}.query may not contain control characters`);
    } else if ((q.split('"').length - 1) % 2 !== 0) {
        // Quotes come in pairs, around a label with a space (label:"Daniel B",
        // outlookQuery.mts) or a search phrase; an odd one is a typo.
        errors.push(`${where}.query has an unpaired quote`);
    } else if (c.provider === 'outlook') {
        // The same split the sync runs: a query it cannot split is refused now.
        try { planOutlookQuery(q); } catch (e) { errors.push(`${where}.query: ${e.message}`); }
    }
}

/**
 * A whole number from 1 to `max` (or absent).
 * @param {unknown} v
 * @param {number} max
 */
const wholeUpTo = (v, max) => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max);

/**
 * How far back and how much per run, and the on/off flags.
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateMailboxLimits(c, where, errors) {
    if (!wholeUpTo(c.lookbackDays, 90)) errors.push(`${where}.lookbackDays must be a whole number between 1 and 90`);
    if (!wholeUpTo(c.maxPerRun, MAX_CONNECTOR_ROWS)) errors.push(`${where}.maxPerRun must be a whole number between 1 and ${MAX_CONNECTOR_ROWS}`);
    for (const flag of ['includeBody', 'includeAttachmentMeta', 'groupIntoThreads']) {
        if (c[flag] !== undefined && typeof c[flag] !== 'boolean') {
            errors.push(`${where}.${flag} must be true or false`);
        }
    }
}

/**
 * Where the messages go: an upsert into a table keyed on what identifies a
 * row, the message table when threads are grouped, and a bounded retention.
 * @param {ConnectorCfg} c
 * @param {string} where
 * @param {string[]} errors
 */
function validateMailboxSync(c, where, errors) {
    // A mailbox that isn't materialised into a table is a poll with nowhere to
    // put the result.
    if (!isPlainObject(c.sync)) {
        errors.push(`${where} (mailbox) requires a sync block naming the table to write messages into`);
        return;
    }
    if (c.sync.mode !== undefined && c.sync.mode !== 'upsert') {
        errors.push(`${where}.sync.mode must be 'upsert' — replace would delete the conversation history on every run`);
    }
    // What identifies a row depends on WHAT the main table holds: conversations
    // dedupe on thread_key, a flat message log on the provider's message id.
    // Either way it is the thing that turns a re-listed row into an update
    // instead of a duplicate.
    const wantKey = c.groupIntoThreads ? MAILBOX_THREAD_KEY_FIELD : MAILBOX_KEY_FIELD;
    if (c.sync.keyField !== undefined && c.sync.keyField !== wantKey) {
        errors.push(`${where}.sync.keyField must be '${wantKey}' — it is what makes a re-listed row an update instead of a duplicate`);
    }
    if (c.groupIntoThreads) {
        const child = Array.isArray(c.sync.children) ? c.sync.children[0] : null;
        if (!child) {
            errors.push(`${where}.sync.children must name the table the individual messages go into when groupIntoThreads is on`);
        } else if (child.keyField !== undefined && child.keyField !== MAILBOX_KEY_FIELD) {
            errors.push(`${where}.sync.children[0].keyField must be '${MAILBOX_KEY_FIELD}'`);
        }
    }
    const r = c.sync.retentionDays;
    if (r === undefined || r === null) {
        // Ingesting mail copies customer personal data into the app database.
        // An unbounded copy is not defensible, so retention is required.
        errors.push(`${where}.sync.retentionDays is required for a mailbox — set how long messages are kept`);
    } else if (!wholeUpTo(r, MAX_MAILBOX_RETENTION_DAYS)) {
        errors.push(`${where}.sync.retentionDays must be a whole number between 1 and ${MAX_MAILBOX_RETENTION_DAYS}`);
    }
}

module.exports = { validateConnectors };

/**
 * The persisted shapes as this gate reads them. The input is untrusted (an
 * author or the AI wrote it), so every field is optional and every one is
 * checked with `typeof` before it is believed.
 * @typedef {{ tableId?: string, level?: number, parentLevel?: number, relationField?: string, keyField?: string, mode?: string, retentionField?: string, retentionCascade?: boolean }} SyncChildCfg
 * @typedef {{ tableId?: string, retentionField?: string, retentionCascade?: boolean, parentTableId?: string, relationField?: string }} SyncDependentCfg
 * @typedef {{ tableId?: string, mode?: string, keyField?: string, incremental?: { field?: string, param?: string | null, format?: string } | null, schedule?: { cron?: string | null, tz?: string, everyMinutes?: number } | null, refreshOnView?: boolean, retentionField?: string, retentionDays?: number | null, children?: SyncChildCfg[], dependents?: SyncDependentCfg[] }} SyncCfg
 * @typedef {{ tool?: string, argsFrom?: Record<string, unknown>, fixedArgs?: Record<string, unknown>, expand?: string | null, ownTable?: boolean, merge?: string, alias?: string }} ChainStepCfg
 * @typedef {{ id?: string, kind?: string, name?: string, params?: Array<{ key?: string, type?: unknown }>, headers?: Record<string, unknown>, chain?: ChainStepCfg[], auth?: { type?: string, header?: string, credentialProvider?: unknown, [k: string]: unknown }, sync?: SyncCfg, tool?: string, fixedArgs?: Record<string, unknown>, integrationId?: string, runAs?: string, rowsPath?: string, automationId?: string, url?: string, maxRows?: number, nextPagePath?: string, method?: string, body?: unknown, provider?: string, mode?: string, address?: string, sharedMode?: string | null, folder?: string, query?: string, lookbackDays?: number, maxPerRun?: number, groupIntoThreads?: boolean, [k: string]: unknown }} ConnectorCfg
 * @typedef {{ id?: string, key: string, fields?: Array<{ key?: string, type?: string, relation?: { table?: string } }> }} ConnectorTableCfg
 */
