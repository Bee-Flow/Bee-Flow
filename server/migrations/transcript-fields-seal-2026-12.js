#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: the title, tags, action items, decisions and questions of meeting notes written before they were
 * sealed (2026-12) are sealed under the organisation's key where the organisation encrypts transcripts, and every
 * note gets the clear action counters the lists read, through stores/transcription/fieldSealConversion.mts.
 *
 * Batched (keyset) per organisation, compare-and-set per row, idempotent: what is left is read from the data. An
 * organisation whose key cannot be had now is skipped and counted; a row that failed for another reason makes this
 * entry fail, so the ladder runs it again at the next start. Reports the notes still to go
 * (security/conversionProgress.mts, job `transcript_fields`).
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/transcript-fields-seal-2026-12.js
 */

/**
 * @typedef {{
 *   getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>,
 *   init: () => Promise<unknown>,
 *   convert: () => Promise<{ converted: number, waiting: number, failed: number, remaining: number }>,
 *   report: (remaining: number) => Promise<unknown>,
 * }} Deps
 */

/** @returns {Deps} */
function defaultDeps() {
    const db = require('../db');
    return {
        getOne: db.getOne,
        // The counter columns come with the store's schema.
        init: () => require('../stores/transcription/schema').initDB(),
        convert: () => require('../stores/transcription/fieldSealConversion.mts').convertTranscriptFields(),
        report: (remaining) => require('../security/conversionProgress.mts').reportRemaining('transcript_fields', remaining),
    };
}

/**
 * @param {Partial<Deps>} [given] test seam
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const present = await deps.getOne(`SELECT to_regclass('transcriptions') IS NOT NULL AS present`);
    if (present?.present !== true) return { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    await deps.init();
    const out = await deps.convert();
    await deps.report(out.remaining);
    if (out.failed > 0) throw new Error(`${out.failed} meeting note(s) could not be converted; this runs again at the next start`);
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[transcript-fields-seal-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
