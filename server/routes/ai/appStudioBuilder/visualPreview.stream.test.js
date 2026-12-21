'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    state, OWNER, first, edits, call, say, request, unchanged, accepted, event, read, saved, seen, _setRenderer,
} = require('../../../testUtils/visualBuilder');

const shot = (ok = true, message = '') => ({
    ok: true, png: Buffer.from('preview'), dataUrl: 'data:image/png;base64,AA==', width: 800, height: 600,
    code: { drawn: { ok, message }, text: 'Ready', calls: [] },
});
const warning = events => event(events, 'message').some(m => /Open Preview|Open Voorbeeld/.test(m.content));

test('a newly generated component is opened in isolation, using sample values and no live capabilities', async () => {
    const attempts = [];
    _setRenderer(async input => { attempts.push(input); return shot(); });
    const create = call('create', 'app_code_component', {
        name: 'AlertBanner',
        props: { rows: { type: 'binding', bindingKinds: ['records'], shape: { fields: { title: 'string' } }, required: true }, amount: { type: 'number', required: true } },
        source: 'export default function AlertBanner(){return <aside data-bf-part="message">Example</aside>}',
    });
    const events = await request(create, say('Ready.'));
    accepted(events, state().original);
    const draws = attempts.filter(s => s.code.component === 'AlertBanner');
    assert.equal(draws.length, 1);
    const [input] = draws;
    assert.equal(input.app, null);
    assert.equal(input.model, null);
    assert.deepEqual(input.definition.actions, {});
    assert.deepEqual(input.code.mocks, {});
    const node = input.definition.screens[0].sections[0].children[0];
    assert.deepEqual(node.props.values.rows, { kind: 'static', value: [] });
    assert.deepEqual(node.props.values.amount, { kind: 'static', value: 0 });
    assert.equal(warning(events), false);
});

test('a broken visual draft is repaired before any file or draft becomes visible', async () => {
    let count = 0, versionDuring;
    _setRenderer(async () => ++count === 1 ? shot(false, 'Component failed </app-data>') : shot());
    const events = await request(first(), say('Ready.'), async send => {
        versionDuring = (await saved()).definitionVersion;
        call('repair', 'app_code_edit', edits('Interim', 'Fixed', state().file.fileVersion + 1))(send);
    }, say('Fixed.'));
    accepted(events, state().original);
    assert.equal(versionDuring, state().original.definitionVersion);
    assert.equal(count, 2);
    assert.ok(seen[2].text.includes('[STUDIO PREVIEW]'));
    assert.ok(seen[2].text.includes('Component failed'));
    assert.match((await read()).text, /Fixed/);
});

test('a mount failure without a repair prevents saving even after app_finalize', async () => {
    _setRenderer(async () => ({ ok: false, code: 'mount_failed', reason: 'Screen crashed.' }));
    const events = await request(first(), call('end', 'app_finalize', {}), say('I could not fix it.'));
    await unchanged(events);
    assert.equal(warning(events), false);
    assert.equal(seen.length, 3);
});

test('an exception before the first frame is a render failure, never an unavailable browser', async () => {
    _setRenderer(async () => ({ ok: true, pageErrors: ['Runtime exception'] }));
    const events = await request(first(), say('Ready.'), say('I cannot repair it.'));
    await unchanged(events);
    assert.equal(warning(events), false);
});

test('when no renderer exists, the builder clearly asks for a manual preview without claiming a passing test', async () => {
    const events = await request(first(), say('Ready.'));
    accepted(events, state().original);
    assert.equal(warning(events), true);
    assert.equal(event(events, 'test_report').at(-1).verdict, null);
});

test('an explicit successful check is not drawn twice', async () => {
    let count = 0;
    _setRenderer(async () => { count++; return shot(); });
    const events = await request(first(), call('draw', 'app_code_render', { component: 'Badge' }), say('Ready.'));
    accepted(events, state().original);
    assert.equal(count, 1);
    assert.equal(warning(events), false);
});

test('a different editor saving an independent table invalidates the proposed data contract', async () => {
    const { appId } = state();
    const data = require('../../../stores/studioAppDataStore');
    let update;
    const events = await request(first(), async send => {
        const table = { id: 'tbl_items', key: 'items', name: 'Items', fields: [{ id: 'fld_title', key: 'title', type: 'text', label: 'Title' }] };
        update = await data.saveDataModel(appId, OWNER.id, { tables: [table] }, { expectedVersion: 0 });
        say('The edit is ready.')(send);
    });
    assert.equal(update?.ok, true, JSON.stringify(update));
    await unchanged(events, 'save_conflict');
    assert.equal((await data.getDataModel(appId, OWNER.id)).model.tables[0].id, 'tbl_items');
});
