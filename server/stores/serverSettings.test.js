// @typecheck
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAtBoot, readSettings, saveSettings, validChanges } = require('./serverSettings.mts');
const { settings } = require('../config/serverSettings/catalog.mts');
const { accepts } = require('../config/serverSettings/spec.mts');
const { activeOverride, settingValue } = require('../config/serverSettings/current.mts');
const { readPrewarmSettings } = require('../boot/cpuPipelineWarmup');
const { documentPageSize } = require('../core/documents/render/pageSize.mts');
const { normalizeOrgPolicy } = require('../projects/participation/policy');
const { composeOptions } = require('../playbooks/composeRecipe');
const { siteIconsOn, siteIconsPerSearch } = require('../core/webSearch/siteIcons.mts');
const { stickySettings } = require('../core/llm/tierStickiness.mts');
const { tableLimits } = require('../core/automationRunner/tables/limits');
const { portableAssetBudget } = require('../appStudio/portableAssets.mts');
const { spendLimiter } = require('../utils/perUserRateLimit');

function fixture(initial = null) {
    let current = initial;
    const store = {
        getConfigFresh: async () => current,
        mutateConfig: async (_key, mutate) => {
            current = mutate(current);
            return current;
        },
    };
    return {
        store,
        save: (revision, values) => saveSettings({
            revision, changes: Object.entries(values).map(([name, value]) => ({ name, value })),
        }, 'operator', store, async () => {}),
    };
}

