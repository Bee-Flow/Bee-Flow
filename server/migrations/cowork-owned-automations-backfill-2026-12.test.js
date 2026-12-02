// @typecheck
/**
 * Marking the automations Cowork made before an automation could name its item: only those the data proves Cowork made
 * for that very item and that their owner has not made their own. Everything else stays an ordinary automation. On the
 * boot ladder's schema (PGlite).
 *
 * Run: cd server && node --test migrations/cowork-owned-automations-backfill-2026-12.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');
const { ladderPglite } = require('../testUtils/pgliteTemplate');
const { insertRow } = require('../testUtils/pgliteSeed');

const { pg, close } = usePglitePool(ladderPglite());
const { up } = require('./cowork-owned-automations-backfill-2026-12');
test.after(close);

const USER = 'u-backfill';
const ITEM_AT = '2026-11-20T08:00:00Z';
const LATER = '2026-11-20T08:00:05Z';

/** @param {string} id @param {Record<string, unknown>} [over] */
const schedule = (id, over = {}) => insertRow(pg, 'cowork_schedules', { id, user_id: USER, title: 'Item', prompt: 'p', next_run_at: '2026-12-10T00:00:00Z', created_at: ITEM_AT, ...over });
/** @param {string} id @param {Record<string, unknown>} [over] */
const automation = (id, over = {}) => insertRow(pg, 'automations', { id, user_id: USER, title: id, definition_json: '{}', created_at: LATER, ...over });
/** The first version of an automation, made from a template of this id. */
const fromTemplate = (/** @type {string} */ automationId, /** @type {string} */ templateId) => insertRow(pg, 'automation_versions', {
    id: `v-${automationId}`, automation_id: automationId, version: 1, definition_json: '{}', saved_by_user_id: USER,
    description_json: JSON.stringify([{ code: 'created_from_template', params: { template: 'T', templateId } }]),
});
const ownerOf = async (/** @type {string} */ id) => (await pg.query('SELECT cowork_schedule_id FROM automations WHERE id = $1', [id])).rows[0]?.cowork_schedule_id ?? null;

test.before(async () => {
    await schedule('s1', { plan_automation_id: 'plan-now' });
    await schedule('s2', { plan_automation_id: 'chosen' });
    await schedule('s3', { plan_automation_id: 'from-template' });
    await schedule('s4', { plan_automation_id: 'from-package' });
    await schedule('s5', { plan_automation_id: 'gallery' });
    await schedule('s6', { plan_automation_id: 'plan-other' });
    await insertRow(pg, 'cowork_templates', { id: 'tpl-1', organization_id: 'o1', title: 'T', brief: 'b' });

    await automation('plan-now', { created_from_chat_id: 'cw_s1_lq3' });
    await automation('plan-earlier', { created_from_chat_id: 'cw_s1_lp0' });
    await automation('goal-check', { created_from_chat_id: 'cwg_s1_lq9' });
    // The person's own automation, chosen as an item's steps: no proof of Cowork at all.
    await automation('chosen', { created_from_chat_id: 'bs_lz1' });
    await automation('builder-plain');
    // Made from templates for the item it is the plan of.
    await automation('from-template');
    await fromTemplate('from-template', 'tpl-1');
    await automation('from-package');
    await fromTemplate('from-package', 'package:key-1');
    // A Studio gallery template is not a Cowork template.
    await automation('gallery');
    await fromTemplate('gallery', 'gallery-template-7');
    // Cowork made them, and then their owner made them their own.
    await automation('switched-on', { created_from_chat_id: 'cw_s1_a1', is_active: true });
    await automation('in-a-project', { created_from_chat_id: 'cw_s1_a2', project_id: 'p1' });
    await automation('in-the-trash', { created_from_chat_id: 'cw_s1_a3', deleted_at: LATER });
    await automation('shared', { created_from_chat_id: 'cw_s1_a4' });
    await insertRow(pg, 'automation_shares', { id: 'sh1', automation_id: 'shared', principal_type: 'user', principal_id: 'u2', role: 'view', created_by: USER });
    // Made for s1, but another item uses it as its plan.
    await automation('plan-other', { created_from_chat_id: 'cw_s1_a5' });
    // Another owner's automation whose session id names s1.
    await automation('stranger', { created_from_chat_id: 'cw_s1_a6', user_id: 'u-other' });
    // An item that is gone.
    await automation('orphan', { created_from_chat_id: 'cw_gone_a7' });

    await up();
});

test('the plans Cowork drafted for an item belong to it, its earlier ones and its goal check too', async () => {
    assert.deepStrictEqual(
        [await ownerOf('plan-now'), await ownerOf('plan-earlier'), await ownerOf('goal-check')],
        ['s1', 's1', 's1'],
    );
});

test('a plan made from a Cowork template or package belongs to its item; one from a Studio gallery template does not', async () => {
    assert.deepStrictEqual(
        [await ownerOf('from-template'), await ownerOf('from-package'), await ownerOf('gallery')],
        ['s3', 's4', null],
    );
});

test('an automation the person chose as the steps, or made in the builder, stays theirs', async () => {
    assert.deepStrictEqual([await ownerOf('chosen'), await ownerOf('builder-plain')], [null, null]);
});

test('what its owner made their own stays visible: switched on, filed, trashed, shared, used by another item', async () => {
    for (const id of ['switched-on', 'in-a-project', 'in-the-trash', 'shared', 'plan-other']) {
        assert.strictEqual(await ownerOf(id), null, id);
    }
});

test('another owner\'s automation and one whose item is gone are left alone', async () => {
    assert.deepStrictEqual([await ownerOf('stranger'), await ownerOf('orphan')], [null, null]);
});

test('a second run marks nothing new', async () => {
    assert.deepStrictEqual(await up(), { marked: 0 });
});

test('registered on the boot ladder', () => {
    assert.ok(require('../boot/bootMigrations').LOOSE_MIGRATIONS.includes('cowork-owned-automations-backfill-2026-12'));
});
