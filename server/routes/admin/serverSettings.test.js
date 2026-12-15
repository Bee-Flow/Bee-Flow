// @typecheck
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { serve } = require('../../testUtils/routeHarness');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { pg, close } = usePglitePool();
const settings = require('../../stores/serverSettings.mts');
const { siteIconsOn } = require('../../core/webSearch/siteIcons.mts');
const path = '/api/admin/server-settings';
const api = serve(path, require('./serverSettings'));
const user = { id: 'operator', role: 'admin' };
const edit = { name: 'WEB_SEARCH_SITE_ICONS', value: 0 };
const patch = (body) => api.call('PATCH', path, { user, body });

test.after(async () => {
    await api.close();
    await close();
});

test('both methods check platform access before reading or validating settings', async () => {
    for (const method of ['GET', 'PATCH']) {
        for (const who of [null, { role: 'user' }, { role: 'org_admin', organizationId: 'org' }]) {
            const response = await api.call(method, path, { user: who });
            assert.equal(response.status, who ? 403 : 401);
        }
    }
});

test('the router refuses unknown keys, arbitrary strings, invalid numbers and ambiguous batches', async () => {
    for (const changes of [
        [], [edit, edit], [edit, { name: 'SESSION_SECRET', value: null }],
        [{ name: '__proto__', value: 1 }], [{ name: 'PATH', value: 1 }],
        [{ name: 'DOCUMENT_PAGE_SIZE', value: 'Letter' }], [{ name: 'DOCUMENT_PAGE_SIZE', value: 2 }],
        [{ name: 'ENABLE_TASKS', value: true }], [{ name: 'CPU_PIPELINES_PREWARM', value: 1.5 }],
        [{ ...edit, value: '1' }], [{ ...edit, value: 2 }], [{ ...edit, extra: true }],
        [{ name: 'KB_MIN_SCORE', value: 1.1 }], [{ name: 'DIRECT_CHAT_RPM', value: 0.5 }],
    ]) {
        assert.equal((await patch({ revision: 0, changes })).status, 400);
    }
    assert.equal((await patch({ revision: -1, changes: [edit] })).status, 400);
    assert.equal((await patch({ revision: 0, changes: [edit], unsafe: true })).status, 400);
});

test('a platform admin can persist and reset a batch, with stale writes rejected by the real store', async (t) => {
    const audit = t.mock.method(require('../../stores/user/audit'), 'logAccessAudit', async () => {});
    await settings.loadAtBoot();
    const initial = await api.call('GET', path, { user });
    assert.equal(initial.status, 200);
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.equal(initial.body.revision, 0);
    assert.ok(initial.body.reference.server.includes('SESSION_SECRET'));
    const changes = [edit, { name: 'KB_MIN_SCORE', value: 0.4 }, { name: 'DIRECT_CHAT_RPM', value: 42 }];
    const written = await patch({ revision: 0, changes });
    assert.equal(written.status, 200);
    assert.equal(written.headers.get('cache-control'), 'no-store');
    assert.equal(written.body.revision, 1);
    assert.equal(written.body.settings.find(v => v.name === 'DIRECT_CHAT_RPM').pending, true);
    assert.equal(siteIconsOn(), false);
    assert.equal(audit.mock.callCount(), 1);
    const [, , key, who, before, after] = audit.mock.calls[0].arguments;
    assert.equal(who, user.id);
    assert.deepEqual(before, { revision: 0 });
    assert.deepEqual(after, { revision: 1, changes });

    const stale = await patch({ revision: 0, changes: [{ ...edit, value: 1 }] });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'settings_changed');
    assert.equal(audit.mock.callCount(), 1);
    const row = await pg.query('SELECT value FROM config WHERE key = $1', [key]);
    assert.deepEqual(JSON.parse(row.rows[0].value), { revision: 1, values: {
        WEB_SEARCH_SITE_ICONS: 0, KB_MIN_SCORE: 0.4, DIRECT_CHAT_RPM: 42,
    } });

    await settings.loadAtBoot();
    const reloaded = await api.call('GET', path, { user });
    assert.equal(reloaded.body.settings.find(v => v.name === 'DIRECT_CHAT_RPM').active, 42);
    const reset = await patch({ revision: 1, changes: changes.map(({ name }) => ({ name, value: null })) });
    assert.equal(reset.body.revision, 2);
    const rpm = reset.body.settings.find(v => v.name === 'DIRECT_CHAT_RPM');
    assert.equal(rpm.override, null);
    assert.equal(rpm.pending, true);
    assert.equal(rpm.active, 42);
    await settings.loadAtBoot();
    assert.equal((await settings.readSettings()).settings.some(v => v.pending), false);
});

test('all dashboard controls round-trip through persistence, activation and reset', async () => {
    const { settingValue } = require('../../config/serverSettings/current.mts');
    await settings.loadAtBoot();
    const initial = await settings.readSettings();
    const changes = initial.settings.map(s => ({ name: s.name, value: s.defaultValue === s.max ? s.min : s.max }));
    const saved = await patch({ revision: initial.revision, changes });
    assert.equal(saved.status, 200);
    for (const row of saved.body.settings) assert.equal(row.pending, row.restart, row.name);

    await settings.loadAtBoot();
    const loaded = await settings.readSettings();
    for (const row of loaded.settings) {
        const value = row.defaultValue === row.max ? row.min : row.max;
        assert.equal(row.active, value, row.name);
        assert.equal(settingValue(row.name), row.options?.[value] ?? String(value), row.name);
    }

    const cleared = await patch({ revision: loaded.revision, changes: changes.map(({ name }) => ({ name, value: null })) });
    assert.equal(cleared.status, 200);
    for (const row of cleared.body.settings) assert.equal(row.pending, row.restart, row.name);
    await settings.loadAtBoot();
    for (const row of (await settings.readSettings()).settings) {
        assert.equal(row.active, null, row.name);
        assert.equal(settingValue(row.name), process.env[row.name], row.name);
    }
    const audit = await pg.query('SELECT changed_by FROM access_audit_log WHERE action = $1', ['server_settings_updated']);
    assert.deepEqual(audit.rows.map(r => r.changed_by), [user.id, user.id]);
});
