// @typecheck
/**
 * The domain widget tools (./a2uiWidgets.mts, ./a2uiWidgetKit.mts, ./a2uiWidgetData.mts, ./a2uiWidgetCards.mts):
 * strict-friendly schemas, the fixed templates (input -> A2UI v1.0 messages on the Bee Flow catalogue), the
 * `replaceSurfaceId` update path, actions as Buttons, bad input as an error for the model, and the executor in
 * ./a2uiTool.mts (validation against the conversation's surfaces, same result shape as show_ui).
 *
 * The executor tests validate against the Bee Flow catalogue of the shared core (shared/a2ui).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/conversation/a2uiWidgets.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { widgetToolDefs, compileWidget, isWidgetTool, WIDGET_TOOL_NAMES } = require('./a2uiWidgets.mts');
const { executeWidgetTool, createA2uiTurn, addA2uiTool, a2uiModelCopy } = require('./a2uiTool.mts');
const { BEEFLOW_CATALOG_ID } = require('./a2uiBeeflow.mts');
const { emptyA2uiState } = require('../../shared/a2ui/index.mjs');

const ICON = 'cloudSun';
const INPUTS = /** @type {Record<string, any>} */ ({
    show_forecast: {
        place: 'Hillegom', updated: 'Today 10:00',
        current: { temperature: '7 °C', condition: 'Cloudy', icon: ICON, feelsLike: 'Feels like 4 °C', wind: '12 km/h', precipitation: null },
        hours: [{ time: '11:00', temperature: '8 °C', icon: 'cloud' }],
        days: [{ day: 'Tue', low: '3 °C', high: '9 °C', icon: 'cloudRain', summary: 'Showers', precipitation: '3 mm', wind: 'Bft 4' }],
    },
    show_table: {
        title: 'Sales', caption: null, currency: 'EUR',
        columns: [{ key: 'name', label: 'Name', align: 'start', format: 'text' }, { key: 'amount', label: 'Amount', align: 'end', format: 'currency' }],
        rows: [['Acme', 1200], ['Globex', 800.5]],
    },
    show_chart: { title: 'Revenue', kind: 'bar', labels: ['Q1', 'Q2'], series: [{ name: '2026', values: [10, 12] }], unit: 'k€', note: null },
    show_stats: { title: 'Today', stats: [{ label: 'Visitors', value: '1.204', unit: null, delta: '+4%', trend: 'up' }, { label: 'Orders', value: '31', unit: null, delta: null, trend: null }] },
    show_record: {
        title: 'Acme BV', subtitle: 'Customer', imageUrl: '/api/storage/file/abc', badges: ['Active'],
        fields: [{ label: 'City', value: 'Hillegom' }], links: [{ label: 'Website', url: 'https://acme.example' }],
    },
    show_list: { title: 'Hotels', items: [{ title: 'Hotel A', subtitle: 'Center', meta: '€120', imageUrl: 'https://img.example/a.jpg', badge: 'Best' }, { title: 'Hotel B', subtitle: null, meta: null, imageUrl: null, badge: null }] },
    show_comparison: {
        title: 'Laptops', recommendation: 'Take A.',
        options: [{ name: 'A', imageUrl: null, subtitle: '13"', highlights: ['Light'] }, { name: 'B', imageUrl: null, subtitle: null, highlights: [] }],
        criteria: [{ label: 'Price', values: ['€900', '€1.100'] }],
    },
    show_timeline: { title: 'Trip', events: [{ time: 'Mon 9:00', title: 'Flight', detail: 'Gate 4', icon: 'plane' }] },
    show_gallery: { title: 'Tulips', images: [{ url: '/api/storage/file/t1', caption: 'Red', sourceUrl: 'https://www.example.com/page' }] },
    show_calculator: {
        title: 'Monthly loan payment', note: 'Indicative, before fees.',
        inputs: [
            { key: 'amount', label: 'Loan amount', kind: 'number', value: 10000, min: 0, max: null, step: null, unit: 'EUR', options: [] },
            { key: 'months', label: 'Term', kind: 'slider', value: 12, min: 6, max: 120, step: 6, unit: 'months', options: [] },
            { key: 'rate', label: 'Interest', kind: 'choice', value: 0.06, min: null, max: null, step: null, unit: null, options: [{ label: 'Fixed 6%', value: 0.06 }, { label: 'Variable 4.5%', value: 0.045 }] },
        ],
        outputs: [
            { label: 'Monthly payment', formula: 'amount * (rate / 12) / (1 - (1 + rate / 12) ^ -months)', format: 'currency', currency: 'EUR', decimals: 2, unit: null },
            { label: 'Rate per month', formula: 'rate / 12', format: 'percent', currency: null, decimals: 2, unit: null },
            { label: 'Payments', formula: 'months', format: 'number', currency: null, decimals: 0, unit: 'payments' },
        ],
    },
});
const withCommon = (/** @type {string} */ name, extra = {}) => ({ ...INPUTS[name], sources: [], actions: [], replaceSurfaceId: null, ...extra });
const turnOf = () => createA2uiTurn(true, () => []);
const compile = (/** @type {string} */ name, extra = {}, state = emptyA2uiState()) => /** @type {any} */ (compileWidget(name, withCommon(name, extra), state));

