import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    A2UI_LIMITS, BASIC_CATALOG_ID, BEEFLOW_CATALOG_ID, BEEFLOW_COMPONENT_NAMES, BEEFLOW_EXTRA_COMPONENT_NAMES, BEEFLOW_ICON_NAMES,
    HTML_COMPONENT_NAMES, a2uiCatalogFor, a2uiCatalogPrompt, a2uiExpressPrompt, applyA2uiMessages, compileA2uiExpress, emptyA2uiState,
    validateA2uiMessages,
} from './index.mjs';

/**
 * One createSurface with a Card > Column around `extra`.
 * @param {object[]} extra
 * @param {{ catalogId?: string, dataModel?: object, surfaceId?: string }} [opts]
 */
function surface(extra, opts = {}) {
    return [{
        version: '1.0',
        createSurface: {
            surfaceId: opts.surfaceId || 's1',
            catalogId: opts.catalogId || BEEFLOW_CATALOG_ID,
            components: [
                { id: 'root', component: 'Card', child: 'col' },
                { id: 'col', component: 'Column', children: extra.map((c) => c.id) },
                ...extra,
            ],
            ...(opts.dataModel ? { dataModel: opts.dataModel } : {}),
        },
    }];
}

/** @param {object} comp @param {object} [opts] */
const errorsOf = (comp, opts) => validateA2uiMessages(surface([comp]), opts).errors;

const VALID_EXTRAS = [
    { id: 't', component: 'Text', text: 'Revenue', variant: 'h2' },
    { id: 'd', component: 'Text', text: '48 200', variant: 'display' },
    { id: 'l', component: 'Text', text: 'Last update', variant: 'label' },
    { id: 'st', component: 'Stat', label: 'Revenue', value: { '@path': '/total' }, unit: 'EUR', delta: '+8%', trend: 'up', icon: 'trendingUp' },
    { id: 'kv', component: 'KeyValue', items: [{ label: 'Customer', value: 'Acme' }, { label: 'City', value: { '@path': '/city' } }] },
    { id: 'kvb', component: 'KeyValue', items: { '@path': '/facts' } },
    { id: 'b', component: 'Badge', text: 'Paid', tone: 'positive' },
    { id: 'co', component: 'Callout', text: 'Rain later', title: 'Note', tone: 'warning' },
    { id: 'p', component: 'Progress', value: 0.4, label: 'Done' },
    { id: 'pb', component: 'Progress', value: { '@path': '/progress' } },
    { id: 'av', component: 'Avatar', name: 'Ada Lovelace', url: 'https://example.com/a.png' },
    { id: 'tb', component: 'Table', columns: [{ key: 'name', label: 'Name' }, { key: 'amount', label: 'Amount', align: 'end', format: 'currency' }],
        rows: [{ name: 'Acme', amount: 1200 }], caption: 'Open invoices', currency: 'EUR' },
    { id: 'tbb', component: 'Table', columns: [{ key: 'name', label: 'Name' }], rows: { '@path': '/rows' } },
    { id: 'ch', component: 'Chart', kind: 'bar', labels: ['Jan', 'Feb'], series: [{ name: 'Sales', values: [3, 4] }], unit: 'EUR', stacked: true },
    { id: 'chb', component: 'Chart', kind: 'donut', labels: { '@path': '/labels' }, series: [{ name: 'Share', values: { '@path': '/values' } }] },
    { id: 'tl', component: 'Timeline', items: [{ time: '09:00', title: 'Start', text: 'Kick-off', icon: 'clock' }, { time: '10:00', title: 'End' }] },
    { id: 'ic', component: 'Icon', name: 'cloudRain' },
];

test('Bee Flow catalogue: every extra component, literal and bound, validates', () => {
    const r = validateA2uiMessages(surface(VALID_EXTRAS, { dataModel: { total: '48 200', facts: [], rows: [], labels: [], values: [] } }));
    assert.deepEqual(r.errors, []);
    for (const name of BEEFLOW_EXTRA_COMPONENT_NAMES.filter((n) => !HTML_COMPONENT_NAMES.includes(n))) {
        assert.ok(VALID_EXTRAS.some((c) => c.component === name), `${name} has a valid case`);
    }
    const state = applyA2uiMessages(emptyA2uiState(), r.messages);
    assert.equal(state.surfaces.s1.catalogId, BEEFLOW_CATALOG_ID);
    assert.equal(state.surfaces.s1.components.st.component, 'Stat');
});

