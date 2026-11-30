// @typecheck
/**
 * project_sidebar_pins on a real Postgres (PGlite): a person's own pins, oldest first, idempotent, capped, and gone
 * with the project.
 *
 * Run: cd server && node --test stores/projectSidebarPins.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { pgliteDb, createProjectScopedSchema } = require('../testUtils/pgliteDb');
const { makeProjectSidebarPins, MAX_PINS } = require('./projectSidebarPins.mts');
const { PROJECT_SIDEBAR_PINS_DDL } = require('./ddl/project-sidebar-pins-2026-11.js');

const { pg, db } = pgliteDb();
const store = makeProjectSidebarPins(db);
const IDS = Array.from({ length: MAX_PINS + 2 }, (_, i) => `p${i + 1}`);

before(() => createProjectScopedSchema(pg, PROJECT_SIDEBAR_PINS_DDL.join(';\n'), IDS));
after(async () => { await pg.close(); });

test('the schema can be created again without changes', async () => {
    for (const sql of PROJECT_SIDEBAR_PINS_DDL) await pg.exec(sql);
});

test('a pin is the person\'s own, listed oldest first; pinning twice keeps one; unpinning removes it', async () => {
    assert.deepStrictEqual(await store.listForUser('ann'), []);
    assert.strictEqual(await store.setPinned('ann', 'p2', true), true);
    assert.strictEqual(await store.setPinned('ann', 'p1', true), true);
    assert.strictEqual(await store.setPinned('ann', 'p2', true), true);
    await store.setPinned('ben', 'p3', true);
    assert.deepStrictEqual(await store.listForUser('ann'), ['p2', 'p1']);
    assert.deepStrictEqual(await store.listForUser('ben'), ['p3'], 'another person sees only their own');
    assert.strictEqual(await store.setPinned('ann', 'p2', false), true);
    assert.deepStrictEqual(await store.listForUser('ann'), ['p1']);
});

test('at most MAX_PINS per person; a project already pinned stays pinned at the cap', async () => {
    for (const id of IDS.slice(0, MAX_PINS)) await store.setPinned('cas', id, true);
    assert.strictEqual(await store.setPinned('cas', IDS[MAX_PINS], true), false);
    assert.strictEqual(await store.setPinned('cas', IDS[0], true), true);
    assert.strictEqual((await store.listForUser('cas')).length, MAX_PINS);
});

test('a pin goes with its project', async () => {
    await store.setPinned('dan', 'p5', true);
    await pg.query('DELETE FROM projects WHERE id = $1', ['p5']);
    assert.deepStrictEqual(await store.listForUser('dan'), []);
});
