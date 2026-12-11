#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: the automation run history written in clear before it was sealed (2026-12): step input and output
 * (automation_run_steps) and the full copies of large outputs (automation_run_full_outputs) are sealed under the
 * run's scope, through stores/automationStore/runSealConversion.mts.
 *
 * Batched (keyset), compare-and-set per row, idempotent: what is left is read from the data. A run whose key waits for
 * its owner's session (zero-knowledge without escrow) is skipped; a row that failed for another reason makes this
 * entry fail, so the ladder runs it again at the next start. Reports the rows still to go
 * (security/conversionProgress.mts, job `automation_runs`).
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/automation-run-seal-2026-12.js
 */

/**
 * @typedef {{
 *   getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>,
 *   convert: () => Promise<{ converted: number, waiting: number, failed: number, remaining: number }>,
 *   report: (remaining: number) => Promise<unknown>,
 * }} Deps
 */

/** @returns {Deps} */
function defaultDeps() {
    const db = require('../db');
    return {
        getOne: db.getOne,
        convert: () => require('../stores/automationStore/runSealConversion.mts').convertRunHistory(),
        report: (remaining) => require('../security/conversionProgress.mts').reportRemaining('automation_runs', remaining),
    };
}

/**
 * @param {Partial<Deps>} [given] test seam
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const present = await deps.getOne(`SELECT to_regclass('automation_run_steps') IS NOT NULL AND to_regclass('automation_run_full_outputs') IS NOT NULL AS present`);
    if (present?.present !== true) return { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    const out = await deps.convert();
    await deps.report(out.remaining);
    if (out.failed > 0) throw new Error(`${out.failed} run record(s) could not be sealed; this runs again at the next start`);
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[automation-run-seal-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
