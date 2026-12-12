'use strict';
/**
 * Saving an app part by part (routes/studioApps/draftParts.mts, usecases/studioApps/saveParts.mts):
 * a second builder saves; two builders on two screens both save, two on one screen get a 409; an
 * app with 300 screens saves one screen; a builder's link to an automation or wider access waits
 * for the owner, and only the owner confirms it; a screen above the node budget is refused with a
 * sentence that names the setting. Real routers behind their real gates over PGlite.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/draftParts.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useBuilderOrg, OWNER, BUILDER, BUILDER_TWO } = require('../../testUtils/studioAppBuilders');

const org = useBuilderOrg();
const { emptyDefinition, newId } = require('../../appStudio/componentSpecs');
const { canonicalizeAppDefinition } = require('../../appStudio/canonicalize');

let appId = '';
let bigAppId = '';
/** @type {ReturnType<typeof org.serve>} */
let api;

const screen = (id, name, children = []) => ({ id, name, icon: 'Home', showInNav: true, maxWidth: 'medium', sections: [{ id: `sec_${id.slice(4)}`, style: {}, children }] });
const text = (id, value) => ({ id, type: 'text', props: { text: value } });

/** A definition with `count` screens scr_s00000 …, as a save stores it (canonical). */
function definitionWith(count) {
    const def = emptyDefinition('Many screens');
    def.screens = Array.from({ length: count }, (_x, i) => screen(`scr_s${String(i).padStart(5, '0')}`, `Screen ${i}`));
    def.homeScreenId = def.screens[0].id;
    return canonicalizeAppDefinition(def).def;
}

const draft = (user, id = appId) => api.call('GET', `/api/studio-apps/${id}/draft`, { user });
const save = (user, saves, id = appId) => api.call('PUT', `/api/studio-apps/${id}/draft`, { user, body: { saves } });

before(async () => {
    appId = await org.setup({ definition: definitionWith(3) });
    const studioAppStore = require('../../stores/studioAppStore');
    bigAppId = (await studioAppStore.createStudioApp({ userId: OWNER.id, organizationId: 'org-builders', name: 'Three hundred screens', definition: definitionWith(300) })).id;
    api = org.serve(require('../studioApps'));
    for (const id of [appId, bigAppId]) {
        for (const who of [BUILDER, BUILDER_TWO]) {
            const added = await api.call('POST', `/api/studio-apps/${id}/builders`, { user: OWNER, body: { userId: who.id } });
            assert.equal(added.status, 201, added.text);
        }
    }
}, { timeout: 120_000 });
after(() => org.close());

test('a second builder can save, and the owner sees the change with who made it', async () => {
    const start = await draft(BUILDER);
    assert.equal(start.status, 200, start.text);
    assert.equal(start.body.role, 'builder');
    // The app is not published: GET /:id still answers its builder the whole row, with the role and what it may do.
    const row = await api.call('GET', `/api/studio-apps/${appId}`, { user: BUILDER });
    assert.equal(row.status, 200, row.text);
    assert.deepEqual([row.body.buildRole, row.body.app.rights.screens, row.body.app.rights.publish], ['builder', true, false]);
    assert.equal(start.body.rights.roles, false, 'the draft answers the same rights');
    assert.equal(start.body.meta.id, appId);
    assert.equal(typeof start.body.meta.name, 'string');
    assert.equal(start.body.meta.definition, undefined, 'the meta holds no second copy of the draft');
    const part = 'screen:scr_s00000';
    const out = await save(BUILDER, [{ part, baseRevision: start.body.parts[part].revision, content: screen('scr_s00000', 'Welcome', [text('txt_hello1', 'Hello')]) }]);
    assert.equal(out.status, 200, out.text);
    assert.equal(out.body.saved[0].revision, start.body.parts[part].revision + 1);
    const seen = await draft(OWNER);
    assert.equal(seen.body.role, 'owner');
    assert.equal(seen.body.definition.screens[0].name, 'Welcome');
    assert.equal(seen.body.parts[part].by, BUILDER.id);
});

