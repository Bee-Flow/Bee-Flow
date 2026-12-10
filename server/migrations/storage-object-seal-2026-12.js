#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: files stored in object storage in clear before they were sealed (2026-12): the app files, the files
 * a run produced, the files a form visitor uploaded, the files of chat messages and the images are sealed under the
 * scope they belong to, through stores/storage/objectSealConversion.mts.
 *
 * Idempotent: what is left is read from the objects themselves (the marker of a sealed object), so a rerun picks up
 * where the last one stopped, one object in memory at a time. Each object is sealed, opened again in memory, written
 * back and read back through the normal reader before it counts as converted. An object whose key waits for its
 * owner's session (zero-knowledge without escrow) is skipped and counted; one over STORAGE_SEAL_CONVERSION_MAX_MB
 * (default 512, 0 = no limit) is skipped and counted; a failure makes this entry fail, so the ladder runs it again at
 * the next start. Reports the objects still to go (security/conversionProgress.mts, job `storage_objects`).
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/storage-object-seal-2026-12.js
 */

/**
 * @typedef {{
 *   convert: () => Promise<{ converted: number, waiting: number, failed: number, skipped: number, remaining: number }>,
 *   report: (remaining: number) => Promise<unknown>,
 * }} Deps
 */

/** @returns {Deps} */
function defaultDeps() {
    return {
        convert: () => require('../stores/storage/objectSealConversion.mts').convertStorageObjects(),
        report: (remaining) => require('../security/conversionProgress.mts').reportRemaining('storage_objects', remaining),
    };
}

/**
 * @param {Partial<Deps>} [given] test seam
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const out = await deps.convert();
    await deps.report(out.remaining);
    if (out.failed > 0) throw new Error(`${out.failed} stored file(s) could not be sealed; this runs again at the next start`);
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[storage-object-seal-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
