// @typecheck strict
/**
 * App Studio validator — helpers shared by the validate/ modules.
 */

'use strict';

// The "did you mean" picker every validate/ module suggests with, required once here.
const { pickClosestId } = require('../../utils/closestId.mts');

/** @param {unknown} v */
function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

/** @typedef {{ code: string; severity: string; path: string; message: string; hint: string; msg?: { key: string; values?: Record<string, string> }; }} DataRefRecord */

// Data-reference finding — an error normally (publish), demoted to a warning
// when the caller opted in via opts.dataRefsAsWarnings (human draft saves).
/**
 * @param {{ dataRefsAsWarnings?: boolean, pushW: (rec: DataRefRecord) => void, pushE: (rec: DataRefRecord) => void }} ctx
 * @param {DataRefRecord} rec
 */
function pushDataRef(ctx, rec) {
    if (ctx.dataRefsAsWarnings) ctx.pushW({ ...rec, severity: 'warning' });
    else ctx.pushE(rec);
}

module.exports = { isObject, pushDataRef, pickClosestId };

/**
 * @typedef {{ code: string; severity: string; path: string; message: string; hint: string; kind?: string; targetRef?: { kind: string; id: string | null; title?: string; path: string; nodeId: string | null; }; }} Finding
 * @typedef {{
 *   pushE: (rec: Finding) => void, pushW: (rec: Finding) => void, actionIds: Set<string>, screenIds: Set<string>,
 *   roleIds: Set<string>, knownVars: Set<string> | null, knownVarList: string[] | null, varReads: Set<string>,
 *   modalIds: Set<string>, formIds: Set<string>, inputNamesByForm: Map<string, Set<string>>,
 *   allInputNames: Set<string>, ownedAutomations: Map<string, true | Record<string, any>> | null,
 *   ownedDocuments: Map<string, Record<string, any>> | null, knownTables: Set<string> | null,
 *   knownDatasets: Set<string> | null, dataTables: Map<string, Set<string>> | null, dataMeasureModel?: unknown, dataMeasureDatasets?: Map<string, Record<string, unknown>> | null, partialChartsAsWarnings?: boolean,
 *   dataFieldTypes?: Map<string, Map<string, string>> | null, dataRelationTargets?: Map<string, Map<string, string>> | null,
 *   dataTableSources: Map<string, any> | null, knownDatatables: Set<string> | null, dataDatasets: Set<string> | null,
 *   dataRestrictedFields?: import('./columnRightsChecks.mts').RestrictedFields | null,
 *   pendingWrites?: import('./columnRightsChecks.mts').WriteAdvice[],
 *   dataConnectors: Set<string> | null, dataMailboxConnectors: Set<string> | null, dataRestConnectors?: Set<string> | null, dataRefsAsWarnings: boolean,
 *   aiBrowsingEnabled: boolean, aiWebSearchEnabled?: boolean, target?: { id?: string | null, title?: string }, actions?: Record<string, unknown> | null,
 *   inErrorHandler?: boolean, allowedLinkHosts?: string[], serverScopeWide?: boolean,
 *   uiNodes?: Map<string, { type: string, selectable: unknown }>, uiForms?: Map<string, string>,
 * }} ValidationCtx  The shared context every phase of the walk reads (built in validate.js).
 */
