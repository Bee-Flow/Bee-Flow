// @typecheck strict
/**
 * Crypto contexts for a set of transcription rows (split out of stores/transcriptCrypto.js): one per organisation
 * in the set, so a list that spans organisations opens each row with its own organisation's key.
 */

'use strict';

const transcriptCrypto = require('../transcriptCrypto');
const { PLAINTEXT_CONTEXT } = transcriptCrypto;

/**
 * One context per DISTINCT organisation in a result set.
 *
 * A super-admin list spans orgs, and each org has its own key. Resolving per
 * row would ask the escrow once per meeting; resolving once for the whole list
 * would decrypt every org's rows with the first org's key. So: once per org,
 * and rows carry their own answer.
 *
 * @typedef {import('../transcriptCrypto').TranscriptCryptoContext} Ctx
 * @param {Array<{organization_id?: string|null}>} rows
 * @param {{ resolveTranscriptCrypto?: (orgId: string, deps?: object) => Promise<Ctx> }} [deps]
 * @returns {Promise<Map<string, Ctx>>} keyed by the org id as stored ('' for none)
 */
async function resolveForRows(rows, deps = {}) {
    const byOrg = new Map();
    if (!Array.isArray(rows)) return byOrg;
    // Through the module at call time, so a swapped resolver (a test, a later wiring) is the one used.
    const resolve = deps.resolveTranscriptCrypto || transcriptCrypto.resolveTranscriptCrypto;
    const orgIds = new Set(rows.map(r => (r && r.organization_id) || ''));
    for (const orgId of orgIds) {
        byOrg.set(orgId, orgId ? await resolve(orgId, deps) : PLAINTEXT_CONTEXT);
    }
    return byOrg;
}

/**
 * The context for one row out of a resolveForRows() map.
 * @param {Map<string, Ctx> | null | undefined} byOrg
 * @param {{ organization_id?: string | null } | null | undefined} row
 * @returns {Ctx}
 */
function ctxForRow(byOrg, row) {
    if (!byOrg || !row) return PLAINTEXT_CONTEXT;
    return byOrg.get((row && row.organization_id) || '') || PLAINTEXT_CONTEXT;
}

/**
 * Rows of a list or lookup with their small content columns (title, tags, the artifact lists) opened under each
 * row's own organisation's key, leniently: a column that will not open reads empty. A row needs `id` and
 * `organization_id` for this; a row without the organisation is read as it is stored.
 * @param {Array<Record<string, any>>} rows
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function openListRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return rows;
    const { decryptListColumns } = require('../transcriptCrypto');
    const byOrg = await resolveForRows(rows);
    return rows.map((r) => decryptListColumns(r, ctxForRow(byOrg, r)));
}

module.exports = { resolveForRows, ctxForRow, openListRows };