function environment(t, values) {
    for (const [name, value] of Object.entries(values)) {
        const original = process.env[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
        t.after(() => {
            if (original === undefined) delete process.env[name];
            else process.env[name] = original;
        });
    }
}

test('every reviewed setting has a usable default and enforceable bounds', () => {
    for (const spec of settings.values()) {
        const { name, min, max, defaultValue } = spec;
        assert.ok(accepts(spec, defaultValue), name);
        assert.ok(accepts(spec, min) && accepts(spec, max) && min < max, name);
        for (const value of [min - 1, max + 1, '1', NaN, Infinity, false]) assert.equal(accepts(spec, value), false, name);
        if (spec.kind !== 'decimal') assert.equal(accepts(spec, min + 0.1), false, name);
    }
    for (const name of ['MASTER_ENCRYPTION_KEY', 'SESSION_SECRET', 'CORE_DATABASE_URL', 'TRUST_PROXY_HOPS',
        'NODE_OPTIONS', 'LOGIN_THROTTLE_ENABLED', 'LICENSE_GRACE_WINDOW_SECONDS', 'SCALEWAY_API_KEY']) {
        assert.equal(validChanges([{ name, value: 1 }]), false, name);
        assert.equal(validChanges([{ name, value: null }]), false, name);
    }
});

test('only reviewed numbers leave the process, including when a stored row is obsolete', async (t) => {
    const marker = require('node:crypto').randomUUID();
    environment(t, {
        UNRELATED_LOCAL_VARIABLE: marker, SESSION_SECRET: marker,
        WEB_SEARCH_IMAGES_PER_SEARCH: marker, EMAIL_KB_PER_CHUNK_TOKENS: '900',
        KB_PER_CHUNK_TOKENS: undefined, DIRECT_CHAT_RPM: '1000001',
    });
    const { store } = fixture({ revision: 3, values: {
        SESSION_SECRET: 1, UNRELATED_LOCAL_VARIABLE: 2, WEB_SEARCH_SITE_ICONS: marker, DIRECT_CHAT_RPM: 0,
    } });
    await loadAtBoot(store);
    const response = await readSettings(store);
    const json = JSON.stringify(response);
    assert.ok(!json.includes(marker));
    assert.ok(!json.includes('UNRELATED_LOCAL_VARIABLE'));
    assert.equal(activeOverride('SESSION_SECRET'), undefined);
    assert.equal(response.settings.some(s => s.override !== null), false);
    const row = name => response.settings.find(s => s.name === name);
    assert.equal(row('WEB_SEARCH_IMAGES_PER_SEARCH').invalidEnvironment, true);
    assert.equal(row('WEB_SEARCH_IMAGES_PER_SEARCH').environment, null);
    assert.equal(row('DIRECT_CHAT_RPM').invalidEnvironment, true);
    assert.equal(row('KB_PER_CHUNK_TOKENS').environment, 900);
    assert.equal(row('KB_PER_CHUNK_TOKENS').environmentName, 'EMAIL_KB_PER_CHUNK_TOKENS');
});

test('live consumers use saved zero, decimal and integer values, without modifying an injected or real environment', async (t) => {
    environment(t, { WEB_SEARCH_SITE_ICONS: '1', WEB_SEARCH_SITE_ICONS_PER_SEARCH: '6' });
    const { store, save } = fixture();
    await loadAtBoot(store);
    await save(0, {
        WEB_SEARCH_SITE_ICONS: 0, WEB_SEARCH_SITE_ICONS_PER_SEARCH: 0, AUTO_TIER_ESCALATE_MIN: 0.25,
        AUTOMATION_TABLE_MAX_ROWS: 33, STUDIO_APP_PORTABLE_ASSET_BYTES: 256,
    });
    assert.equal(siteIconsOn(), false);
    assert.equal(siteIconsPerSearch(), Number.MAX_SAFE_INTEGER, 'zero selects all sites');
    assert.equal(stickySettings().escalateMin, 0.25);
    assert.equal(tableLimits().maxRows, 33);
    assert.equal(tableLimits({ AUTOMATION_TABLE_MAX_ROWS: '50' }).maxRows, 50);
    assert.equal(portableAssetBudget(), 256);
    assert.equal(portableAssetBudget({ STUDIO_APP_PORTABLE_ASSET_BYTES: '512' }), 512);
    assert.equal(process.env.WEB_SEARCH_SITE_ICONS_PER_SEARCH, '6');
    await save(1, { WEB_SEARCH_SITE_ICONS: null, WEB_SEARCH_SITE_ICONS_PER_SEARCH: null });
    assert.equal(siteIconsOn(), true);
    assert.equal(siteIconsPerSearch(), 6);
    assert.equal(stickySettings().escalateMin, 0.25);
});

test('a late read or failed write cannot replace a committed snapshot, and restart settings stay fixed', async () => {
    const original = { revision: 5, values: { DIRECT_CHAT_RPM: 55, WEB_SEARCH_SITE_ICONS: 1 } };
    const { store, save } = fixture(original);
    await loadAtBoot(store);
    const limiter = () => spendLimiter({ env: 'DIRECT_CHAT_RPM', fallback: 60, name: 'direct-chat' }).max;
    assert.equal(limiter(), 55);
    await save(5, { DIRECT_CHAT_RPM: 30, WEB_SEARCH_SITE_ICONS: 0 });
    const stale = await readSettings(fixture(original).store);
    assert.equal(stale.revision, 6);
    assert.equal(siteIconsOn(), false);
    assert.equal(limiter(), 55);
    store.mutateConfig = async () => { throw new Error('transaction aborted'); };
    await assert.rejects(save(6, { WEB_SEARCH_SITE_ICONS: 1 }), /transaction aborted/);
    assert.equal(siteIconsOn(), false);
    await loadAtBoot(store);
    assert.equal(limiter(), 30);
    assert.equal((await readSettings(store)).settings.some(s => s.pending), false);
});

test('a change on another replica is picked up on refresh and pending resets survive subsequent edits', async () => {
    const { store } = fixture({ revision: 1, values: { DIRECT_CHAT_RPM: 71, WEB_SEARCH_SITE_ICONS: 1 } });
    await loadAtBoot(store);
    const replica = fixture({ revision: 2, values: { WEB_SEARCH_SITE_ICONS: 0 } });
    await readSettings(replica.store);
    assert.equal(siteIconsOn(), false);
    const next = await replica.save(2, { WEB_SEARCH_SITE_ICONS: 1 });
    assert.equal(next.settings.find(s => s.name === 'DIRECT_CHAT_RPM').pending, true);
    const restored = await replica.save(3, { DIRECT_CHAT_RPM: 71 });
    assert.equal(restored.settings.some(s => s.pending), false);
});

test('closed choices and switches use the existing spelling, defaults and precedence of their consumers', async (t) => {
    const marker = require('node:crypto').randomUUID();
    environment(t, {
        ENABLE_TASKS: 'false', DOCUMENT_PAGE_SIZE: 'a4', PLAYBOOK_COMPOSE_EFFORT: marker,
        BEEFLOW_AI_AUTO_DEFAULT: 'yes', CPU_PIPELINES_PREWARM: 'none',
    });
    const { store, save } = fixture();
    await loadAtBoot(store);
    const before = await readSettings(store);
    const get = name => before.settings.find(s => s.name === name);
    assert.equal(get('ENABLE_TASKS').environment, 0);
    assert.equal(get('DOCUMENT_PAGE_SIZE').environment, 0);
    assert.equal(get('BEEFLOW_AI_AUTO_DEFAULT').environment, 1);
    assert.equal(get('CPU_PIPELINES_PREWARM').environment, 0);
    assert.equal(get('PLAYBOOK_COMPOSE_EFFORT').invalidEnvironment, true);
    assert.ok(!JSON.stringify(before).includes(marker));

    const values = {
        ENABLE_TASKS: 1, DOCUMENT_PAGE_SIZE: 1, PLAYBOOK_COMPOSE_EFFORT: 2,
        BEEFLOW_AI_AUTO_DEFAULT: 0, CPU_PIPELINES_PREWARM: 2,
    };
    await save(0, values);
    assert.equal(settingValue('ENABLE_TASKS'), 'true');
    assert.equal(settingValue('ENABLE_TASKS', { ENABLE_TASKS: 'false' }), 'false');
    assert.equal(documentPageSize().name, 'Letter');
    assert.equal(documentPageSize({ DOCUMENT_PAGE_SIZE: 'A4' }).name, 'A4');
    assert.equal(composeOptions().reasoningEffort, 'medium');
    assert.equal(normalizeOrgPolicy(null).autoAllowed, false);
    assert.equal(normalizeOrgPolicy({ autoAllowed: true }).autoAllowed, true);
    assert.equal(readPrewarmSettings(process.env).mode, 'off');
    await loadAtBoot(store);
    assert.equal(readPrewarmSettings(process.env).mode, 'all');

    await save(1, { ENABLE_TASKS: null, DOCUMENT_PAGE_SIZE: null, BEEFLOW_AI_AUTO_DEFAULT: null });
    assert.equal(settingValue('ENABLE_TASKS'), 'false');
    assert.equal(documentPageSize().name, 'A4');
    assert.equal(normalizeOrgPolicy(null).autoAllowed, true);
});

test('MCP switches retain strict install defaults and support live overrides and reset', async t => {
    environment(t, {
        INTEGRATIONS_MCP_ENABLED: undefined, STUDIO_MCP_ENABLED: '1',
        AUTOMATION_MCP_ENABLED: 'true', CMS_MCP_ENABLED: ' 1',
    });
    const { store, save } = fixture();
    await loadAtBoot(store);
    const initial = [true, true, false, false];
    const rows = (await readSettings(store)).settings.filter(s => s.group === 'mcpAccess');
    const enabled = () => rows.map(s => (settingValue(s.name) || String(s.defaultValue)) === '1');
    assert.deepEqual(rows.map(s => Boolean(s.environment ?? s.defaultValue)), initial);
    assert.deepEqual(enabled(), initial);
    await save(0, Object.fromEntries(rows.map((s, i) => [s.name, Number(!initial[i])])));
    assert.deepEqual(enabled(), [false, false, true, true]);
    await loadAtBoot(store);
    assert.deepEqual(enabled(), [false, false, true, true]);
    await save(1, Object.fromEntries(rows.map(s => [s.name, null])));
    assert.deepEqual(enabled(), initial);
});
