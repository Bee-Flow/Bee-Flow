'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const configStore = require('../../stores/configStore');
const guard = require('./ncScopeGuard');
const USER = 'u-1';
const ORG = 'org-1';
const setOrgScope = integrations => configStore.setConfig(`org_nc_scope_${ORG}`, { v: 1, integrations });
const setUserScope = integrations => configStore.setConfig(`user_nc_scope_${USER}`, { v: 1, integrations });

before(async () => {
    await configStore.initDB();
    await require('../../stores/userStore').initDB();
    await pg.exec(`
        INSERT INTO organizations (id, name) VALUES ('org-1', 'One');
        INSERT INTO users (id, username, "organizationId", status) VALUES ('u-1','owner','org-1','active');
    `);
});
after(close);
beforeEach(async () => {
    guard.invalidateScopeCache();
    await setOrgScope({});
    await setUserScope({});
});

test('a change on another server applies immediately to tools, previews and queued deliveries', async () => {
    const { acceptsDelivery } = require('../../automation/triggerBus/sourceAccess.mts');
    const source = { provider: 'nextcloud', event: 'file.new' };
    const delivery = { userId: USER, organizationId: ORG, payload: { ...source, path: '/Project/file.txt' },
        trigger: { kind: 'app_event', appEvent: source } };
    const enter = () => acceptsDelivery(delivery, async () => true);
    const read = () => guard.checkToolCall({ toolName: 'nextcloud_read_file', toolArgs: { path: '/Project/file.txt' }, userId: USER });
    assert.equal(await enter(), true);
    assert.equal(await read(), null);
    // Use a separate writer, with no cache invalidation on this instance.
    await pg.exec(`UPDATE config SET value = '{"v":1,"integrations":{"nextcloud":{"mode":"off"}}}' WHERE key = 'org_nc_scope_org-1'`);
    assert.equal(await enter(), false);
    assert.equal((await read())?.nc_scope_denied, true);
});

test('Nextcloud activity respects the current Files selection, including the raw text of grouped rows', async () => {
    const rows = ['/Allowed/report.txt', '/Allowed2/costs.txt', '/Private/secret.txt', ''].map((objectName, n) => ({
        id: n + 1, objectName, objectId: n + 101, objectType: 'files', type: 'file_changed',
        subject: 'Moved Private/secret.txt to Allowed/report.txt', message: '/Private/secret.txt',
        link: 'https://example.invalid/Private', richKeys: ['newfile', 'oldfile'],
    }));
    rows.push({ id: 5, type: 'shared', objectName: '/Private/other' });
    const source = { activities: [...rows, { id: 6, type: 'calendar' }], count: 6 };
    const list = (name) => guard.guardedNcCall(name, {}, { userId: USER, orgId: ORG }, async () => source);
    assert.deepEqual(await list('nextcloud_activity_list'), source);
    await setOrgScope({ nextcloud: { mode: 'selected', selected: ['/Allowed'] } });
    for (const name of ['nextcloud_activity_list', 'nextcloud_activity_list_for_file']) {
        const view = await list(name);
        assert.deepEqual(view.activities.map(row => row.id), [1, 6]);
        assert.equal(view.count, 2);
        assert.deepEqual(view.activities[0].richKeys, ['newfile', 'oldfile']);
        assert.doesNotMatch(JSON.stringify(view), /Private|secret|costs|Allowed2/);
    }
    await setUserScope({ nextcloud: { mode: 'off' } });
    assert.deepEqual((await list('nextcloud_activity_list')).activities, [{ id: 6, type: 'calendar' }]);
    assert.equal(source.activities.length, 6, 'the per-account input must not be mutated');
    assert.match(source.activities[0].subject, /Private/);
});

