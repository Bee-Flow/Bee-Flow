// @typecheck strict
/**
 * The rate limits and the batch budget of the App Studio data routes (routes/studioAppData.js),
 * keyed per viewer and app. Split out of ./appDataContext.js; behaviour unchanged.
 */

const { perUserRateLimit } = require('../../utils/perUserRateLimit');
const { envInt } = require('../../utils/envNumber.mts');

// ── Rate limits (per viewer + app) ──────────────────────────────────
// Reads are cheaper than writes; both keyed userId:appId so one noisy viewer
// can't drain another's budget for the same app (mirrors appStudio/rateLimits).
const DATA_READ_RPM = envInt('STUDIO_APP_DATA_READ_RPM', 60, { min: 1 });
const DATA_WRITE_RPM = envInt('STUDIO_APP_DATA_WRITE_RPM', 20, { min: 1 });
/** @param {import('express').Request<{ id: string }>} req */
function dataKey(req) {
    return `${req.session?.user?.id || 'anon'}:${req.params?.id || 'unknown'}`;
}
// Named → Redis-backed when available: the ceiling holds fleet-wide instead
// of multiplying per replica (falls back to per-replica memory without Redis).
const readLimiter = perUserRateLimit({ windowMs: 60_000, max: DATA_READ_RPM, keyFn: dataKey, name: 'studio-data-read' });
const writeLimiter = perUserRateLimit({ windowMs: 60_000, max: DATA_WRITE_RPM, keyFn: dataKey, name: 'studio-data-write' });

// ── Batch budget (see POST /:id/data/batch) ─────────────────────────
// A request budget stops counting work the moment one request may carry many
// reads: 60 batches of 25 is 1500 queries a minute against the 60 a viewer
// could previously reach. So a batch is charged TWICE — once as a request
// (readLimiter) and once per descriptor. The descriptor ceiling is deliberately
// well above the request one: a screen with 19 bindings opened repeatedly is
// normal use, while 300 reads a minute is not a UI any more.
const MAX_BATCH_READS = 25;
const DATA_READ_DESCRIPTOR_RPM = envInt('STUDIO_APP_DATA_READ_DESCRIPTOR_RPM', 300, { min: 1 });
const readDescriptorLimiter = perUserRateLimit({
    windowMs: 60_000,
    max: DATA_READ_DESCRIPTOR_RPM,
    keyFn: dataKey,
    name: 'studio-data-read-descriptors',
    // Runs AFTER the body parser, so `reads` is already an array here. An
    // unparseable body costs 1 and is refused by the handler a moment later.
    costFn: (/** @type {import('express').Request} */ req) => (Array.isArray(req.body && req.body.reads) ? req.body.reads.length : 1),
});

// ── Exports of a visual ─────────────────────────────────────────────
// A file is a heavier read than a screen: its own, lower budget per viewer and app (the file is cut at
// the row and byte caps of the install, appStudio/reports/).
const REPORT_EXPORT_RPM = envInt('STUDIO_REPORT_EXPORT_RPM', 10, { min: 1 });
const exportViewLimiter = perUserRateLimit({ windowMs: 60_000, max: REPORT_EXPORT_RPM, keyFn: dataKey, name: 'studio-report-export' });

module.exports = { readLimiter, writeLimiter, readDescriptorLimiter, exportViewLimiter, MAX_BATCH_READS };
