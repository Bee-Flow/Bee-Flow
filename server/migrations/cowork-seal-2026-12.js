#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: Cowork content written before it was sealed (2026-12), an item's instructions and last result, a
 * run's answer, review, activity and context, and the prompt and last result of ai_tasks rows, is sealed under the
 * owner's key, through stores/cowork/coworkSealConversion.mts.
 *
 * Batched (keyset) per table, compare-and-set per row, idempotent: what is left is read from the data. An owner whose
 * key cannot be had now (zero-knowledge, automations off) is skipped and counted; a row that failed for another reason
 * makes this entry fail, so the ladder runs it again at the next start. Reports the rows still to go
 * (security/conversionProgress.mts, job `cowork_runs`).
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/cowork-seal-2026-12.js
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
        // The review and activity columns come with the store's schema.
        init: () => require('../stores/coworkStore').initDB(),
        convert: () => require('../stores/cowork/coworkSealConversion.mts').convertCowork(),
        report: (remaining) => require('../security/conversionProgress.mts').reportRemaining('cowork_runs', remaining),
    };
}

/**
 * @param {Partial<Deps>} [given] test seam
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const present = await deps.getOne(`SELECT to_regclass('cowork_runs') IS NOT NULL AS present`);
    if (present?.present !== true) return { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    await deps.init();
    const out = await deps.convert();
    await deps.report(out.remaining);
    if (out.failed > 0) throw new Error(`${out.failed} Cowork row(s) could not be converted; this runs again at the next start`);
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[cowork-seal-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