test('two builders change two screens at the same time and neither loses work; one screen twice is a 409', async () => {
    const start = await draft(BUILDER);
    const [a, b] = ['screen:scr_s00001', 'screen:scr_s00002'];
    const [one, two] = await Promise.all([
        save(BUILDER, [{ part: a, baseRevision: start.body.parts[a].revision, content: screen('scr_s00001', 'Orders') }]),
        save(BUILDER_TWO, [{ part: b, baseRevision: start.body.parts[b].revision, content: screen('scr_s00002', 'Customers') }]),
    ]);
    assert.equal(one.status, 200, one.text);
    assert.equal(two.status, 200, two.text);
    const names = (await draft(OWNER)).body.definition.screens.map((s) => s.name);
    assert.deepEqual(names.slice(1), ['Orders', 'Customers']);

    const late = await save(BUILDER_TWO, [{ part: a, baseRevision: start.body.parts[a].revision, content: screen('scr_s00001', 'Late') }]);
    assert.equal(late.status, 409);
    assert.equal(late.body.code, 'part_conflict');
    assert.equal(late.body.conflicts[0].content.name, 'Orders');
    assert.equal(late.body.conflicts[0].by, BUILDER.id);
});

test('a save answers the parts the server rewrote with it, so the editor starts its next save from what is stored', async () => {
    const start = await draft(OWNER);
    const action = { kind: 'sequence', steps: [{ kind: 'toast', message: 'one' }, { kind: 'toast', message: 'two' }] };
    const out = await save(OWNER, [{ part: 'action:act_steps1', baseRevision: 0, content: action }]);
    assert.equal(out.status, 200, out.text);
    assert.ok(out.body.saved[0].content.steps.every((s) => typeof s.sid === 'string'), 'the saved action has its stable step ids');
    const app = out.body.also.find((p) => p.part === 'app');
    assert.ok(app, JSON.stringify(out.body.also));
    assert.equal(app.content.schemaVersion, 4, 'the schema version a step id needs');
    assert.equal(app.revision, start.body.parts.app.revision + 1);
    assert.equal(out.body.version, start.body.version + 1);
});

test('an app with 300 screens saves one screen; the other 299 keep their revision', async () => {
    const start = await draft(BUILDER, bigAppId);
    assert.equal(start.status, 200, start.text);
    assert.equal(start.body.definition.screens.length, 300);
    const part = 'screen:scr_s00150';
    const out = await save(BUILDER, [{ part, baseRevision: start.body.parts[part].revision, content: screen('scr_s00150', 'Screen one fifty, renamed') }], bigAppId);
    assert.equal(out.status, 200, out.text);
    const now = (await draft(OWNER, bigAppId)).body.parts;
    const moved = Object.keys(now).filter((p) => p.startsWith('screen:') && now[p].revision !== start.body.parts[p].revision);
    assert.deepEqual(moved, [part]);
});

test('a builder who links an action to an automation or widens access gets a pending change only the owner confirms', async () => {
    const start = await draft(BUILDER);
    const action = { kind: 'run_automation', automationId: 'auto_matrix1', name: 'Send order' };
    const app = { ...start.body.definition };
    delete app.screens;
    delete app.actions;
    const out = await save(BUILDER, [
        { part: 'action:act_send01', baseRevision: 0, content: action },
        { part: 'app', baseRevision: start.body.parts.app.revision, content: { ...app, roles: [{ id: 'manager', name: 'Manager' }] } },
        { part: 'screen:scr_s00002', baseRevision: start.body.parts['screen:scr_s00002'].revision, content: screen('scr_s00002', 'Customers and more') },
    ]);
    assert.equal(out.status, 200, out.text);
    assert.deepEqual(out.body.saved.map((s) => s.part), ['screen:scr_s00002']);
    assert.deepEqual(out.body.held.map((h) => h.part).sort(), ['action:act_send01', 'app']);
    assert.match(out.body.held.find((h) => h.part === 'action:act_send01').reasons[0], /automation/);
    const stored = (await draft(OWNER)).body.definition;
    assert.equal(stored.actions.act_send01, undefined, 'the held action is not in the app');
    assert.deepEqual(stored.roles, []);

    const pending = await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: BUILDER });
    assert.equal(pending.body.changes.length, 2);
    const roles = pending.body.changes.find((c) => c.part === 'app');
    const byBuilder = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${roles.id}/confirm`, { user: BUILDER, body: { seen: roles.updatedAt } });
    assert.equal(byBuilder.status, 403);
    // The owner's list shows each change against the part as it is stored now.
    const shownToOwner = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.find((c) => c.id === roles.id);
    assert.deepEqual(shownToOwner.current.roles ?? [], [], 'the stored part, before the change');
    assert.deepEqual(shownToOwner.content.roles, [{ id: 'manager', name: 'Manager' }], 'and what the change makes of it');
    const unseen = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${roles.id}/confirm`, { user: OWNER });
    assert.equal(unseen.status, 400, 'a decision names the change as it was shown');
    const confirmed = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${roles.id}/confirm`, { user: OWNER, body: { seen: roles.updatedAt } });
    assert.equal(confirmed.status, 200, confirmed.text);
    assert.deepEqual((await draft(OWNER)).body.definition.roles, [{ id: 'manager', name: 'Manager' }]);
    const link = pending.body.changes.find((c) => c.part === 'action:act_send01');
    const rejected = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${link.id}/reject`, { user: OWNER, body: { seen: link.updatedAt } });
    assert.equal(rejected.status, 200, rejected.text);
    assert.equal((await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.length, 0);
    // Nothing waits any more: the owner's notices that said a change waits are gone from their list.
    const notices = await require('../../stores/notificationStore').getNotifications(OWNER.id);
    assert.deepEqual(notices.filter((n) => String(n.link || '').endsWith(`${appId}/builders`)).map((n) => n.title), []);

    const { run } = require('../../db');
    const { rows } = await run(`SELECT action FROM access_audit_log WHERE target_id = $1`, [appId]);
    for (const action of ['studio_app_change_held', 'studio_app_change_confirmed', 'studio_app_change_rejected']) {
        assert.ok(rows.some((r) => r.action === action), action);
    }
});

