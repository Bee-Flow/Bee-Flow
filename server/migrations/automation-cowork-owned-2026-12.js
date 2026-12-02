// @typecheck strict
/**
 * Migration: automations that belong to a Cowork item (2026-12).
 *
 * Cowork stores the fixed steps it makes for an item (its plan, a goal's check) as an automation, so the item can run
 * them on the automation engine. Those automations are Cowork's, not the person's: they stay out of every list that
 * shows a person their automations, and they go when the item goes.
 *
 *   - `cowork_schedule_id` names the item an automation belongs to. NULL is an ordinary automation, which is what
 *     every existing row is until the one-time backfill (cowork-owned-automations-backfill-2026-12) marks the ones
 *     Cowork made;
 *   - the foreign key cascades, so deleting the item deletes its automations in the same statement, whichever path
 *     deletes it (the item's own delete, a hand-over, an erased account);
 *   - an index on the column for "the automations of this item" and the lists that leave them out.
 *
 * An automation a person chose as an item's steps themselves is never marked: it stays theirs.
 *
 * The cowork tables live in stores/ddl/cowork-2026-08.js, the boot DDL of coworkStore. This migration runs from
 * automationStore's ladder, which may come first on a fresh database, so it applies that DDL itself before the foreign
 * key references cowork_schedules (as agent-mail-trigger-2026-11 does).
 *
 * Idempotent: ADD COLUMN / CREATE INDEX IF NOT EXISTS.
 */

const { exec } = require('../db');

async function up() {
    await require('../stores/ddl/cowork-2026-08').up();
    await exec(`ALTER TABLE automations ADD COLUMN IF NOT EXISTS cowork_schedule_id TEXT REFERENCES cowork_schedules(id) ON DELETE CASCADE`);
    await exec(`CREATE INDEX IF NOT EXISTS idx_automations_cowork_schedule ON automations(cowork_schedule_id) WHERE cowork_schedule_id IS NOT NULL`);
}

module.exports = { up };

if (require.main === module) {
    up().then(() => process.exit(0)).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