test('Bee Flow catalogue: names, icons and lookup', () => {
    assert.equal(a2uiCatalogFor(BEEFLOW_CATALOG_ID)?.id, BEEFLOW_CATALOG_ID);
    assert.equal(a2uiCatalogFor(BASIC_CATALOG_ID)?.id, BASIC_CATALOG_ID);
    assert.equal(a2uiCatalogFor('https://example.com/catalog.json'), null);
    for (const n of ['Text', 'Button', 'Stat', 'Chart', 'HtmlFrame', 'McpApp']) assert.ok(BEEFLOW_COMPONENT_NAMES.includes(n), n);
    for (const n of ['sun', 'cloudLightning', 'euro', 'heart', 'info']) assert.ok(BEEFLOW_ICON_NAMES.includes(n), n);
});

test('the basic catalogue keeps working unchanged', () => {
    const basic = (comp) => validateA2uiMessages(surface([comp], { catalogId: BASIC_CATALOG_ID })).errors;
    assert.deepEqual(basic({ id: 't', component: 'Text', text: 'Hi', variant: 'caption' }), []);
    const stat = basic({ id: 'st', component: 'Stat', label: 'a', value: 'b' });
    assert.match(stat[0].message, /Unknown component "Stat".*Bee Flow catalogue/);
    assert.match(basic({ id: 't', component: 'Text', text: 'Hi', variant: 'h2' })[0].message, /caption, body/);
    assert.match(basic({ id: 'i', component: 'Icon', name: 'sun' })[0].message, /Unknown icon/);
    const other = validateA2uiMessages(surface([], { catalogId: 'https://example.com/c.json' }).map((m) => m));
    assert.equal(other.errors[0].code, 'UNSUPPORTED');
});

test('Bee Flow catalogue: each extra refuses a wrong value', () => {
    const cases = [
        [{ id: 'x', component: 'Text', text: 'a', variant: 'huge' }, /display, h1/],
        [{ id: 'x', component: 'Stat', label: 'a', value: 'b', trend: 'sideways' }, /up, down, flat/],
        [{ id: 'x', component: 'Stat', label: 'a' }, /needs the property "value"/],
        [{ id: 'x', component: 'KeyValue', items: [{ label: 'a' }] }, /needs "value"/],
        [{ id: 'x', component: 'KeyValue', items: 'a' }, /list of 0 to 100/],
        [{ id: 'x', component: 'Badge', text: 'a', tone: 'red' }, /neutral, positive/],
        [{ id: 'x', component: 'Callout', text: 'a', colour: 'red' }, /has no property "colour"/],
        [{ id: 'x', component: 'Progress', value: 1.5 }, /0 to 1/],
        [{ id: 'x', component: 'Avatar', name: 'a', url: 'http://example.com/a.png' }, /media URL/],
        [{ id: 'x', component: 'Table', columns: [], rows: [] }, /1 to 20/],
        [{ id: 'x', component: 'Table', columns: [{ key: 'a', label: 'A' }, { key: 'a', label: 'B' }], rows: [] }, /appears twice/],
        [{ id: 'x', component: 'Table', columns: [{ key: 'a', label: 'A', format: 'money' }], rows: [] }, /text, number, currency/],
        [{ id: 'x', component: 'Table', columns: [{ key: 'a', label: 'A' }], rows: ['a'] }, /A row is an object/],
        [{ id: 'x', component: 'Chart', kind: 'radar', labels: ['a'], series: [{ name: 's', values: [1] }] }, /bar, line/],
        [{ id: 'x', component: 'Chart', kind: 'bar', labels: ['a'], series: [{ name: 's', values: ['1'] }] }, /chart value is a number/],
        [{ id: 'x', component: 'Chart', kind: 'bar', labels: ['a'], series: Array.from({ length: 9 }, () => ({ name: 's', values: [1] })) }, /1 to 8/],
        [{ id: 'x', component: 'Chart', kind: 'bar', labels: Array.from({ length: 121 }, () => 'a'), series: [{ name: 's', values: [1] }] }, /1 to 120/],
        [{ id: 'x', component: 'Timeline', items: [{ time: '9:00' }] }, /needs "title"/],
        [{ id: 'x', component: 'Timeline', items: [{ time: '9:00', title: 'a', icon: 'rocket' }] }, /Unknown icon/],
    ];
    for (const [comp, pattern] of cases) {
        const errors = errorsOf(comp);
        assert.ok(errors.some((e) => pattern.test(e.message)), `${JSON.stringify(comp)} -> ${JSON.stringify(errors)}`);
    }
});

