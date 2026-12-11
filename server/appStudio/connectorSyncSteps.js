// @typecheck strict
/**
 * The pure steps of one connector sync (connectorSync.js runs them between
 * its reads and writes): what rides up to the provider, which rows of the
 * answer are the primary table's, which of those are new, what a failure
 * records and what a finished run reports.
 */

'use strict';

const { renderWatermark, highWatermark, stampOf, oldestFirst } = require('./connectorWatermark.mts');

/** @typedef {{ param?: string | null, format?: string, field?: string }} Incremental */
/** @typedef {Record<string, unknown>} Row */
/** @typedef {{ rows?: unknown, grains?: unknown, partial?: unknown } | null | undefined} ConnectorResult */
/** @typedef {{ rows?: Row[] }} Grain */

/**
 * 'request' tier: the watermark rides UP to the provider, so only what
 * changed is ever fetched.
 * @param {Incremental | null} incremental
 * @param {string | null} priorWatermark
 */
function sinceParams(incremental, priorWatermark) {
    /** @type {Record<string, unknown>} */
    const params = {};
    if (incremental?.param && priorWatermark) {
        const rendered = renderWatermark(priorWatermark, incremental.format);
        if (rendered !== null) params[incremental.param] = rendered;
    }
    return params;
}

/**
 * The since-param is OURS, not the audience's: it is never a declared viewer
 * param, so it rides the systemArgs channel (merged like pinned args, but
 * still below them so an author's pin always wins). A mailbox filters
 * server-side by date rather than through a declared since-param, so it reads
 * the watermark straight off systemArgs. Scoped to that kind so every other
 * connector's systemArgs stays exactly what its author declared.
 * @param {string | undefined} kind
 * @param {Record<string, unknown>} params
 * @param {string | null} priorWatermark
 */
function systemArgsFor(kind, params, priorWatermark) {
    return kind === 'mailbox' && priorWatermark ? { ...params, since: priorWatermark } : params;
}

/**
 * The grains of a traced run, or null when the run carried none.
 * @param {ConnectorResult} result
 * @returns {Grain[] | null}
 */
function grainsOf(result) {
    return Array.isArray(result?.grains) ? result.grains : null;
}

/**
 * The primary table stores grain 0 (the source list), not the flattened
 * output — those differ the moment a step expands. All of them: the run caps
 * them itself (capRun), after the 'client' tier has dropped what it had.
 * @param {ConnectorResult} result
 * @param {Grain[] | null} grains
 * @returns {Row[]}
 */
function primaryRowsOf(result, grains) {
    const primaryRows = grains ? (grains[0]?.rows || []) : (result?.rows || []);
    return Array.isArray(primaryRows) ? primaryRows : [];
}

/**
 * Where the rows a cut left over start: the oldest stamp among them, or null when one of them has
 * no stamp (nothing then says where they are).
 * @param {Row[]} left
 * @param {string} field
 * @returns {string | null}
 */
function oldestStamp(left, field) {
    /** @type {string | null} */
    let oldest = null;
    for (const row of left) {
        const s = stampOf(row, field);
        if (s === null) return null;
        if (oldest === null || s < oldest) oldest = s;
    }
    return oldest;
}

/**
 * The earlier of two "left over from" points. `undefined` is "nothing left over", null "left over,
 * from nobody knows where".
 * @param {string | null | undefined} a
 * @param {string | null | undefined} b
 */
function earlierLeft(a, b) {
    if (a === undefined) return b;
    if (b === undefined) return a;
    if (a === null || b === null) return null;
    return a < b ? a : b;
}

/**
 * At most `cap` rows of one run, whether rows were left for the next run, and the watermark the
 * run may move to. The watermark never passes a row that was not written, or the next run would
 * not ask for it again and its update would be lost; so it is the newest written stamp BELOW the
 * oldest stamp left over, and every row at or after that stamp comes again:
 *
 *   - With no child tables, the rows are written oldest first (rows without a stamp before them),
 *     so the ones left over are the newest and the watermark moves forward.
 *   - With child tables the order is the source's (a child points at its parent by position); the
 *     same rule holds over the rows that were left over, wherever they sat.
 *   - A source that left rows out itself (`sourceTruncated`) says where they start
 *     (`sourceDroppedFrom`, a runner that cut oldest first: connectorWatermark.mts cutOldestFirst);
 *     the same rule holds over them. When it does not say (undefined), or one of them has no stamp
 *     (null), the run keeps the watermark it had.
 * @param {Row[]} rows
 * @param {{ cap: number, field?: string | null, priorWatermark: string | null, hasChildren: boolean, sourceTruncated?: boolean, sourceDroppedFrom?: string | null }} opts
 * @returns {{ rows: Row[], truncated: boolean, watermark: string | null }}
 */
function capRun(rows, { cap, field, priorWatermark, hasChildren, sourceTruncated = false, sourceDroppedFrom }) {
    const over = rows.length > cap;
    const truncated = over || sourceTruncated;
    if (!field) return { rows: over ? rows.slice(0, cap) : rows, truncated, watermark: null };
    /** @type {Row[]} */
    let kept = rows;
    /** @type {string | null | undefined} */
    let leftFrom;
    if (over && hasChildren) {
        kept = rows.slice(0, cap);
        leftFrom = oldestStamp(rows.slice(cap), field);
    } else if (over) {
        const stamped = oldestFirst(rows, field);
        kept = stamped.slice(0, cap).map((s) => s.row);
        leftFrom = stamped[cap].stamp;
    }
    if (sourceTruncated) leftFrom = earlierLeft(leftFrom, sourceDroppedFrom === undefined ? null : sourceDroppedFrom);
    return { rows: kept, truncated, watermark: watermarkBelow(kept, field, priorWatermark, leftFrom) };
}

