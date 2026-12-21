'use strict';

/** A real Studio component in local Chromium. Only the model is scripted.
 * Build agent-hub's runtime and stage it in server/vendor/app-runtime first.
 * No shared browser service or external account is used. */
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const ready = existsSync(resolve(__dirname, '../../../vendor/app-runtime/app-runtime.mjs'))
    && existsSync(require('playwright').chromium.executablePath());

if (!ready) {
    test('real component preview', { skip: 'requires the Studio runtime bundle and local Chromium' }, () => {});
} else {
    const {
        state, first, edits, call, say, request, unchanged, accepted, read, saved, seen, _setRenderer,
    } = require('../../../testUtils/visualBuilder');
    const provider = require('../../../services/browserProvider');
    const { renderAppScreenshot } = require('../../../services/appStudioRender');
    const captures = [];
    before(() => provider.__setDepsForTests({ pwtRunner: { getBrowserEndpoint: async () => null } }));
    beforeEach(() => {
        captures.length = 0;
        _setRenderer(async input => {
            const result = await renderAppScreenshot(input);
            captures.push({ ok: result.ok, reason: result.reason, code: result.code, bytes: result.png?.length });
            return result;
        });
    });
    after(async () => {
        await provider.close();
        provider.__setDepsForTests();
    });

    test('a generated edit opens inside the actual Studio runtime before it lands', { timeout: 90_000 }, async () => {
        const events = await request(first(), say('Ready.'));
        accepted(events, state().original);
        assert.equal(captures.length, 1);
        assert.ok(captures[0].bytes > 0, JSON.stringify(captures));
        assert.ok(captures[0].code.drawn.ok);
        assert.match(captures[0].code.text, /Interim/);
    });

    test('a real runtime exception triggers a repair on the private source before the one save', { timeout: 90_000 }, async () => {
        const crash = 'JSON.parse("invalid");return <button';
        const change = call('break', 'app_code_edit', edits('return <button', crash));
        let during;
        const events = await request(change, say('Ready.'), async send => {
            during = await saved();
            call('repair', 'app_code_edit', edits(crash + ' data-bf-part="button">Initial',
                'return <button data-bf-part="button">Fixed', state().file.fileVersion + 1))(send);
        }, say('Fixed.'));
        assert.equal(captures.length, 2, JSON.stringify(captures));
        assert.ok(seen[2].text.includes('[STUDIO PREVIEW]'));
        assert.equal(during.definitionVersion, state().original.definitionVersion);
        assert.ok(captures[1].code.drawn.ok);
        assert.match(captures[1].code.text, /Fixed/);
        accepted(events, state().original);
        assert.match((await read()).text, /Fixed/);
    });

    test('a failed interaction reports the exact accessible name to the assistant without input values or hidden controls', { timeout: 90_000 }, async () => {
        const sample = '<div><input placeholder="Filter" defaultValue="Hidden sample" /><button aria-label="Select corner" data-bf-part="button">+</button><button hidden>Not available</button></div>';
        const edit = call('change', 'app_code_edit', edits('<button data-bf-part="button">Initial</button>', sample));
        const check = click => call('draw-' + click.length, 'app_code_render', { component: 'Badge', journey: [{ click }] });
        const events = await request(edit, check('Unresolved'), check('Select corner'), say('Verified.'));
        assert.deepEqual(captures[0].code.controls, ['Filter', 'Select corner']);
        assert.ok(seen[2].text.includes('Control labels in this state'));
        assert.equal(captures[1].code.interaction ?? null, null);
        accepted(events, state().original);
    });

    test('a requested interaction with a missing control refuses the changed design', { timeout: 90_000 }, async () => {
        const draw = call('draw', 'app_code_render', { component: 'Badge', journey: [{ click: 'Missing control' }] });
        const events = await request(first(), draw, say('Stopped.'));
        await unchanged(events);
        assert.equal(captures.length, 1);
        assert.equal(captures[0].code.interaction.target, 'Missing control');
    });
}