test('HtmlFrame and McpApp only pass with allowHtml, within their byte limits', () => {
    const big = `<p>${'x'.repeat(5000)}</p>`;
    const frame = { id: 'h', component: 'HtmlFrame', title: 'Chart', html: big, height: 300 };
    const refused = errorsOf(frame);
    assert.equal(refused.length, 1);
    assert.equal(refused[0].code, 'UNSUPPORTED');
    assert.deepEqual(errorsOf(frame, { allowHtml: true }), [], 'a long html string is exempt from stringLength');
    const tooBig = errorsOf({ ...frame, html: 'x'.repeat(A2UI_LIMITS.htmlBytes + 1) }, { allowHtml: true });
    assert.match(tooBig[0].message, /at most 200000/);
    const app = { id: 'm', component: 'McpApp', title: 'Map', html: '<div></div>', serverName: 'maps', resourceUri: 'ui://maps/view', toolName: 'show_map',
        toolInput: { q: 'Utrecht' }, toolResult: { content: [{ type: 'text', text: 'y'.repeat(6000) }] } };
    assert.equal(errorsOf(app)[0].code, 'UNSUPPORTED');
    assert.deepEqual(errorsOf(app, { allowHtml: true }), []);
    assert.match(errorsOf({ ...app, serverName: undefined }, { allowHtml: true })[0].message, /serverName/);
    const huge = errorsOf({ ...app, toolResult: { text: 'z'.repeat(A2UI_LIMITS.mcpAppBytes) } }, { allowHtml: true });
    assert.match(huge[0].message, /MCP App is \d+ bytes/);
    assert.equal(compileA2uiExpress('root = HtmlFrame("T", "<p>x</p>")').errors[0].code, 'UNSUPPORTED');
});

test('@catalogId on a component names the surface catalogue; updates use the surface catalogue', () => {
    assert.deepEqual(errorsOf({ id: 'x', component: 'Stat', label: 'a', value: 'b', '@catalogId': BEEFLOW_CATALOG_ID }), []);
    assert.deepEqual(errorsOf({ id: 'x', component: 'Text', text: 'a', '@catalogId': BASIC_CATALOG_ID }), []);
    assert.equal(errorsOf({ id: 'x', component: 'Stat', label: 'a', value: 'b', '@catalogId': BASIC_CATALOG_ID })[0].code, 'UNSUPPORTED');
    const state = applyA2uiMessages(emptyA2uiState(), [...surface([], { surfaceId: 'bf' }), ...surface([], { surfaceId: 'basic', catalogId: BASIC_CATALOG_ID })]);
    const update = (surfaceId) => validateA2uiMessages([{ version: '1.0', updateComponents: { surfaceId, components: [
        { id: 'col', component: 'Column', children: ['b'] }, { id: 'b', component: 'Badge', text: 'New' }] } }], { state });
    assert.equal(update('bf').ok, true);
    assert.match(update('basic').errors[0].message, /Unknown component "Badge"/);
});

test('the Bee Flow prompts are compact, complete and their examples are valid', () => {
    const json = a2uiCatalogPrompt({ catalogId: BEEFLOW_CATALOG_ID });
    const express = a2uiExpressPrompt({ catalogId: BEEFLOW_CATALOG_ID });
    assert.equal(a2uiExpressPrompt(), express);
    assert.notEqual(a2uiCatalogPrompt(), json, 'no catalogId keeps the basic reference');
    for (const prompt of [json, express]) {
        assert.ok(prompt.length < 6200, `prompt is ${prompt.length} characters`);
        for (const name of BEEFLOW_COMPONENT_NAMES) assert.equal(prompt.includes(`${name}(`), !HTML_COMPONENT_NAMES.includes(name), name);
        for (const word of ['h2', 'display', 'sentence case', 'never emoji', 'cloudSun', 'formatCurrency']) assert.ok(prompt.includes(word), word);
    }
    const example = json.split('\n').find((l) => l.startsWith('[{"version"'));
    assert.deepEqual(validateA2uiMessages(example).errors, []);
    const lines = express.split('\n');
    const starts = lines.flatMap((l, i) => (l.startsWith('Example') ? [i] : []));
    assert.equal(starts.length, 2);
    starts.forEach((start, k) => {
        const block = lines.slice(start + 1, starts[k + 1] ?? lines.length).join('\n');
        const r = compileA2uiExpress(block);
        assert.deepEqual(r.errors, [], block);
    });
});
