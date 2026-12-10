#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: meeting recordings stored in clear before they were sealed (2026-12): the durable copy in object
 * storage and the copy in saved-recordings/ on this pod are sealed under the note's scope key (its organisation's,
 * or its owner's for a note without one), through core/meetingNotes/audioSealConversion.mts.
 *
 * Batched (keyset), one recording at a time as a stream, idempotent: each row is marked once its copies are known to
 * be sealed (compare-and-set on the object key). A recording waiting for its key, or for object storage that is
 * unreachable, is skipped; a row that failed for another reason makes this entry fail, so the ladder runs it again at
 * the next start. Reports the rows still to go (security/conversionProgress.mts, job `meeting_audio`).
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/meeting-audio-seal-2026-12.js
 */

/**
 * @typedef {{
 *   getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>,
 *   run: (sql: string, params?: unknown[]) => Promise<unknown>,
 *   convert: () => Promise<{ converted: number, waiting: number, failed: number, remaining: number }>,
 *   report: (remaining: number) => Promise<unknown>,
 * }} Deps
 */

/** @returns {Deps} */
function defaultDeps() {
    const db = require('../db');
    return {
        getOne: db.getOne,
        run: db.run,
        convert: () => require('../core/meetingNotes/audioSealConversion.mts').convertMeetingAudio(),
        report: (remaining) => require('../security/conversionProgress.mts').reportRemaining('meeting_audio', remaining),
    };
}

/**
 * @param {Partial<Deps>} [given] test seam
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const present = await deps.getOne(`SELECT to_regclass('transcriptions') IS NOT NULL AS present`);
    if (present?.present !== true) return { converted: 0, waiting: 0, failed: 0, remaining: 0 };
    await deps.run(`ALTER TABLE transcriptions ADD COLUMN IF NOT EXISTS audio_sealed BOOLEAN NOT NULL DEFAULT false`);
    const out = await deps.convert();
    await deps.report(out.remaining);
    if (out.failed > 0) throw new Error(`${out.failed} recording(s) could not be sealed; this runs again at the next start`);
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[meeting-audio-seal-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