test('a builder who changes a waiting action again adds to the change that waits: one change with both edits', async () => {
    const part = 'action:act_fold01';
    const first = await save(BUILDER, [{ part, baseRevision: 0, content: { kind: 'run_automation', automationId: 'auto_fold1', name: 'Send order' } }]);
    assert.equal(first.status, 200, first.text);
    assert.equal(first.body.held.length, 1, first.text);
    // The editor still has no such action stored, so the next save starts from nothing again.
    const again = await save(BUILDER, [{ part, baseRevision: 0, content: { kind: 'run_automation', name: 'Send the order now' } }]);
    assert.equal(again.status, 200, again.text);
    assert.equal(again.body.held[0].joined, true, again.text);
    const waiting = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.filter((c) => c.part === part);
    assert.equal(waiting.length, 1);
    assert.deepEqual([waiting[0].content.automationId, waiting[0].content.name], ['auto_fold1', 'Send the order now']);
    assert.match(waiting[0].reasons[0], /automation/);

    // The owner saves the action meanwhile; the builder's next change starts from that save. The
    // change made on the older version is not overwritten: the owner sees both.
    assert.equal((await save(OWNER, [{ part, baseRevision: 0, content: { kind: 'sequence', name: 'Owner made', steps: [] } }])).status, 200);
    const rev = (await draft(BUILDER)).body.parts[part].revision;
    const later = await save(BUILDER, [{ part, baseRevision: rev, content: { kind: 'run_automation', automationId: 'auto_fold2', name: 'Later' } }]);
    assert.equal(later.status, 200, later.text);
    assert.equal(later.body.held.length, 1, later.text);
    const both = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.filter((c) => c.part === part);
    assert.deepEqual(both.map((c) => c.content.automationId).sort(), ['auto_fold1', 'auto_fold2']);
});

