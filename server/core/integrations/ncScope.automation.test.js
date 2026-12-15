'use strict';

// Separate sessions exercise the same locking and cross-worker visibility
// that apply when users change their settings during an automation.
const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const enabled = process.env.REQUIRE_POSTGRES === '1';
let pool, settings;
before(async () => {
    if (!enabled) return;
    pool = require('../../db').pool;
    settings = require('./ncScope');
    await require('../../stores/configStore').initDB();
});
after(async () => { if (pool) await pool.end(); });

for (const level of ['user', 'org']) {
    test(`concurrent ${level} Nextcloud restrictions both survive and apply immediately`, { skip: !enabled }, async t => {
        const id = randomUUID();
        const key = level === 'org' ? settings._orgKey(id) : settings._userKey(id);
        const subject = level === 'org' ? { orgId: id } : { userId: id };
        const read = level === 'org' ? settings.getOrgScopeDoc : settings.getUserScopeDoc;
        const save = level === 'org' ? settings.saveOrgScope : settings.saveUserScope;
        const audit = t.mock.method(require('../../stores/guardrailEventStore'), 'logGuardrailEvent', async () => {});
        t.after(() => pool.query('DELETE FROM config WHERE key = $1', [key]));
        assert.equal(await read(id), null);
        const apps = ['nextcloud', 'nextcloud-mail', 'nextcloud-calendar', 'nextcloud-talk', 'nextcloud-tables'];
        await Promise.all(apps.map(app => save(id, { integrations: { [app]: { mode: 'off' } } })));
        const scope = await settings.resolveNcScope(subject);
        for (const app of apps) assert.equal(scope[app].mode, 'off', app);
        assert.equal(audit.mock.callCount(), apps.length);
        const previous = await read(id);
        await pool.query('UPDATE config SET value = $2 WHERE key = $1', [key,
            JSON.stringify({ v: 1, integrations: { ...previous.integrations, 'nextcloud-deck': { mode: 'off' } } })]);
        assert.equal((await read(id)).integrations['nextcloud-deck'].mode, 'off');
        await save(id, { integrations: { 'nextcloud-mail': { mode: 'all' } } });
        const updated = await settings.resolveNcScope(subject);
        assert.equal(updated['nextcloud-deck'].mode, 'off');
        assert.equal(updated['nextcloud'].mode, 'off');
        assert.equal(updated['nextcloud-mail'].mode, 'all');
    });
}