/** Every array of a schema has a maxItems. */
function assertBounded(/** @type {any} */ node, /** @type {string} */ name) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'array') assert.ok(typeof node.maxItems === 'number', `${name}: an array without maxItems`);
    for (const v of Object.values(node)) assertBounded(v, name);
}

test('ten widget tools, each with a strict-friendly schema', () => {
    assert.equal(WIDGET_TOOL_NAMES.length, 10);
    for (const def of widgetToolDefs()) {
        const parameters = /** @type {{ required: string[], properties: Record<string, unknown>, additionalProperties: boolean }} */ (def.function.parameters);
        assert.ok(isWidgetTool(def.function.name));
        assert.equal(parameters.additionalProperties, false);
        assert.deepEqual([...parameters.required].sort(), Object.keys(parameters.properties).sort(), `${def.function.name}: every field required`);
        assert.ok('actions' in parameters.properties && 'replaceSurfaceId' in parameters.properties);
        const text = JSON.stringify(parameters);
        assert.ok(!/anyOf|oneOf|allOf|\$ref/.test(text), `${def.function.name}: no unions or recursion`);
        assertBounded(parameters, def.function.name);
    }
});

test('every widget says when to choose it, and names the neighbour instead of forbidding itself', () => {
    const defs = widgetToolDefs();
    for (const def of defs) {
        const { name, description } = def.function;
        assert.match(description, /Use (when|whenever|only|for)/, `${name} says when`);
        assert.doesNotMatch(description, /Prefer a widget tool over show_ui|do not repeat its content in text|Put the sources in `sources`/, `${name}: the shared sentences live in the tool result note and the prompt block`);
        assert.doesNotMatch(description, /Not for|four or more/, `${name}: no threshold or ban that keeps a model in text`);
    }
    const of = (/** @type {string} */ name) => /** @type {any} */ (defs.find((d) => d.function.name === name)).function.description;
    assert.match(of('show_table'), /show_comparison/);
    assert.match(of('show_table'), /a markdown table in your text/);
    assert.match(of('show_chart'), /three or more data points/);
    assert.match(of('show_stats'), /A single number is a sentence/);
    assert.match(of('show_record'), /a few facts/);
    assert.match(of('show_list'), /news headlines, search results/);
    assert.match(of('show_list'), /give each item the `url` of the page it comes from/);
    assert.match(of('show_list'), /a markdown list/);
    assert.match(of('show_comparison'), /More than four options: show_table/);
    assert.match(of('show_timeline'), /How-to steps stay a numbered list/);
    assert.match(of('show_forecast'), /never from memory/);
    assert.match(of('show_forecast'), /Use whenever the answer is the weather for a place/);
    assert.match(of('show_gallery'), /never invent one/);
    assert.match(of('show_calculator'), /costs, savings, a loan or lease, a unit or currency conversion with figures from a source, a break-even/);
    assert.match(of('show_calculator'), /defaults come from a tool result or the user's message/);
    const named = defs.flatMap((d) => d.function.description.match(/\bshow_[a-z]+\b/g) || []);
    for (const name of named) assert.ok(isWidgetTool(name), `${name} is a widget`);
});

test('a list item with a url opens its source: a headline keeps the page it comes from', () => {
    const items = [
        { title: 'Storm closes the bridge', subtitle: 'Regional news, 7 December', meta: null, imageUrl: null, badge: null, url: 'https://www.news.example/storm' },
        { title: 'Council agrees the budget', subtitle: null, meta: null, imageUrl: null, badge: null, url: null },
    ];
    const out = compile('show_list', { items });
    assert.equal(out.error, undefined);
    const components = out.messages.flatMap((/** @type {any} */ m) => m.updateComponents?.components || []);
    const links = components.filter((/** @type {any} */ c) => c.component === 'Button' && c.action?.functionCall?.['@call'] === 'openUrl');
    assert.deepEqual(links.map((/** @type {any} */ c) => c.action.functionCall.args.url), ['https://www.news.example/storm']);
    const label = components.find((/** @type {any} */ c) => c.id === links[0].child);
    assert.equal(label.text, 'news.example', 'the link reads as the site it opens');
    assert.match(compile('show_list', { items: [{ ...items[0], url: 'javascript:alert(1)' }] }).error, /items\[0\]\.url must be an https/);
    assert.match(compile('show_list', { items: [{ ...items[0], url: 'https://[bad' }] }).error, /items\[0\]\.url must be an https/, 'an address that does not parse is an input error the model can fix');
    const schema = /** @type {any} */ (widgetToolDefs().find((d) => d.function.name === 'show_list')).function.parameters.properties.items.items;
    assert.ok(schema.required.includes('url'));
});

test('a news or research item carries its key facts as a detail under its short subtitle', () => {
    const def = /** @type {any} */ (widgetToolDefs().find((d) => d.function.name === 'show_list'));
    const item = def.function.parameters.properties.items.items;
    assert.ok(item.required.includes('detail'));
    assert.match(item.properties.detail.description, /the key facts \(who, what, figures, why it matters\) in two to four sentences, from the source, or null/);
    assert.match(def.function.description, /a news or research item gets its key facts in `detail`; `subtitle` stays one short line/);
    const detail = 'The bridge closes on Monday for six weeks. The council says repairs cost 2.4 million euros. Traffic goes over the ring road.';
    const out = compile('show_list', { items: [{ title: 'Storm closes the bridge', subtitle: 'Regional news, 7 December', detail, meta: null, imageUrl: null, badge: null, url: null }] });
    assert.equal(out.error, undefined);
    const texts = out.messages.flatMap((/** @type {any} */ m) => m.updateComponents?.components || []).filter((/** @type {any} */ c) => c.component === 'Text').map((/** @type {any} */ c) => c.text);
    assert.ok(texts.includes(detail), 'the whole detail is on the card');
    assert.ok(texts.indexOf('Regional news, 7 December') < texts.indexOf(detail), 'under the subtitle');
    const long = compile('show_list', { items: [{ title: 'T', subtitle: null, detail: 'x'.repeat(2000), meta: null, imageUrl: null, badge: null, url: null }] });
    const longText = long.messages.flatMap((/** @type {any} */ m) => m.updateComponents?.components || []).find((/** @type {any} */ c) => c.component === 'Text' && c.text.startsWith('xxx'));
    assert.ok(longText.text.length <= 700, 'a detail is capped');
});

test('replaceSurfaceId says when to use it, and the definitions stay within their size', () => {
    const defs = widgetToolDefs();
    for (const def of defs) {
        const replace = /** @type {any} */ (def.function.parameters).properties.replaceSurfaceId;
        assert.match(replace.description, /only when the user asks to change that same card; a new question gets a new card/);
    }
    const size = JSON.stringify(defs).length;
    assert.ok(size < 26500, `the ten definitions are ${size} characters: guidance belongs in the prompt block, not in every tool`);
});

test('the widget tools are offered together with show_ui, once, and only when the client draws surfaces', () => {
    /** @type {any[]} */
    const tools = [];
    addA2uiTool(tools, false);
    assert.equal(tools.length, 0);
    addA2uiTool(tools, true);
    addA2uiTool(tools, true);
    assert.deepEqual(tools.map((t) => t.function.name), ['show_ui', ...WIDGET_TOOL_NAMES]);
});

for (const name of Object.keys(INPUTS)) {
    test(`${name}: compiles to a new Bee Flow surface with a root and a data model`, () => {
        const out = compile(name);
        assert.equal(out.error, undefined);
        const [create, update, data] = out.messages;
        assert.equal(create.createSurface.catalogId, BEEFLOW_CATALOG_ID);
        assert.equal(create.createSurface.surfaceId, out.surfaceId);
        assert.match(out.surfaceId, /_1$/);
        const components = update.updateComponents.components;
        assert.equal(new Set(components.map((/** @type {any} */ c) => c.id)).size, components.length, 'unique ids');
        const root = components.find((/** @type {any} */ c) => c.id === 'root');
        assert.equal(root.component, 'Column');
        const ids = new Set(components.map((/** @type {any} */ c) => c.id));
        for (const c of components) for (const child of [].concat(c.children ?? [], c.child ?? [])) assert.ok(ids.has(child), `${c.id} -> ${child}`);
        assert.equal(update.updateComponents.surfaceId, out.surfaceId);
        assert.equal(data.updateDataModel.surfaceId, out.surfaceId);
        // the first child is the title, an h2
        const first = components.find((/** @type {any} */ c) => c.id === root.children[0]);
        assert.ok(first.component === 'Text' && first.variant === 'h2' || first.component === 'Image');
    });

    test(`${name}: replaceSurfaceId updates that surface instead of creating one`, () => {
        const state = /** @type {any} */ ({ surfaces: { old_1: { surfaceId: 'old_1', catalogId: BEEFLOW_CATALOG_ID, components: {}, dataModel: {}, deleted: false } }, order: ['old_1'] });
        const out = compile(name, { replaceSurfaceId: 'old_1' }, state);
        assert.equal(out.surfaceId, 'old_1');
        assert.deepEqual(out.messages.map((/** @type {any} */ m) => Object.keys(m).find((k) => k !== 'version')), ['updateComponents', 'updateDataModel']);
        const missing = compile(name, { replaceSurfaceId: 'nope_1' });
        assert.match(missing.error, /replaceSurfaceId "nope_1"/);
    });

    test(`${name}: actions become Buttons that send an event with the widget's key data`, () => {
        const out = compile(name, { actions: [{ label: 'Tomorrow', event: 'show_tomorrow', primary: true }, { label: 'More', event: 'more', primary: false }] });
        const buttons = out.messages[1].updateComponents.components.filter((/** @type {any} */ c) => c.component === 'Button' && c.action.event);
        assert.equal(buttons.length, 2);
        assert.equal(buttons[0].action.event.name, 'show_tomorrow');
        assert.equal(buttons[0].variant, 'primary');
        assert.equal(buttons[0].action.event.context.widget, name.replace('show_', ''));
        assert.equal(compile(name).messages[1].updateComponents.components.filter((/** @type {any} */ c) => c.action?.event).length, 0);
    });
}

test('a new widget never reuses a surface id of the conversation', () => {
    const state = /** @type {any} */ ({ surfaces: { table_1: { deleted: true } }, order: ['table_1'] });
    assert.equal(compile('show_table', {}, state).surfaceId, 'table_2');
});

test('the table keeps its rows in the data model, one object per row by column key', () => {
    const out = compile('show_table');
    assert.deepEqual(out.messages[2].updateDataModel.value.rows, [{ name: 'Acme', amount: 1200 }, { name: 'Globex', amount: 800.5 }]);
    const table = out.messages[1].updateComponents.components.find((/** @type {any} */ c) => c.component === 'Table');
    assert.deepEqual(table.rows, { '@path': '/rows' });
    assert.equal(table.currency, 'EUR');
});

test('the chart keeps labels and values in the data model and binds them', () => {
    const out = compile('show_chart');
    assert.deepEqual(out.messages[2].updateDataModel.value, { labels: ['Q1', 'Q2'], values: [[10, 12]] });
    const chart = out.messages[1].updateComponents.components.find((/** @type {any} */ c) => c.component === 'Chart');
    assert.deepEqual(chart.series, [{ name: '2026', values: { '@path': '/values/0' } }]);
});

test('the record shows its links as openUrl buttons', () => {
    const buttons = compile('show_record').messages[1].updateComponents.components.filter((/** @type {any} */ c) => c.action?.functionCall);
    assert.equal(buttons.length, 1);
    assert.deepEqual(buttons[0].action.functionCall, { '@call': 'openUrl', args: { url: 'https://acme.example' } });
});

const byId = (/** @type {any} */ out) => Object.fromEntries(out.messages[out.messages.length - 2].updateComponents.components.map((/** @type {any} */ c) => [c.id, c]));

test('sources end the card as a quiet row of openUrl links; a non-https source is an error', () => {
    const out = compile('show_table', { sources: [{ label: 'CBS StatLine', url: 'https://opendata.cbs.nl/' }] });
    const comps = byId(out);
    const last = comps[comps.root.children[comps.root.children.length - 1]];
    assert.equal(last.component, 'Row');
    assert.equal(comps[last.children[0]].component, 'Icon');
    const link = comps[last.children[1]];
    assert.equal(link.variant, 'borderless');
    assert.deepEqual(link.action.functionCall, { '@call': 'openUrl', args: { url: 'https://opendata.cbs.nl/' } });
    assert.match(compile('show_chart', { sources: [{ label: 'x', url: 'http://plain.example' }] }).error, /sources\[0\]\.url must be an https/);
});

test('table and chart carry the answer\'s locale; an unknown tag is dropped', () => {
    const table = Object.values(byId(compile('show_table', { locale: 'nl-nl' }))).find((/** @type {any} */ c) => c.component === 'Table');
    assert.equal(/** @type {any} */ (table).locale, 'nl-NL');
    const chart = Object.values(byId(compile('show_chart', { locale: 'not a locale!' }))).find((/** @type {any} */ c) => c.component === 'Chart');
    assert.ok(!('locale' in /** @type {any} */ (chart)));
});

test('forecast days line up by weight; a sentence as temperature drops from display to h1', () => {
    const comps = byId(compile('show_forecast'));
    const day = Object.values(comps).find((/** @type {any} */ c) => c.component === 'Row' && c.children.length === 4 && comps[c.children[0]].weight === 2);
    assert.ok(day, 'a day row with weighted cells');
    assert.deepEqual(/** @type {any} */ (day).children.map((/** @type {string} */ id) => comps[id].weight), [2, 1, 5, 2]);
    assert.ok(Object.values(comps).some((/** @type {any} */ c) => c.text === 'Showers'));
    assert.ok(Object.values(comps).some((/** @type {any} */ c) => c.text === '7 °C' && c.variant === 'display'));
    const long = byId(compile('show_forecast', { current: { ...INPUTS.show_forecast.current, temperature: 'Max. 8 °C vandaag' } }));
    assert.ok(Object.values(long).some((/** @type {any} */ c) => c.text === 'Max. 8 °C vandaag' && c.variant === 'h1'));
});

/** The icon drawn right before the Text with this content, in the same Row; null when the text stands alone. */
function iconBefore(/** @type {Record<string, any>} */ comps, /** @type {string} */ text) {
    const textId = Object.keys(comps).find((id) => comps[id].component === 'Text' && comps[id].text === text);
    assert.ok(textId, `a Text "${text}"`);
    const row = Object.values(comps).find((c) => c.component === 'Row' && c.children.includes(textId));
    if (!row) return null;
    const before = comps[row.children[row.children.indexOf(textId) - 1]];
    return before?.component === 'Icon' ? before.name : null;
}

test('no bare values: feels-like, wind, rain and low/high each carry an icon that says what they are', () => {
    const comps = byId(compile('show_forecast', { current: { ...INPUTS.show_forecast.current, precipitation: '2 mm' } }));
    assert.equal(iconBefore(comps, 'Feels like 4 °C'), 'thermometer');
    assert.equal(iconBefore(comps, '12 km/h'), 'wind');
    assert.equal(iconBefore(comps, '2 mm'), 'droplet');
    assert.equal(iconBefore(comps, '3 mm'), 'droplet');
    assert.equal(iconBefore(comps, 'Bft 4'), 'wind');
    assert.equal(iconBefore(comps, '3 °C'), 'trendingDown');
    assert.equal(iconBefore(comps, '**9 °C**'), 'trendingUp', 'the high in bold');
    assert.ok(!Object.values(comps).some((c) => typeof c.text === 'string' && c.text.includes(' · ')), 'no values run together in one line');
});

test('show_forecast with focus: the asked day stands big at the top and is marked in the day list', () => {
    const days = [
        { day: 'Mon 7 Dec', low: '2 °C', high: '6 °C', icon: 'cloud', summary: 'Cloudy', precipitation: null, wind: 'Bft 3' },
        { day: 'Tue 8 Dec', low: '3 °C', high: '9 °C', icon: 'cloudRain', summary: 'Showers', precipitation: '3 mm', wind: 'Bft 4' },
    ];
    const focus = { day: 'Tue 8 Dec', high: '9 °C', low: '3 °C', condition: 'Showers', icon: 'cloudRain', wind: 'Bft 4', precipitation: '3 mm' };
    const out = compile('show_forecast', { current: null, days, focus });
    assert.equal(out.error, undefined, out.error);
    const comps = byId(out);
    const figure = Object.values(comps).find((c) => c.component === 'Text' && c.variant === 'display');
    assert.equal(figure.text, '9 °C', 'the asked day\'s high is the big figure, not the current temperature');
    assert.ok(!Object.values(comps).some((c) => c.text === '7 °C'), 'the current conditions are not shown');
    const root = comps.root.children.map((/** @type {string} */ id) => comps[id]);
    assert.ok(root.some((c) => c.component === 'Text' && c.text === 'Tue 8 Dec' && c.variant === 'h3'), 'the day is named above the figure');
    assert.ok(Object.values(comps).some((c) => c.component === 'Text' && c.text === '**Tue 8 Dec**'), 'its row in the day list is marked');
    assert.ok(Object.values(comps).some((c) => c.component === 'Text' && c.text === 'Mon 7 Dec'), 'the other days stay plain');

    const withCurrent = byId(compile('show_forecast', { focus }));
    assert.ok(!Object.values(withCurrent).some((c) => c.text === '7 °C'), 'focus wins over current');
    assert.match(compile('show_forecast', { current: null }).error, /current is required/);
    assert.match(compile('show_forecast', { current: null, focus: { ...focus, high: '' } }).error, /focus\.high is required/);
    // A focus without its day is no focus: the card shows the conditions now, and asks for them when they are missing.
    const noDay = byId(compile('show_forecast', { focus: { ...focus, day: '' } }));
    assert.ok(Object.values(noDay).some((c) => c.text === '7 °C'));
    assert.match(compile('show_forecast', { current: null, focus: { ...focus, day: '' } }).error, /current is required/);

    const def = /** @type {any} */ (widgetToolDefs().find((d) => d.function.name === 'show_forecast')).function;
    assert.match(def.description, /When the user asks about a day other than today, fill `focus` with that day/);
    assert.deepEqual(def.parameters.properties.focus.type, ['object', 'null']);
    assert.deepEqual(def.parameters.properties.current.type, ['object', 'null']);
});

test('every widget asks for its texts in the user\'s language, headings and labels included', () => {
    for (const def of widgetToolDefs()) {
        assert.match(def.function.description, /Every text on the card is in the user's language, headings and labels included\./, def.function.name);
    }
});

test('bad input is an error for the model, naming the field', () => {
    assert.match(compile('show_table', { title: '' }).error, /title is required/);
    assert.match(compile('show_table', { rows: [['a']], columns: [] }).error, /at least one column/);
    assert.match(compile('show_chart', { series: [{ name: 'S', values: [1] }] }).error, /1 values for 2 labels/);
    assert.match(compile('show_record', { imageUrl: 'http://insecure.example/a.png' }).error, /imageUrl must be an https/);
    assert.match(compile('show_record', { links: [{ label: 'x', url: 'javascript:alert(1)' }] }).error, /links\[0\]\.url must be an https/);
    assert.match(compile('show_list', { items: [] }).error, /items needs at least one/);
    assert.match(compile('show_comparison', { options: [INPUTS.show_comparison.options[0]] }).error, /at least two/);
    assert.match(compile('show_gallery', { images: [{ url: 'http://x.example/a.png', caption: null, sourceUrl: null }] }).error, /images\[0\]\.url/);
    assert.match(compile('show_stats', { actions: [{ label: '', event: 'x', primary: false }] }).error, /actions\[0\]\.label is required/);
    assert.match(/** @type {any} */ (compileWidget('show_table', 'nope', emptyA2uiState())).error, /needs an object/);
});

test('the executor validates against the surfaces, advances the turn and returns the show_ui result shape', () => {
    const turn = turnOf();
    for (const name of Object.keys(INPUTS)) {
        const out = /** @type {any} */ (executeWidgetTool(name, withCommon(name), { a2ui: turn }));
        assert.equal(out.error, undefined, `${name}: ${JSON.stringify(out.errors)}`);
        assert.equal(out._action, 'a2ui');
        assert.equal(out.shown, true);
        assert.equal(out._messages.length, 3);
        assert.equal(out.surfaceIds.length, 1);
        assert.ok(turn.getState().surfaces[out.surfaceIds[0]]);
        const copy = /** @type {any} */ (a2uiModelCopy(out));
        assert.deepEqual(copy.created, out.surfaceIds);
        assert.ok(!('_messages' in copy));
    }
});

test('sources and a locale pass the Bee Flow validator', () => {
    const out = /** @type {any} */ (executeWidgetTool('show_chart', withCommon('show_chart', { locale: 'nl-NL', sources: [{ label: 'CBS', url: 'https://cbs.nl/' }] }), { a2ui: turnOf() }));
    assert.equal(out.error, undefined, JSON.stringify(out.errors));
    assert.equal(out._action, 'a2ui');
});

test('replacing a shown widget updates it and keeps the surface count', () => {
    const turn = turnOf();
    const first = /** @type {any} */ (executeWidgetTool('show_stats', withCommon('show_stats'), { a2ui: turn }));
    const id = first.surfaceIds[0];
    const second = /** @type {any} */ (executeWidgetTool('show_stats', withCommon('show_stats', { replaceSurfaceId: id }), { a2ui: turn }));
    assert.deepEqual(second.surfaceIds, [id]);
    assert.equal(Object.keys(turn.getState().surfaces).length, 1);
    assert.deepEqual(/** @type {any} */ (a2uiModelCopy(second)).updated, [id]);
});

test('at the surface cap a new widget retires the oldest surface instead of failing', () => {
    const { A2UI_LIMITS } = require('../../shared/a2ui/index.mjs');
    const turn = turnOf();
    const live = () => turn.getState().order.filter((id) => !turn.getState().surfaces[id].deleted);
    for (let i = 0; i < A2UI_LIMITS.surfacesPerConversation; i++) executeWidgetTool('show_chart', withCommon('show_chart'), { a2ui: turn });
    const oldest = live()[0];
    assert.equal(live().length, A2UI_LIMITS.surfacesPerConversation);
    const out = /** @type {any} */ (executeWidgetTool('show_chart', withCommon('show_chart'), { a2ui: turn }));
    assert.equal(out.error, undefined, JSON.stringify(out.errors));
    assert.equal(out.shown, true);
    assert.deepEqual(out.retired, [oldest]);
    // The person's chat folds the delete first, so the old answer keeps its card as an earlier version.
    assert.deepEqual(out._messages[0], { version: '1.0', deleteSurface: { surfaceId: oldest } });
    assert.equal(out.surfaceIds.length, 1);
    assert.notEqual(out.surfaceIds[0], oldest);
    assert.equal(live().length, A2UI_LIMITS.surfacesPerConversation);
    assert.equal(turn.getState().surfaces[oldest].deleted, true);
    const copy = /** @type {any} */ (a2uiModelCopy(out));
    assert.deepEqual(copy.created, out.surfaceIds);
    assert.deepEqual(copy.retired, [oldest]);
    assert.equal(copy.deleted, undefined);
    assert.match(copy.note, /oldest/);
});

test('a widget the validator rejects shows nothing and hands the errors back', () => {
    const turn = turnOf();
    const out = /** @type {any} */ (executeWidgetTool('show_forecast', withCommon('show_forecast', { current: { ...INPUTS.show_forecast.current, icon: 'notAnIcon' } }), { a2ui: turn }));
    assert.match(out.error, /did not pass validation/);
    assert.ok(out.errors.length > 0);
    assert.deepEqual(turn.getState().order, []);
});

test('a compile error is returned as an error and leaves the turn alone', () => {
    const turn = turnOf();
    const out = /** @type {any} */ (executeWidgetTool('show_table', withCommon('show_table', { title: '' }), { a2ui: turn }));
    assert.match(out.error, /title is required/);
    assert.deepEqual(turn.getState().order, []);
});

test('the widget tools join the a2ui family, are read-only and show the model which surface was shown', () => {
    const { BUILTIN_TOOL_FAMILIES } = require('../tools/builtinToolFamilies.js');
    const { READ_ONLY, effectOf } = require('../automationModel/sideEffectMap.js');
    const { compactToolResultForLLM } = require('../../usecases/ai/directChat/toolModelCopy.mts');
    const family = BUILTIN_TOOL_FAMILIES.find((/** @type {any} */ f) => f.name === 'a2ui');
    for (const name of ['show_ui', ...WIDGET_TOOL_NAMES]) {
        assert.ok(family.isTool(name), `${name} runs in the a2ui family`);
        assert.ok(READ_ONLY.has(name), `${name} is read-only`);
        assert.equal(effectOf(name), effectOf('show_ui'));
    }
    assert.ok(!family.isTool('show_nothing'));
    const result = { _action: 'a2ui', _messages: compile('show_stats').messages, shown: true, surfaceIds: ['stats_1'], note: 'n' };
    const copy = JSON.stringify(compactToolResultForLLM(result));
    assert.match(copy, /stats_1/);
    assert.ok(!copy.includes('updateComponents'), 'the model reads no messages');
});

test('the shared card rules point the model to the widget tools first', () => {
    const { SURFACE_GUIDANCE } = require('./surfaceGuidance.mts');
    assert.ok(SURFACE_GUIDANCE.indexOf('(show_list)') < SURFACE_GUIDANCE.indexOf('anything else with structure (show_ui)'), 'show_ui comes last, for what no widget fits');
});

const calcInput = (/** @type {number} */ i, /** @type {Record<string, unknown>} */ patch) => INPUTS.show_calculator.inputs.map((/** @type {any} */ x, /** @type {number} */ j) => (j === i ? { ...x, ...patch } : x));
const calcOutput = (/** @type {Record<string, unknown>} */ patch) => [{ ...INPUTS.show_calculator.outputs[0], ...patch }];

test('show_calculator: inputs bound to the data model with their defaults, outcomes as Stats that calculate and format', () => {
    const out = compile('show_calculator');
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.messages[2].updateDataModel.value, { in: { amount: 10000, months: 12, rate: ['0.06'] } });
    const comps = /** @type {any[]} */ (Object.values(byId(out)));
    const field = comps.find((c) => c.component === 'TextField');
    assert.deepEqual([field.label, field.variant, field.value], ['Loan amount (EUR)', 'number', { '@path': '/in/amount' }]);
    assert.equal(field['@checks'][0].condition['@call'], 'numeric', 'min and max are checked on a number field');
    const slider = comps.find((c) => c.component === 'Slider');
    assert.deepEqual([slider.label, slider.min, slider.max, slider.steps, slider.value], ['Term (months)', 6, 120, 19, { '@path': '/in/months' }]);
    const picker = comps.find((c) => c.component === 'ChoicePicker');
    assert.deepEqual(picker.options, [{ label: 'Fixed 6%', value: '0.06' }, { label: 'Variable 4.5%', value: '0.045' }]);
    assert.deepEqual([picker.label, picker.variant, picker.value], ['Interest', 'mutuallyExclusive', { '@path': '/in/rate' }]);
    const stats = comps.filter((c) => c.component === 'Stat');
    assert.deepEqual(stats.map((c) => c.label), ['Monthly payment', 'Rate per month', 'Payments']);
    const values = { amount: { '@path': '/in/amount' }, months: { '@path': '/in/months' }, rate: { '@path': '/in/rate' } };
    assert.deepEqual(stats[0].value, { '@call': 'formatCurrency', args: { value: { '@call': 'calculate', args: { formula: INPUTS.show_calculator.outputs[0].formula, values } }, currency: 'EUR', decimals: 2 } });
    assert.deepEqual(stats[1].value, { '@call': 'formatNumber', args: { value: { '@call': 'calculate', args: { formula: '(rate / 12) * 100', values } }, decimals: 2 } });
    assert.equal(stats[1].unit, '%');
    assert.equal(stats[2].unit, 'payments');
    assert.ok(comps.some((c) => c.component === 'Text' && c.text === 'Indicative, before fees.'));
});

test('show_calculator passes the Bee Flow validator and its outcomes evaluate with the defaults', () => {
    const { evaluateDynamic } = require('../../shared/a2ui/index.mjs');
    const out = /** @type {any} */ (executeWidgetTool('show_calculator', withCommon('show_calculator'), { a2ui: turnOf() }));
    assert.equal(out.error, undefined, JSON.stringify(out.errors));
    const comps = out._messages[1].updateComponents.components;
    const model = out._messages[2].updateDataModel.value;
    const shown = comps.filter((/** @type {any} */ c) => c.component === 'Stat').map((/** @type {any} */ c) => evaluateDynamic(c.value, { dataModel: model, scope: '', locale: 'en-US' }));
    assert.deepEqual(shown, ['€860.66', '0.50', '12']);
});

test('show_calculator rejects a formula it cannot use, with a hint the model can act on', () => {
    const err = (/** @type {Record<string, unknown>} */ extra) => String(compile('show_calculator', extra).error);
    assert.match(err({ outputs: calcOutput({ formula: 'amount *' }) }), /show_calculator: outputs\[0\]\.formula: the formula cannot be read/);
    assert.match(err({ outputs: calcOutput({ formula: 'amount * tax' }) }), /outputs\[0\]\.formula: the formula names "tax", which is not an input key; the keys are: amount, months, rate/);
    assert.match(err({ outputs: calcOutput({ formula: 'amount / (months - 12)' }) }), /outputs\[0\]\.formula gives no number with the default values/);
    assert.match(err({ outputs: calcOutput({ formula: 'amount > 1' }) }), /gives no number/);
    assert.match(err({ outputs: calcOutput({ currency: null }) }), /outputs\[0\]\.currency is required for the currency format/);
    assert.match(err({ outputs: calcOutput({ format: 'money' }) }), /outputs\[0\]\.format must be number, currency or percent/);
    assert.match(err({ outputs: [] }), /outputs needs at least one/);
    assert.match(err({ inputs: [] }), /inputs needs at least one/);
    assert.match(err({ inputs: calcInput(0, { key: 'loan amount' }) }), /inputs\[0\]\.key must be a short name of letters, digits and _/);
    assert.match(err({ inputs: calcInput(1, { key: 'amount' }) }), /inputs\[1\]\.key "amount" is used twice/);
    assert.match(err({ inputs: calcInput(1, { max: null }) }), /inputs\[1\]\.max is required for a slider/);
    assert.match(err({ inputs: calcInput(1, { value: 500 }) }), /inputs\[1\]\.value must lie between min and max/);
    assert.match(err({ inputs: calcInput(2, { value: 0.07 }) }), /inputs\[2\]\.value must be the value of one of its options/);
    assert.match(err({ inputs: calcInput(2, { options: [] }) }), /inputs\[2\]\.options needs at least two/);
    assert.match(err({ inputs: calcInput(0, { kind: 'date' }) }), /inputs\[0\]\.kind must be number, slider or choice/);
    assert.match(err({ inputs: calcInput(0, { value: 'ten' }) }), /inputs\[0\]\.value must be a number/);
});