/**
 * The watermark after writing `kept`: the newest stamp among them (nothing left over), only those
 * below `leftFrom` (rows left over from there), or the prior one (left over from nobody knows where).
 * @param {Row[]} kept
 * @param {string} field
 * @param {string | null} priorWatermark
 * @param {string | null | undefined} leftFrom
 */
function watermarkBelow(kept, field, priorWatermark, leftFrom) {
    if (leftFrom === undefined) return highWatermark(kept, field, priorWatermark);
    if (leftFrom === null) return priorWatermark;
    return highWatermark(kept.filter((row) => { const s = stampOf(row, field); return s !== null && s < leftFrom; }), field, priorWatermark);
}

/**
 * Whether the 'client' tier applies: everything comes back and only rows above the prior
 * watermark are written (newerRowsOnly says when it does not).
 * @param {{ incremental: Incremental | null, priorWatermark: string | null, hasChildren: boolean, kind: string | undefined }} tier
 */
function clientTierApplies({ incremental, priorWatermark, hasChildren, kind }) {
    return Boolean(incremental?.field && !incremental.param && priorWatermark && !hasChildren && kind !== 'mailbox');
}

/**
 * How the sync asks a runner to cut the source when it caps the rows itself: oldest first by the
 * watermark field, and without the rows the 'client' tier skips anyway. Null without a field.
 * @param {{ incremental: Incremental | null, priorWatermark: string | null, hasChildren: boolean, kind: string | undefined }} tier
 * @returns {{ field: string, after: string | null } | null}
 */
function syncOrderFor(tier) {
    const field = tier.incremental?.field;
    if (!field) return null;
    return { field, after: clientTierApplies(tier) ? tier.priorWatermark : null };
}

/**
 * 'client' tier: everything came back, but only newer rows are written.
 * Not with child tables: their `_parentIndex` points into grain 0 as it came back, so a
 * shorter parent list linked a skipped conversation's messages to its neighbour instead.
 * Not for a mailbox either: it already narrowed server-side (systemArgs.since, on the
 * MODIFIED time), and an old message labelled later has a received_at below the watermark.
 * @param {Row[]} rows
 * @param {{ incremental: Incremental | null, priorWatermark: string | null, hasChildren: boolean, kind: string | undefined }} tier
 * @returns {{ rows: Row[], skipped: number }}
 */
function newerRowsOnly(rows, { incremental, priorWatermark, hasChildren, kind }) {
    const field = incremental?.field;
    if (!field || !priorWatermark || !clientTierApplies({ incremental, priorWatermark, hasChildren, kind })) return { rows, skipped: 0 };
    const newer = rows.filter((row) => {
        const iso = stampOf(row, field);
        return !iso || iso > priorWatermark;
    });
    return { rows: newer, skipped: rows.length - newer.length };
}

/**
 * What a failed run records: the streak, a provider's Retry-After, the
 * message (kept so the editor can show WHY) and its code. The code is the
 * error's own when it is one of ours (lower-case words: `rate_limited`,
 * `upstream_unavailable`, `owner_inactive`, `claim_lost`, `table_missing`, ...),
 * otherwise `sync_failed`.
 * @param {{ consecutiveErrors?: unknown } | null | undefined} claim
 * @param {{ retryAfterMs?: number, message?: string, code?: unknown } | null | undefined} err  whatever the run threw
 */
function failureState(claim, err) {
    const priorErrors = Number.isInteger(claim?.consecutiveErrors) ? /** @type {number} */ (claim?.consecutiveErrors) : 0;
    const code = typeof err?.code === 'string' && /^[a-z][a-z_]{0,63}$/.test(err.code) ? err.code : 'sync_failed';
    return { consecutiveErrors: priorErrors + 1, retryAfterMs: err?.retryAfterMs || 0, error: err?.message || String(err), code };
}

/**
 * What a finished run reports. The optional parts appear only when they say something.
 * @param {{ inserted: number, updated: number, skipped: number, rowCount: number, purged: number, hook: unknown,
 *   watermark: string | null, nextRunAt: string, reason: string, durationMs: number,
 *   childResults: Array<{ tableId: unknown, table: string, inserted: number, updated: number }>, partial: unknown, fileImport?: unknown, truncated?: boolean }} run
 */
function syncSummary({ inserted, updated, skipped, rowCount, purged, hook, watermark, nextRunAt, reason, durationMs, childResults, partial, fileImport, truncated }) {
    return {
        inserted, updated, skipped, rows: rowCount, rowsWritten: inserted + updated,
        ...(purged ? { purged } : {}),
        ...(hook ? { hook } : {}),
        watermark, nextRunAt, reason,
        durationMs,
        ...(childResults.length ? { children: childResults } : {}),
        ...(partial ? { partial: true } : {}),
        // More rows than one run writes: the rest come with the next run.
        ...(truncated ? { truncated: true } : {}),
        // A mailbox that imports its attached spreadsheets (mailboxFileImportRun.mts).
        ...(fileImport ? { fileImport } : {}),
    };
}

module.exports = { sinceParams, systemArgsFor, grainsOf, primaryRowsOf, capRun, syncOrderFor, newerRowsOnly, failureState, syncSummary };
