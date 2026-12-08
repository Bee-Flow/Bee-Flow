// @typecheck strict
/**
 * The plumbing every runner of the encryption backfill (./encryptionBackfill.js) shares: its per-call environment
 * (stats, key cache, keyset cursor), the dependency defaults, the sealing step that refuses to hand back plaintext,
 * and the compare-and-set commit. The safety properties are described in ./encryptionBackfill.js; nothing here
 * derives a key or decrypts.
 */

'use strict';

const log = require('../telemetry/log');
const { encryptField, isEnvelope } = require('./lib/fieldEnvelope');

/** The surface name of the destructive legacy-blob step (it keeps a reasons map). */
const LEGACY_BLOBS = 'legacyBlobs';
const PII_VAULT = 'piiVault';

const BATCH = 200;
const TRANSCRIPT_BATCH = 50; // rows carry whole transcripts

/**
 * @typedef {import('pg').QueryResultRow} Row
 * @typedef {{ encrypted: number, skipped: number, noKey: number, failed: number,
 *   migrated?: number, reasons?: Record<string, number>, blocked?: string }} BackfillStats
 * @typedef {Awaited<ReturnType<typeof import('./agent/messageCrypto').resolveCrypto>>} CryptoCtx
 * @typedef {{ ctx?: CryptoCtx | null, error?: Error }} CtxEntry
 * @typedef {{
 *   orgId: string, surface: string, stats: BackfillStats, deps: BackfillOverrides & BackfillDependencies,
 *   policy: ReturnType<typeof import('./encryptionPolicy').policyFromRow>, dryRun: boolean, limit: number, batch: number, seen: number,
 *   progress: () => void,
 *   ctxFor: (row: Row, scoped: boolean) => Promise<CtxEntry>
 * }} BackfillEnv
 * @typedef {{ orgId: string, tier: string, notFound?: boolean, surfaces: Record<string, BackfillStats> }} BackfillResult
 */

/** @returns {BackfillStats} */
function newStats() {
    return { encrypted: 0, skipped: 0, noKey: 0, failed: 0 };
}

/**
 * @typedef {Pick<typeof import('../db'), 'getAll'|'getOne'|'run'> & {
 *   resolveCrypto: typeof import('./agent/messageCrypto').resolveCrypto,
 *   resolveTranscriptCrypto: typeof import('./transcriptCrypto').resolveTranscriptCrypto
 * }} BackfillDependencies
 * @typedef {Partial<BackfillDependencies> & {
 *   batch?: number,
 *   metaAad?: typeof import('./agent/agentConversations')._metaAad,
 *   directMetaAad?: typeof import('./agent/directConversations')._directMetaAad,
 *   vault?: typeof import('./piiVaultStore'),
 *   convMessages?: typeof import('./agent/conversationMessages'),
 *   readRowsIfMirrored?: typeof import('./agent/mirroredRows.mts').readRowsIfMirrored
 * }} BackfillOverrides
 */

/** @param {BackfillOverrides} [deps] @returns {BackfillOverrides & BackfillDependencies} */
function lazyDeps(deps = {}) {
    const d = { ...deps };
    if (!d.getAll || !d.getOne || !d.run) {
        const db = require('../db');
        d.getAll = d.getAll || db.getAll;
        d.getOne = d.getOne || db.getOne;
        d.run = d.run || db.run;
    }
    if (!d.resolveCrypto) d.resolveCrypto = require('./agent/messageCrypto').resolveCrypto;
    if (!d.resolveTranscriptCrypto) d.resolveTranscriptCrypto = require('./transcriptCrypto').resolveTranscriptCrypto;
    return /** @type {BackfillOverrides & BackfillDependencies} */ (d); // every dependency is filled in above
}

/**
 * Seal a string; throws instead of silently handing back plaintext.
 * @param {string} plaintext
 * @param {{ key?: Buffer|null, aad?: string|Buffer }} opts
 */
function seal(plaintext, opts) {
    const out = encryptField(plaintext, { ...opts, encrypt: true });
    if (!isEnvelope(out)) throw new Error('sealing produced a non-envelope value (no usable key)');
    return out;
}

/**
 * Did the compare-and-set UPDATE match a row?
 * @param {{ rowCount?: number } | null | undefined} res
 */
function matched(res) {
    return !(res && res.rowCount === 0);
}

