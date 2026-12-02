// @typecheck
/**
 * automation-cowork-owned-2026-12 against a real Postgres (PGlite behind the real db.js).
 *
 * Proven: an existing automation stays an ordinary one; an automation can name the Cowork item it belongs to, only an
 * existing one; deleting the item deletes its automations and nothing else; a second run is a no-op; the migration is
 * registered in the automationStore ladder.
 *
 * Run: cd server && node --test migrations/automation-cowork-owned-2026-12.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const { up } = require('./automation-cowork-owned-2026-12');

const automation = (/** @type {string} */ id, /** @type {string | null} */ scheduleId = null) => pg.query(
    `INSERT INTO automations (id, user_id, title, definition_json, cowork_schedule_id) VALUES ($1, 'u1', 't', '{}', $2)`,
    [id, scheduleId],
);
const ids = async () => (await pg.query('SELECT id FROM automations ORDER BY id')).rows.map((r) => r.id);

before(async () => {
    await require('./automation-builder-2026-05-init').up();
    await pg.query(`INSERT INTO automations (id, user_id, title, definition_json) VALUES ('old', 'u1', 't', '{}')`);
    await up();
});
after(close);

test('an existing automation names no item', async () => {
    const { rows } = await pg.query(`SELECT cowork_schedule_id FROM automations WHERE id = 'old'`);
    assert.strictEqual(rows[0].cowork_schedule_id, null);
});

test('an automation can belong to an existing Cowork item only', async () => {
    await pg.query(`INSERT INTO cowork_schedules (id, user_id, title, prompt, next_run_at) VALUES ('s1', 'u1', 't', 'p', NOW())`);
    await automation('own', 's1');
    await assert.rejects(automation('ghost', 'nope'), /foreign key|violates/i);
});

test('deleting the item deletes its automations and nothing else', async () => {
    await pg.query(`INSERT INTO cowork_schedules (id, user_id, title, prompt, next_run_at) VALUES ('s2', 'u1', 't', 'p', NOW())`);
    await automation('own-2', 's2');
    await automation('plain');
    await pg.query(`DELETE FROM cowork_schedules WHERE id = 's2'`);
    assert.deepStrictEqual(await ids(), ['old', 'own', 'plain']);
});

test('a second run is a no-op', async () => {
    await up();
    assert.deepStrictEqual(await ids(), ['old', 'own', 'plain']);
});

test('registered in the automationStore ladder', () => {
    assert.ok(require('../stores/automationStore/core').MIGRATIONS.includes('automation-cowork-owned-2026-12'));
});
