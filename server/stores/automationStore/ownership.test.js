// @typecheck strict
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const { listOwnerDependencies } = require('./ownership');

before(async () => {
    await listOwnerDependencies('org', {});
    await pg.exec(`
        INSERT INTO users (id, username, "organizationId", status) VALUES
            ('old','old@example.test','org','disabled'), ('new','Alex','org','active'),
            ('out','Other','other','active'), ('free','Nobody','org','active');
        INSERT INTO projects (id, name, owner_id, organization_id, kind, stage, stage_of) VALUES
            ('dev','Invoices','old','org','solution',NULL,NULL),
            ('otherDev','Do not reveal','out','other','solution',NULL,NULL),
            ('uat','Dev UAT','new','org','solution','uat','dev'),
            ('prd','Dev PRD','old','org','solution','prd','dev'),
            ('paused','Paused','old','org','solution','uat','otherDev');
        INSERT INTO solution_stages (project_id, solution_id, stage, organization_id, run_as_user_id, created_by, enabled) VALUES
            ('uat','dev','uat','org','old','old',TRUE), ('prd','dev','prd','org','old','old',TRUE),
            ('paused','otherDev','uat','org','stage-principal:one','old',FALSE),
            ('foreign','elsewhere','uat','other','old','old',TRUE);
        INSERT INTO automations (id, user_id, title, definition_json, organization_id, project_id) VALUES
            ('legacy','old','Old job','{"private":true}',NULL,NULL), ('block','old','Step','{}','org',NULL),
            ('other','old','Not ours','{}','other',NULL), ('cross','out','Other user','{}','org',NULL),
            ('copy','old','Managed','{}','org','prd'), ('cowork','old','Cowork','{}','org',NULL),
            ('deleted','free','Removed','{}','org',NULL);
        UPDATE automations SET kind = 'block' WHERE id = 'block';
        INSERT INTO cowork_schedules (id, user_id, title, prompt, next_run_at) VALUES ('owned','old','Item','p',NOW());
        UPDATE automations SET cowork_schedule_id = 'owned' WHERE id = 'cowork';
        UPDATE automations SET deleted_at = NOW() WHERE id = 'deleted';
    `);
});
after(close);

test('lists only local people with dependencies, including disabled accounts, without email', async () => {
    const actual = await listOwnerDependencies('org', {});
    assert.deepEqual(actual, { rows: [
        { id: 'new', name: 'Alex', active: true }, { id: 'old', name: 'old', active: false },
    ], more: false });
    assert.deepEqual(await listOwnerDependencies('org', { q: 'aLe' }), { rows: [actual.rows[0]], more: false });
    assert.deepEqual(await listOwnerDependencies('org', { ownerId: 'out' }), { rows: [], more: false });
});

test('separates personal work from stage copies and attributes both stage responsibilities', async () => {
    const { rows } = await listOwnerDependencies('org', { ownerId: 'old' });
    assert.deepEqual(rows.map(row => row.id), ['legacy', 'block', 'paused', 'prd', 'uat']);
    assert.equal(JSON.stringify(rows).includes('private'), false);
    assert.deepEqual(rows.slice(2).map(row => row.title), [null, 'Invoices', 'Invoices']);
    assert.deepEqual(rows.slice(2).map(row => [row.runsAs, row.ownsStage, row.enabled]), [
        [false, true, false], [true, true, true], [true, false, true],
    ]);
    const result = await listOwnerDependencies('org', { ownerId: 'new' });
    assert.deepEqual(result.rows.map(row => [row.id, row.runsAs, row.ownsStage]), [['uat', false, true]]);
});

test('supports browsing a long inventory without truncating it silently', async () => {
    await pg.exec(`
        INSERT INTO automations (id, user_id, title, definition_json, organization_id)
        SELECT 'row-' || n, 'free', 'Item', '{}', 'org' FROM generate_series(1,101) n;
    `);
    const first = await listOwnerDependencies('org', { ownerId: 'free' });
    const rest = await listOwnerDependencies('org', { ownerId: 'free', page: 1 });
    assert.equal(first.rows.length, 100);
    assert.equal(first.more, true);
    assert.equal(rest.more, false);
    assert.equal(new Set([...first.rows, ...rest.rows].map(row => row.id)).size, 101);
});