/**
 * Per-call environment handed to a runner: its own stats, key cache and cursor
 * helper. Nothing is module-level.
 * @param {string} orgId
 * @param {string} surface
 * @param {{ dryRun?: boolean, limit?: number, onProgress?: ((surface: string, stats: object) => void) | null }} opts
 * @param {BackfillOverrides & BackfillDependencies} deps
 * @param {ReturnType<typeof import('./encryptionPolicy').policyFromRow>} policy
 * @returns {BackfillEnv}
 */
function makeEnv(orgId, surface, opts, deps, policy) {
    const stats = newStats();
    if (surface === LEGACY_BLOBS) Object.assign(stats, { migrated: 0, reasons: {} });
    /** @type {Map<string, CtxEntry>} */
    const ctxCache = new Map();
    /** @type {BackfillEnv} */
    const env = {
        orgId, surface, stats, deps, policy,
        dryRun: !!opts.dryRun,
        limit: opts.limit ?? Infinity,
        batch: deps.batch || BATCH,
        seen: 0,
        progress() { if (typeof opts.onProgress === 'function') opts.onProgress(surface, { ...stats }); },

        /**
         * Crypto context for a conversation row. `scoped` follows the row's
         * crypto_scope (messages, meta_json); unscoped is always the owner's
         * (title, token map). Resolved once per owner / project per call.
         * Returns { ctx } or { error } (cached too, so a broken project key is
         * not retried for every row).
         */
        async ctxFor(row, scoped) {
            if (!row.user_id) return { ctx: null };
            const isProject = scoped && row.crypto_scope === 'project' && !!row.project_id;
            const k = isProject ? `p:${row.project_id}` : `u:${row.user_id}`;
            if (!ctxCache.has(k)) {
                /** @type {CtxEntry} */
                let entry;
                try {
                    const ctx = await deps.resolveCrypto(isProject
                        ? { userId: row.user_id, orgId, projectKeyFor: { projectId: row.project_id, orgId } }
                        : { userId: row.user_id, orgId });
                    entry = { ctx };
                } catch (err) {
                    log.error(`[EncryptionBackfill] key for ${isProject ? 'project ' + row.project_id : 'user ' + row.user_id} unavailable: ${err.message}`);
                    entry = { error: err };
                }
                ctxCache.set(k, entry);
            }
            return /** @type {CtxEntry} */ (ctxCache.get(k)); // set just above when missing
        },
    };
    return env;
}

/**
 * Keyset-paged loop with per-row isolation. `fetchPage(cursor, batch)` returns rows
 * ordered by id; `handle(row)` does the work. Returns false when --limit hit.
 * @param {BackfillEnv} env
 * @param {(cursor: string, batch: number) => Promise<Row[]>} fetchPage
 * @param {(row: Row) => Promise<void>} handle
 */
async function paged(env, fetchPage, handle) {
    let cursor = '';
    for (;;) {
        const rows = await fetchPage(cursor, env.batch);
        if (!rows || rows.length === 0) return true;
        cursor = rows[rows.length - 1].id;
        for (const row of rows) {
            if (++env.seen > env.limit) return false;
            try {
                await handle(row);
            } catch (err) {
                env.stats.failed++;
                log.warn(`[EncryptionBackfill] ${env.surface}: row ${row.id} failed: ${err.message}`);
            }
        }
        env.progress();
        if (rows.length < env.batch) return true;
    }
}

/**
 * Run the UPDATE (unless dry run) and book the outcome.
 * @param {BackfillEnv} env
 * @param {string} sql
 * @param {unknown[]} params
 */
async function commit(env, sql, params) {
    if (env.dryRun) { env.stats.encrypted++; return; }
    const res = await env.deps.run(sql, params);
    if (matched(res)) env.stats.encrypted++;
    else env.stats.skipped++; // changed under us: leave it for the next run
}

/**
 * Resolve the ctx or book noKey / failed. Returns ctx or null.
 * @param {BackfillEnv} env
 * @param {Row} row
 * @param {boolean} scoped
 */
async function usableCtx(env, row, scoped) {
    const r = await env.ctxFor(row, scoped);
    if (r.error) { env.stats.failed++; return null; }
    if (!r.ctx) { env.stats.noKey++; return null; }
    return r.ctx;
}

module.exports = { LEGACY_BLOBS, PII_VAULT, BATCH, TRANSCRIPT_BATCH, newStats, lazyDeps, seal, matched, makeEnv, paged, commit, usableCtx };
