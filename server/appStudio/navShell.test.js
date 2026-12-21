'use strict';

/**
 * The shell options of definition.nav (navShell.mts): style none, a hidden header, the app's
 * own links, a footer line and the brand. What is stored, the schema version, the validator,
 * the public page and the builder tool app_set_shell.
 *
 * Run: cd server && node --test appStudio/navShell.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { cleanNavUrl, isNavItemId } = require('./navShell.mts');
const { canonicalizeAppDefinition } = require('./canonicalize');
const { validateAppDefinition } = require('./validate');
const { emptyDefinition } = require('./componentSpecs');
const { buildPublicDefinition, resolvePublicSurface } = require('./publicAccess');
const { collectAssetRefs } = require('./appAssets.mts');

function app(nav) {
    return {
        schemaVersion: 2,
        meta: { name: 'Desk' },
        ...(nav ? { nav } : {}),
        screens: [
            { id: 'scr_home', name: 'Home', sections: [{ id: 'sec_a', children: [] }] },
            { id: 'scr_help', name: 'Help', showInNav: false, sections: [{ id: 'sec_b', children: [] }] },
        ],
    };
}

const canon = (def) => canonicalizeAppDefinition(structuredClone(def));
const errorsOf = (def) => validateAppDefinition(def).errors.map((e) => `${e.code} @ ${e.path}`);

test('a link opens an http or https address only', () => {
    assert.equal(cleanNavUrl(' https://example.org/help '), 'https://example.org/help');
    assert.equal(cleanNavUrl('http://intranet.example/x?y=1'), 'http://intranet.example/x?y=1');
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', '//example.org', '/api/users/me', 'https://user:pw@example.org', 'https://exa mple.org', 'ftp://example.org', `https://example.org/${'a'.repeat(600)}`, 7, null]) {
        assert.equal(cleanNavUrl(bad), null, String(bad));
    }
    assert.equal(isNavItemId('nvi_ab12'), true);
    assert.equal(isNavItemId('nvi_AB12'), false);
});

test('a nav without shell keys keeps its bytes and schema version', () => {
    const plain = canon(app({ style: 'sidebar' }));
    assert.deepEqual(plain.def.nav, { style: 'sidebar' });
    assert.equal(plain.def.schemaVersion, 2);
    assert.equal(canon(app({ style: 'tabs' })).def.nav, undefined);
});

test('the shell keys are stored in their own order, need schema 3 and save again unchanged', () => {
    const { def, repairs } = canon(app({
        brand: { showName: false, logo: 'asset:logo01', name: ' Field desk ' },
        footerText: 'Facilities · ext. 4410',
        items: [
            { label: 'Help', screenId: 'scr_help', icon: 'LifeBuoy' },
            { label: 'Handbook', url: 'https://example.org/handbook' },
            { label: 'Evil', url: 'javascript:alert(1)' },
            { label: 'Gone', screenId: 'scr_nope' },
        ],
        header: 'hidden',
        style: 'none',
    }));
    assert.deepEqual(Object.keys(def.nav), ['style', 'header', 'items', 'footerText', 'brand']);
    assert.equal(def.nav.style, 'none');
    assert.deepEqual(def.nav.items.map((i) => [i.label, i.screenId || i.url, i.icon]), [['Help', 'scr_help', 'LifeBuoy'], ['Handbook', 'https://example.org/handbook', null]]);
    assert.ok(def.nav.items.every((i) => isNavItemId(i.id)));
    assert.deepEqual(def.nav.brand, { name: 'Field desk', logo: 'asset:logo01', showName: false });
    assert.equal(def.schemaVersion, 3);
    assert.deepEqual(repairs.filter((r) => r.code.startsWith('nav.')).map((r) => r.code), ['nav.item_target', 'nav.item_screen_unknown']);
    assert.deepEqual(errorsOf(def), []);
    assert.deepEqual(canon(def).def, def);
    assert.deepEqual(collectAssetRefs(def).get('logo01'), ['nav.brand.logo']);
});

test('only nav.style none needs schema 3 among the styles', () => {
    assert.equal(canon(app({ style: 'rail' })).def.schemaVersion, 2);
    assert.equal(canon(app({ style: 'none' })).def.schemaVersion, 3);
    const workspace = canon(app({ style: 'workspace' }));
    assert.equal(workspace.def.schemaVersion, 5);
    assert.equal(workspace.def.nav.style, 'workspace');
});

test('a screen whose id the canonicalizer reassigns keeps its nav item; an item to no screen goes', () => {
    const input = app({ items: [{ label: 'Start', screenId: 'home' }] });
    input.screens[0].id = 'home';
    const { def } = canon(input);
    assert.notEqual(def.screens[0].id, 'home');
    assert.equal(def.nav.items[0].screenId, def.screens[0].id);
    assert.equal(canon(app({ items: [{ label: 'Gone', screenId: 'scr_nope' }] })).def.nav, undefined);
});

test('the validator refuses stored bytes the canonicalizer would have changed', () => {
    const { def } = canon(app({ header: 'hidden', items: [{ label: 'Docs', url: 'https://example.org/' }] }));
    const tampered = structuredClone(def);
    tampered.nav.header = 'floating';
    tampered.nav.items[0].url = 'javascript:alert(1)';
    tampered.nav.footerText = 'x'.repeat(200);
    assert.deepEqual(errorsOf(tampered), ['nav.value_invalid @ nav.header', 'nav.item_invalid @ nav.items[0]', 'nav.value_invalid @ nav.footerText']);
});

test('a public page never receives the nav, its links or its brand', () => {
    const { def } = canon({
        ...app({ items: [{ label: 'Help', screenId: 'scr_help' }], footerText: 'Internal line', brand: { name: 'Desk' } }),
        publicAccess: { enabled: true, entryScreenId: 'scr_home', screenIds: ['scr_home'] },
    });
    const served = buildPublicDefinition(def, resolvePublicSurface(def));
    assert.equal('nav' in served, false);
    assert.equal(JSON.stringify(served).includes('Internal line'), false);
});

test('app_set_shell sets keys, keeps the others, and null removes one', async () => {
    const { applyToolCall, MUTATING_TOOLS } = require('./builderTools');
    assert.ok(MUTATING_TOOLS.has('app_set_shell'));
    const wrap = { def: emptyDefinition('Desk') };
    const set = await applyToolCall('app_set_shell', { header: 'hidden', footerText: 'Desk', items: [{ label: 'Docs', url: 'https://example.org' }, { label: 'Bad', url: 'ftp://x' }] }, wrap);
    assert.equal(set.nav.header, 'hidden');
    assert.equal(set.nav.items.length, 1);
    assert.ok(set._hints.some((h) => h.includes('"Bad"')), JSON.stringify(set._hints));
    const kept = await applyToolCall('app_set_shell', { footerText: null }, wrap);
    assert.deepEqual([kept.nav.header, kept.nav.footerText], ['hidden', undefined]);
    const none = await applyToolCall('app_set_shell', { style: 'none' }, wrap);
    assert.equal(none.nav.style, 'none');
    const back = await applyToolCall('app_set_shell', { style: null, header: null, items: null }, wrap);
    assert.equal(back.nav, null);
    assert.match((await applyToolCall('app_set_shell', {}, wrap)).error, /Pass at least one/);
    assert.match((await applyToolCall('app_set_shell', { style: 'dock' }, wrap)).error, /Unknown style/);
});

test('menu appearance is versioned, sparse and constrained in the definition and at the AI boundary', async () => {
    const { applyToolCall } = require('./builderTools');
    const wrap = { def: canon(app()).def };
    const set = args => applyToolCall('app_set_shell', args, wrap);
    const start = { tone: 'dark', activeBackground: '#008861', showIcons: false, sidebarWidth: 262, radius: 10, mobile: 'bottom' };
    const configured = await set({ style: 'workspace', appearance: start });
    assert.deepEqual(configured.nav.appearance, start);
    assert.deepEqual(errorsOf(wrap.def), []);
    assert.equal(wrap.def.schemaVersion, 9);
    const before = structuredClone(wrap.def);
    for (const bad of [{ fontSize: 10 }, { side: 'above' }, { text: 'var(--app-primary)' }, { radius: 2.5 },
        { constructor: true }, { showIcons: 1 }, ['sidebar'], { css: 'padding: 20px' }]) {
        assert.match((await set({ style: 'rail', appearance: bad })).error, /Invalid menu settings/);
        assert.deepEqual(wrap.def, before);
        const invalid = { ...before, nav: { style: 'tabs', appearance: bad } };
        assert.ok(errorsOf(invalid).includes('nav.appearance_invalid @ nav.appearance'));
        assert.equal(canon(invalid).def.nav, undefined);
    }
    const updated = await set({ appearance: { background: '#203244', radius: null } });
    const { radius: _clear, ...keep } = start;
    assert.deepEqual(updated.nav.appearance, { ...keep, background: '#203244' });
    assert.deepEqual(canon(wrap.def).def, wrap.def);
    assert.deepEqual((await set({ appearance: null })).nav, { style: 'workspace' });
    assert.equal((await set({ style: null })).nav, null);
});

test('the assistant can read, restyle and reorder a menu without renaming screens or copying link targets', async () => {
    const { applyToolCall } = require('./builderTools');
    const { renderDraftState } = require('./builderPrompt');
    const wrap = { def: canon(app()).def };
    const run = (tool, args) => applyToolCall('app_' + tool, args, wrap);
    const screenId = wrap.def.screens[0].id;
    const url = 'https://example.org/help';
    const logo = 'https://example.org/branding.png';
    await run('set_shell', { items: [{ label: 'Docs', url, icon: 'Book' }, { label: 'Start', screenId }], brand: { logo } });
    const [docs, home] = wrap.def.nav.items;
    await run('set_nav_groups', { groups: [{ label: 'Work', screens: [screenId] }] });
    const update = await run('update_screen', { screenId, menuLabel: '  My work  ', icon: 'Inbox', description: 'Open your work' });
    assert.equal(update.screen.description, 'Open your work');
    const reply = await run('set_shell', { brand: { name: 'Team' }, appearance: { side: 'right', density: 'compact' }, items: [
        { id: home.id, label: 'Start' }, { id: docs.id, label: 'Handbook' },
    ] });
    assert.deepEqual(wrap.def.nav.items, [home, { ...docs, label: 'Handbook' }]);
    assert.deepEqual(wrap.def.nav.brand, { name: 'Team', logo });
    assert.equal(reply.nav.brand.hasLogo, true);
    assert.ok(!JSON.stringify(reply).includes('example.org'));
    assert.deepEqual(wrap.def.nav.groups[0].screens, [screenId]);
    assert.equal(wrap.def.screens[0].name, 'Home');
    assert.equal(wrap.def.screens[0].menuLabel, 'My work');
    const state = renderDraftState(wrap.def);
    assert.ok(state.includes('menuLabel="My work"') && state.includes('Handbook') && state.includes('compact'));
    assert.ok(!state.includes(url));
    for (const [tool, args] of [
        ['set_theme', { radius: 'sm' }], ['set_nav_groups', { groups: [{ label: 'Work', screens: [screenId] }] }],
        ['set_nav_groups', { groups: null }],
    ]) {
        const response = await run(tool, args);
        assert.equal(response.error, undefined);
        assert.ok(!JSON.stringify(response).includes('example.org'));
        assert.equal(wrap.def.nav.items[1].url, url);
        assert.equal(wrap.def.nav.brand.logo, logo);
    }
    await run('update_screen', { screenId, menuLabel: '', description: '' });
    assert.ok(!('description' in wrap.def.screens[0]));
    assert.ok(!('menuLabel' in wrap.def.screens[0]));
    assert.equal(wrap.def.nav.appearance.side, 'right');
    assert.deepEqual(errorsOf(wrap.def), []);
});

test('a menu link has a single destination and a logo uses an approved image source', () => {
    const { def } = canon(app({ items: [{ label: 'Home', screenId: 'scr_home' }], brand: { logo: 'https://example.org/logo.png' } }));
    assert.deepEqual(errorsOf(def), []);
    for (const url of [null, 'https://example.org']) {
        const changed = structuredClone(def);
        changed.nav.items[0].url = url;
        assert.ok(errorsOf(changed).includes('nav.item_invalid @ nav.items[0]'));
    }
    for (const logo of ['http://example.org/image', 'https://name@example.org/logo.png', 'https://', 'https://example.org/not a path']) {
        const changed = structuredClone(def);
        changed.nav.brand.logo = logo;
        assert.ok(errorsOf(changed).includes('nav.brand_invalid @ nav.brand'));
        assert.equal(canon(changed).def.nav.brand, undefined);
    }
});

test('editing menu presentation keeps a restricted screen private and wider access still requires its owner', async () => {
    const { applyToolCall } = require('./builderTools');
    const { definitionPartReasons } = require('./ownerOnlyChanges.mts');
    const def = app();
    def.roles = [{ id: 'manager', name: 'Manager' }];
    def.screens[1].visibleToRoles = ['manager'];
    const wrap = { def: canon(def).def };
    const screen = () => wrap.def.screens[1];
    const before = structuredClone(screen());
    const screenId = before.id;
    const part = 'screen:' + screenId;
    assert.deepEqual(before.visibleToRoles, ['manager']);
    const label = await applyToolCall('app_update_screen', { screenId, menuLabel: 'Overview', showInNav: true, description: 'Reports' }, wrap);
    assert.ok(!label.error, label.error);
    assert.equal(screen().menuLabel, 'Overview');
    assert.deepEqual(screen().visibleToRoles, ['manager']);
    assert.deepEqual(definitionPartReasons(part, before, screen()), []);
    const wider = await applyToolCall('app_update_screen', { screenId, visibleToRoles: [] }, wrap);
    assert.ok(!wider.error, wider.error);
    assert.match(definitionPartReasons(part, before, screen())[0], /roles that did not see it/);
});