test('waiting Nextcloud deliveries recheck the exact resource under current owner and organisation grants', async t => {
    const { acceptsDelivery } = require('../../automation/triggerBus/sourceAccess.mts');
    const enter = (event, data) => {
        const source = { provider:'nextcloud', event };
        return acceptsDelivery({ userId:USER, organizationId:ORG, session:null, payload:{...data,...source},
            trigger:{ kind:'app_event', appEvent:source } }, async () => true);
    };
    const path = '/Allowed/now.txt';
    assert.equal(await enter('file.new', { path }), true);
    await setOrgScope({
        nextcloud: { mode: 'selected', selected: ['/Allowed'] },
        'nextcloud-mail': { mode:'selected', selected:['7'] },
        'nextcloud-calendar': { mode:'selected', selected:['team'] },
        'nextcloud-deck': { mode:'selected', selected:['2'] },
        'nextcloud-talk': { mode:'selected', selected:['r1'] },
        'nextcloud-forms': { mode:'selected', selected:['34'] },
        'nextcloud-tables': { mode:'selected', selected:['97'] },
    });
    assert.equal(await enter('file.new', { path }), true);
    assert.equal(await enter('file.changed', { path:'/Other/now.txt' }), false);
    assert.equal(await enter('share.received', { path:'/Allowed2/now.txt' }), false);
    assert.equal(await enter('file.copied', { path, oldPath:'/Other/before.txt' }), false);
    assert.equal(await enter('activity.new', { type:'file_created', path:'/Other/before.txt' }), false);
    assert.equal(await enter('file.new', { path, raw:{ objectName:path, subject:'Moved from /Other/before.txt' } }), false);
    for (const [event,key,value] of [
        ['calendar.event.upcoming','calendarUri','team'], ['mail.new','accountId',7],
        ['talk.message.received','roomToken','r1'], ['deck.card.completed','boardId',2],
        ['forms.submitted','formId',34], ['tables.row.deleted','tableId',97],
    ]) {
        assert.equal(await enter(event,{[key]:value}),true,event);
        assert.equal(await enter(event,{[key]:'different'}),false,event);
        assert.equal(await enter(event,{}),false,event);
    }
    await setUserScope({ nextcloud:{mode:'off'} });
    assert.equal(await enter('file.new',{path}),false);
    t.mock.method(configStore, 'getConfigsByKeys', async () => { throw new Error('db down'); });
    await assert.rejects(enter('mail.new',{accountId:7}), /db down/, 'a store failure stays retryable');
});

test('an invisible activity page advances the poll without changing cached rows for a later permission check', async () => {
    const { createNextcloudPollers, _ncActivityCacheReset } = require('../../automation/triggerBus/pollers/nextcloud');
    const { fetchLatestNextcloudMatch } = require('../../automation/triggerBus/latestMatch');
    const row = (id, objectName) => ({ id, objectName, objectType: 'files', type: 'file_created' });
    const rows = [row(2, '/Private/a'), row(3, '/Allowed/b')];
    let reads = 0;
    const sub = { id: 'scope-sub', userId: USER, lastCursor: '1' };
    const session = { user: { id: USER, organizationId: ORG } };
    const ctx = {
        store: () => ({ updateSubscription: async (_, patch) => Object.assign(sub, patch) }),
        ncScopeGuard: () => guard,
        mayReadSource: async () => true,
        loadSession: async () => session,
        nextcloudActivityTools: () => ({ executeNextcloudActivityTool: async (_, { since }) => {
            reads++;
            return { activities: since ? rows.filter(r => r.id === since + 1) : rows };
        } }),
    };
    const poll = createNextcloudPollers(ctx)['file.new'];
    const latest = () => fetchLatestNextcloudMatch(ctx, USER, 'file.new', {});
    await setUserScope({ nextcloud: { mode: 'selected', selected: ['/Allowed'] } });
    assert.deepEqual(await poll(sub, session), []);
    assert.equal(sub.lastCursor, '2');
    assert.deepEqual((await poll(sub, session)).map(e => e.path), ['/Allowed/b']);
    assert.equal((await latest()).path, '/Allowed/b');
    await setUserScope({ nextcloud: { mode: 'selected', selected: ['/Private'] } });
    assert.equal((await latest()).path, '/Private/a');
    await setUserScope({ nextcloud: { mode: 'off' } });
    assert.equal(await latest(), null);
    assert.equal(reads, 3, 'two poll positions and one preview, authorised anew on each read');
    _ncActivityCacheReset(USER);
});

test('a narrower selection during a slow Nextcloud read also withholds the response', async () => {
    const result = await guard.guardedNcCall('nextcloud_read_file', { path: '/Folder/a.txt' }, { userId: USER, orgId: ORG }, async () => {
        await setUserScope({ nextcloud: { mode: 'selected', selected: ['/Other'] } });
        return { content: 'old grant' };
    });
    assert.equal(result.nc_scope_denied, true);
    assert.equal(result.content, undefined);
});

test('unreadable access settings cannot authorize a tool, even after a successful read', async () => {
    const read = () => guard.checkToolCall({ toolName: 'nextcloud_list_files', userId: USER, orgId: ORG });
    assert.equal(await read(), null);
    for (const doc of ['broken', 'null', '[]', '{"v":3,"integrations":{}}', '{"integrations":{"nextcloud":{"mode":"broken"}}}']) {
        await pg.query('UPDATE config SET value = $1 WHERE key = $2', [doc, 'user_nc_scope_u-1']);
        assert.equal((await read())?.nc_scope_denied, true);
    }
});