test('the owner decides the change they were shown: one the builder added to since is shown again first', async () => {
    const part = 'action:act_seen01';
    const first = await save(BUILDER, [{ part, baseRevision: 0, content: { kind: 'run_automation', automationId: 'auto_seen1', name: 'Send' } }]);
    assert.equal(first.body.held.length, 1, first.text);
    const shown = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.find((c) => c.part === part);
    await new Promise((r) => { setTimeout(r, 5); });
    // The builder adds to it while the owner has the card open.
    assert.equal((await save(BUILDER, [{ part, baseRevision: 0, content: { kind: 'run_automation', name: 'Send it all' } }])).body.held[0].joined, true);
    for (const verdict of ['confirm', 'reject']) {
        const late = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${shown.id}/${verdict}`, { user: OWNER, body: { seen: shown.updatedAt, reason: verdict === 'reject' ? 'No' : undefined } });
        assert.equal(late.status, 409, late.text);
        assert.equal(late.body.code, 'change_moved');
    }
    const now = (await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER })).body.changes.find((c) => c.id === shown.id);
    assert.equal(now.status, 'pending', 'nothing was decided unseen');
    const decided = await api.call('POST', `/api/studio-apps/${appId}/pending-changes/${shown.id}/confirm`, { user: OWNER, body: { seen: now.updatedAt } });
    assert.equal(decided.status, 200, decided.text);
});

test('a change the builder adds to between the read and the decision is not decided', async () => {
    const pending = require('../../stores/studioApp/platformStores.mts').pendingChangeStore();
    const base = { appId, target: 'definition', part: 'action:act_race01', baseRevision: 0, reasons: [], createdBy: BUILDER.id };
    const held = await pending.holdChange({ ...base, content: { name: 'One' } });
    await new Promise((r) => { setTimeout(r, 5); });
    const renewed = await pending.holdChange({ ...base, content: { name: 'One and two' }, into: held.id });
    assert.equal(renewed.renewed, true);
    assert.equal(await pending.decideChange(appId, held.id, 'confirmed', OWNER.id, held.updatedAt), false, 'the read was of the older change');
    assert.equal(await pending.decideChange(appId, held.id, 'rejected', OWNER.id, renewed.updatedAt), true);
});

test('a builder\'s change of a step that uses the owner\'s connection waits, and the draft keeps the step as it was', async () => {
    const part = 'action:act_req01';
    const step = (over = {}) => ({ id: 's1', kind: 'http_request', connectorId: 'con_1', method: 'GET', path: '/orders', ...over });
    assert.equal((await save(OWNER, [{ part, baseRevision: 0, content: { kind: 'sequence', name: 'Fetch', steps: [step()] } }])).status, 200);
    const rev = (await draft(BUILDER)).body.parts[part].revision;
    const changed = await save(BUILDER, [{ part, baseRevision: rev, content: { kind: 'sequence', name: 'Fetch', steps: [step({ method: 'DELETE', path: '/orders/all' })] } }]);
    assert.equal(changed.status, 200, changed.text);
    assert.equal(changed.body.held.length, 1, changed.text);
    assert.match(changed.body.held[0].reasons[0], /changes a step that uses a connection/);
    // A draft run reads the stored draft: it still runs the step as the owner left it.
    const stored = (await draft(BUILDER)).body.definition.actions.act_req01;
    assert.deepEqual([stored.steps[0].method, stored.steps[0].path], ['GET', '/orders']);
});

test('a builder\'s new button for an action that uses the owner\'s connection waits, wired as the app wires it', async () => {
    const part = 'action:act_owner01';
    const owned = { kind: 'sequence', name: 'Refund', steps: [{ id: 's1', kind: 'http_request', connectorId: 'con_1', method: 'POST', path: '/refunds' }] };
    assert.equal((await save(OWNER, [{ part, baseRevision: 0, content: owned }])).status, 200);
    const now = (await draft(BUILDER)).body;
    const target = now.definition.screens[1];
    const wired = { ...target, sections: [{ ...target.sections[0], children: [...target.sections[0].children, { id: 'cmp_refund', type: 'button', props: { label: 'Refund' }, onClick: 'act_owner01' }] }] };
    const out = await save(BUILDER, [{ part: `screen:${target.id}`, baseRevision: now.parts[`screen:${target.id}`].revision, content: wired }]);
    assert.equal(out.status, 200, out.text);
    assert.equal(out.body.held.length, 1, out.text);
    assert.match(out.body.held[0].reasons.join(' '), /lets more people run the action of “Refund”/);
    assert.ok(!JSON.stringify((await draft(BUILDER)).body.definition.screens[1]).includes('cmp_refund'), 'the stored draft has no such button');
});

test('a screen above STUDIO_APP_SCREEN_MAX_NODES is refused with a sentence that names the setting', async (t) => {
    process.env.STUDIO_APP_SCREEN_MAX_NODES = '3';
    t.after(() => { delete process.env.STUDIO_APP_SCREEN_MAX_NODES; });
    const start = await draft(BUILDER);
    const part = 'screen:scr_s00001';
    const many = Array.from({ length: 5 }, (_x, i) => text(newId('text'), `Line ${i}`));
    const out = await save(BUILDER, [{ part, baseRevision: start.body.parts[part].revision, content: screen('scr_s00001', 'Too full', many) }]);
    assert.equal(out.status, 422, out.text);
    assert.ok(out.body.errors.some((e) => /STUDIO_APP_SCREEN_MAX_NODES/.test(e.message)), JSON.stringify(out.body.errors));
});
