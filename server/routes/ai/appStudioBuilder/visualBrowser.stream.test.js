'use strict';

/** A real Studio component in local Chromium. Only the model is scripted.
 * Build agent-hub's runtime and stage it in server/vendor/app-runtime first.
 * No shared browser service or external account is used. */
// These isolated fixtures do not use a shared Redis subscriber.
delete process.env.REDIS_URL;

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
        apps, OWNER, script, toolResult, event,
    } = require('../../../testUtils/visualBuilder');
    const { eventsOf } = require('../../../testUtils/builderStreamModel');
    const { appSource } = require('../../../appStudio/code/code.testkit.mts');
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

    test('a custom React menu switches views on mobile and replaces the default sidebar', { timeout: 90_000 }, async () => {
        const source = appSource({ '{ useState }': 'react' }, `export default function CustomerDesk() {
    const [customers, showCustomers] = useState(false);
    return <main><nav aria-label="Main">
        <button type="button" onClick={() => showCustomers(false)}>Overview</button>
        <button type="button" onClick={() => showCustomers(true)}>Customers</button>
    </nav><h1>{customers ? "Customer list" : "Sales overview"}</h1></main>;
}`);
        const definition = require('../../../appStudio/componentSpecs').emptyDefinition('Customers');
        const created = await apps.createStudioApp({ userId: OWNER.id, organizationId: OWNER.organizationId, name: 'Customers', definition });
        const initial = await apps.getStudioApp(created.id);
        script.push(call('menu', 'app_code_component', { name: 'CustomerDesk', source }),
            call('place', 'app_code_screen', { screenId: definition.homeScreenId, name: 'Customers', component: 'CustomerDesk' }),
            call('check', 'app_code_render', { component: 'CustomerDesk', viewport: 'mobile', journey: [
                { click: 'Customers' }, { waitFor: { text: 'Customer list' } },
                { click: 'Overview' }, { waitFor: { text: 'Sales overview' } },
            ] }),
            call('shell', 'app_set_shell', { style: 'none' }), say('Ready.'));
        const result = await state().api.call('POST', '/api/studio-apps/builder/stream', {
            user: OWNER, body: { appId: created.id, message: 'Build a custom React menu for Overview and Customers.' },
        });
        const draft = accepted(eventsOf(result.text), initial);
        assert.equal(draft.nav.style, 'none');
        assert.equal(draft.screens.length, 1);
        assert.ok(captures.some(c => c.code?.text?.includes('Sales overview')));
    });

    test('a phone menu is repaired on the same third step and saved once, even after redundant preview requests', { timeout: 90_000 }, async () => {
        const source = appSource({ '{ useState }': 'react' }, `export default function CrmDesk() {
    const [page, setPage] = useState("Sales overview");
    const [open, toggle] = useState(false);
    return <main>
        <button type="button" aria-expanded={open} onClick={() => toggle(!open)}>Menu</button>
        {open && <nav aria-label="Main">
            <button type="button" onClick={() => setPage("Sales overview")}>Dashboard</button>
            <button type="button" onClick={() => setPage("Wrong page")}>Customers</button>
            <button type="button" onClick={() => setPage("Sales report")}>Reports</button>
        </nav>}
        <h1 style={{ color: "#0f765a" }}>{page}</h1>
    </main>;
}`);
        const definition = require('../../../appStudio/componentSpecs').emptyDefinition('Customer desk');
        const created = await apps.createStudioApp({ userId: OWNER.id, organizationId: OWNER.organizationId, name: 'Customer desk', definition });
        const initial = await apps.getStudioApp(created.id);
        const path = 'components/CrmDesk/index.tsx';
        const journey = [{ click: 'Menu' }, { click: 'Customers' }, { waitFor: { text: 'Customer list' } },
            { click: 'Reports' }, { waitFor: { text: 'Sales report' } }, { click: 'Dashboard' }, { waitFor: { text: 'Sales overview' } }];
        const draw = id => call(id, 'app_code_render', { component: 'CrmDesk', viewport: 'mobile', journey });
        const image = id => call(id, 'app_screenshot', { viewport: 'mobile', chrome: true });
        let atFailure, during;
        script.push(call('menu', 'app_code_component', { name: 'CrmDesk', source }),
            image('before-placement'),
            call('place', 'app_code_screen', { name: 'CRM', component: 'CrmDesk' }),
            send => { for (let n = 0; n < 9; n++) image('photo-' + n)(send); },
            draw('failed'), async send => {
                atFailure = seen.at(-1).text;
                during = await apps.getStudioApp(created.id);
                call('read-menu', 'app_code_read', { path })(send);
            }, send => {
                call('fix-menu', 'app_code_edit', { path, version: toolResult('read-menu').version,
                    edits: [{ find: '"Wrong page"', replace: '"Customer list"' }] })(send);
            }, draw('recheck'), call('shell', 'app_set_shell', { style: 'none' }), image('after'), say('Verified.'));
        const message = 'Maak een eigen React-menu voor mijn CRM met Dashboard, Klanten en Rapportages. Vervang het standaardmenu en zorg dat het ook op mobiel werkt.';
        const result = await state().api.call('POST', '/api/studio-apps/builder/stream', {
            user: OWNER, body: { appId: created.id, message, workMode: 'build' },
        });
        assert.equal(result.status, 200);
        const events = eventsOf(result.text);
        const draft = accepted(events, initial);
        assert.equal(draft.nav.style, 'none');
        assert.equal(draft.screens.length, 1);
        assert.equal(draft.homeScreenId, draft.screens[0].id);
        assert.equal(during.definitionVersion, initial.definitionVersion);
        assert.match(atFailure, /Saving is blocked/);
        assert.match(atFailure, /Step 3 did not see/);
        assert.match(atFailure, /6 of 8/);
        assert.deepEqual(captures.map(c => c.code?.interaction?.index ?? null).slice(0, 2), [2, null]);
        assert.match(captures[1].code.text, /Sales overview/);
        const shots = event(events, 'image');
        assert.equal(shots.length, 2, 'empty starter and duplicates never flood chat');
        for (const shot of shots) {
            assert.match(shot.caption, /CRM.*mobile/);
            const { channels } = await require('sharp')(Buffer.from(shot.data, 'base64')).stats();
            assert.ok(channels.some(c => c.stdev > 5), 'rendered content is visible');
        }
        assert.doesNotMatch(JSON.stringify(event(events, 'message')), /preview limit|maximumaantal voorbeelden|open this preview|voorbeeld niet openen/i);
    });

    test('a blank app can recover its first multi-file TS build and run the repaired interaction', { timeout: 90_000 }, async () => {
        const definition = require('../../../appStudio/componentSpecs').emptyDefinition('Counter');
        const created = await apps.createStudioApp({ userId: OWNER.id, organizationId: OWNER.organizationId, name: 'Counter', definition });
        const initial = await apps.getStudioApp(created.id);
        const path = 'components/Counter/start.ts';
        const source = appSource({ '{ useState }': 'react', '{ start }': './start' }, `export default function Counter() {
    const [count, setCount] = useState(start);
    return <button style={{ background: "#fb0281", width: 140, height: 48 }} type="button" onClick={() => setCount(n => n + 1)}>Count {count}</button>;
}`);
        let during, failed;
        script.push(call('create', 'app_code_component', { name: 'Counter', source, files: [{ path: './start.ts', text: 'export const start: number = "1";' }] }),
            say('Done.'), async send => {
                during = await apps.getStudioApp(created.id);
                failed = toolResult('create');
                call('read', 'app_code_read', { path, repairId: failed.repairId })(send);
            }, send => {
                call('fix', 'app_code_edit', { path, repairId: failed.repairId, version: toolResult('read').version, edits: [{ find: '"1"', replace: '1' }] })(send);
            }, call('place', 'app_code_screen', { screenId: definition.homeScreenId, name: 'Counter', component: 'Counter' }),
            call('desktop', 'app_screenshot', { screenId: definition.homeScreenId, chrome: true }),
            call('phone', 'app_screenshot', { viewport: 'mobile' }),
            call('click', 'app_code_render', { component: 'Counter', journey: [{ click: 'Count 1' }, { waitFor: { text: 'Count 2' } }] }),
            say('Ready.'));
        const result = await state().api.call('POST', '/api/studio-apps/builder/stream', {
            user: OWNER, body: { appId: created.id, message: 'Create a React counter starting at one. Click the button to verify it.' },
        });
        assert.equal(result.status, 200);
        assert.equal(during.definitionVersion, initial.definitionVersion);
        assert.deepEqual(during.definition, initial.definition);
        assert.ok(failed.build.diagnostics.some(d => d.code === 'TS2322' && d.file === path));
        assert.ok(seen[2].text.includes('[STUDIO BUILD]'));
        const saved = accepted(eventsOf(result.text), initial);
        assert.equal(saved.codeComponents.Counter.entry, 'components/Counter/index.tsx');
        const shots = eventsOf(result.text).filter(e => e.event === 'image' && e.data.caption.startsWith('Screenshot ·'));
        assert.deepEqual(shots.map(e => e.data.viewport), ['desktop', 'mobile']);
        for (const { data } of shots) {
            // The button belongs to the actual draft, not to the surrounding app shell.
            const pixels = await require('sharp')(Buffer.from(data.data, 'base64')).removeAlpha().raw().toBuffer();
            let button = 0;
            for (let i = 0; i < pixels.length; i += 3) {
                if (pixels[i] > 240 && pixels[i + 1] < 15 && Math.abs(pixels[i + 2] - 129) < 10) button++;
            }
            assert.ok(button > 1000, data.caption + ' is missing the counter');
        }
        assert.ok(captures.some(c => c.code?.drawn.ok && !c.code.interaction && c.code.text.includes('Count 2')), JSON.stringify(captures));
    });

    test('a rejected TSX patch is repaired before Chromium sees the change or the editor saves it', { timeout: 90_000 }, async () => {
        const { path, file, original } = state();
        let during, previous, note;
        const events = await request(call('broken', 'app_code_edit', edits('Initial', '{missingLabel}')), say('Ready.'), async send => {
            during = await saved();
            previous = await read();
            note = JSON.parse(seen.at(-1).text).at(-1).content;
            const repairId = JSON.parse(note.split('<app-data source="app_code_build">\n')[1].split('\n</app-data>')[0]).repairId;
            call('read', 'app_code_read', { path, repairId })(send);
        }, send => {
            const { version, repairId } = toolResult('read');
            call('repair', 'app_code_edit', { ...edits('{missingLabel}', 'Repaired', version), repairId })(send);
        }, say('Fixed.'));
        assert.match(note, /TS2304/);
        assert.equal(during.definitionVersion, original.definitionVersion);
        assert.deepEqual(previous, file);
        assert.equal(captures.length, 1, JSON.stringify(captures));
        assert.ok(captures[0].code.drawn.ok && captures[0].bytes > 0);
        assert.match(captures[0].code.text, /Repaired/);
        accepted(events, original);
        assert.match((await read()).text, /Repaired/);
        assert.ok(note.includes(path));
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
        const reason = event(events, 'proposal_status')[0].reason;
        assert.match(reason, /(?:Step|Stap) 1/i);
        assert.doesNotMatch(reason, /Missing control|app_code_render/);
    });
}
