import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    A2UI_LIMITS, BASIC_CATALOG_ID, BEEFLOW_CATALOG_ID, applyA2uiMessages, compileA2uiExpress, emptyA2uiState, formatA2uiExpressErrors,
} from './index.mjs';

/**
 * The messages of a text that must compile.
 * @param {string} text
 * @param {Parameters<typeof compileA2uiExpress>[1]} [options]
 */
function ok(text, options) {
    const r = compileA2uiExpress(text, options);
    assert.deepEqual(r.errors, [], text);
    assert.equal(r.ok, true);
    return r.messages;
}

/** The components of the first message, by id. @param {string} text */
function comps(text) {
    const [m] = ok(text);
    const body = m.createSurface || m.updateComponents;
    return Object.fromEntries((body?.components || []).map((c) => [c.id, c]));
}

/**
 * The errors of a text that must fail.
 * @param {string} text
 * @param {Parameters<typeof compileA2uiExpress>[1]} [options]
 */
function bad(text, options) {
    const r = compileA2uiExpress(text, options);
    assert.equal(r.ok, false, text);
    assert.deepEqual(r.messages, []);
    assert.ok(r.errors.length > 0);
    return r.errors;
}

test('Express: a minimal root creates a Bee Flow surface', () => {
    const [m] = ok('root = Text("Hello")');
    assert.deepEqual(m, { version: '1.0', createSurface: { surfaceId: 'default_surface', catalogId: BEEFLOW_CATALOG_ID,
        components: [{ id: 'root', component: 'Text', text: 'Hello' }] } });
    const [basic] = ok('root = Text("Hello")', { catalogId: BASIC_CATALOG_ID, surfaceId: 'greeting' });
    assert.equal(basic.createSurface?.catalogId, BASIC_CATALOG_ID);
    assert.equal(basic.createSurface?.surfaceId, 'greeting');
});

test('Express: inline children are hoisted after their parent with derived ids', () => {
    const [m] = ok('root = Card(Column([title, Text("a"), Text("b", "caption")]))\ntitle = Text("Title", "h2")');
    assert.deepEqual(m.createSurface?.components.map((c) => c.id), ['root', 'root_child', 'root_child_children_2', 'root_child_children_3', 'title']);
    const c = comps('root = Column([greeting, farewell])\ngreeting = Text("Hello")\nfarewell = Text("Bye")');
    assert.deepEqual(c.root.children, ['greeting', 'farewell']);
    assert.equal(comps('root = Card(Text("x", id="label"))').label.text, 'x');
});

test('Express: arguments by position, by name, skipped, omitted; a trailing number is the weight', () => {
    const c = comps('root = Row([a, b], _, "center")\na = TextField("Email", $/email, _, "obscured")\nb = Text("Hi", variant="caption", weight=2)');
    assert.equal(c.root.align, 'center');
    assert.equal(c.root.justify, undefined);
    assert.deepEqual(c.a, { id: 'a', component: 'TextField', label: 'Email', value: { '@path': '/email' }, variant: 'obscured' });
    assert.equal(c.b.weight, 2);
    assert.equal(comps('t = Text("Hello", 2)\nroot = Column([t], 1)').t.weight, 2);
    assert.equal(comps('t = Text("Hello", 2)\nroot = Column([t], 1)').root.weight, 1);
});

test('Express: strings, numbers, comments, semicolons and line breaks', () => {
    const c = comps([
        '# a comment', '-- another', 'root = Column([a, b, c, d, e, f,]); // trailing comma and semicolon',
        'a = Text("Line 1\\nLine 2 \\"quoted\\" \\u00e9")', 'b = Text(r"C:\\temp\\d+")', 'c = Text("""multi', 'line""")',
        '/* block', 'comment */ d = Text("width=100 \\${x}")', 'e = Slider("n", -1.5e1, +.5e2, $/n)', 'f = Text(', '  "split"', ')',
    ].join('\n'));
    assert.equal(c.a.text, 'Line 1\nLine 2 "quoted" é');
    assert.equal(c.b.text, 'C:\\temp\\d+');
    assert.equal(c.c.text, 'multi\nline');
    assert.equal(c.d.text, 'width=100 \\${x}');
    assert.equal(c.e.min, -15);
    assert.equal(c.e.max, 50);
    assert.equal(c.f.text, 'split');
});

test('Express: bindings, templates, functions and @index', () => {
    const c = comps([
        '$/items = [{name: "a", price: 2}]', 'root = Column(_template($/items, row))', 'row = Row([Text($name), price, n])',
        'price = Text(formatCurrency($price, "EUR"))', 'n = Text(formatString("#${@index(offset:1)} of ${/total}"))',
        'all = List(_template($/names, Text($)))',
    ].join('\n'));
    assert.deepEqual(c.root.children, { componentId: 'row', path: '/items' });
    assert.deepEqual(c.row_children_1.text, { '@path': 'name' });
    assert.deepEqual(c.price.text, { '@call': 'formatCurrency', args: { value: { '@path': 'price' }, currency: 'EUR' } });
    assert.deepEqual(c.all.children, { componentId: 'all_children', path: '/names' });
    assert.deepEqual(c.all_children.text, { '@path': '' });
    const index = { '@call': '@index', args: { offset: 1 } };
    assert.deepEqual(comps('root = Text(formatNumber(@index(offset=1)))').root.text, { '@call': 'formatNumber', args: { value: index } });
    assert.deepEqual(comps('root = Text(formatNumber(@index(1), 0))').root.text.args, { value: index, decimals: 0 });
});

test('Express: checks run on the input\'s own value, with a message', () => {
    const c = comps([
        'root = Column([zip, pw, mail, send])',
        'zip = TextField("Zip", $/zip, _, [?required("Zip is required"), ?regex(r"^[0-9]{5}$", "Five digits")])',
        'pw = TextField("Password", $/pw, _, "obscured", [?length(8, "At least 8")])',
        'mail = TextField("E-mail", $/mail, checks=[?email])',
        'send = Button(Text("Send"), "primary", Event("send"), [?and([email($/mail), length($/pw, min=8)], "Fix the form first")])',
    ].join('\n'));
    assert.deepEqual(c.zip['@checks'], [
        { condition: { '@call': 'required', args: { value: { '@path': '/zip' } } }, message: 'Zip is required' },
        { condition: { '@call': 'regex', args: { value: { '@path': '/zip' }, pattern: '^[0-9]{5}$' } }, message: 'Five digits' },
    ]);
    assert.deepEqual(c.pw['@checks'][0].condition.args, { value: { '@path': '/pw' }, min: 8 });
    assert.equal(c.mail['@checks'][0].message, 'Enter a valid e-mail address.');
    assert.equal(c.send['@checks'][0].condition['@call'], 'and');
    assert.equal(c.send['@checks'][0].message, 'Fix the form first');
    assert.match(bad('root = Text("hi", [?required])')[0].message, /Text takes no checks/);
});

test('Express: Event and openUrl actions', () => {
    const c = comps([
        'go = Event("submit")', 'ctx = {itemId: "42", who: $/user/name}', 'root = Column([a, b, c, d, e])',
        'a = Button(Text("A"), action=go)', 'b = Button(Text("B"), action=go)', 'c = Button(Text("C"), _, Event("save", ctx, userMessage="Saving"))',
        'd = Button(Text("D"), _, Event("reply", context={x: formatString("Hi ${/n}")}, userMessage=$/draft))', 'e = Button(Text("Docs"), "borderless", openUrl("https://a2ui.org"))',
    ].join('\n'));
    assert.deepEqual(c.a.action, { event: { name: 'submit' } });
    assert.deepEqual(c.b.action, c.a.action);
    assert.deepEqual(c.c.action, { event: { name: 'save', context: { itemId: '42', who: { '@path': '/user/name' } }, userMessage: 'Saving' } });
    assert.deepEqual(c.d.action.event.context.x, { '@call': 'formatString', args: { value: 'Hi ${/n}' } });
    assert.deepEqual(c.d.action.event.userMessage, { '@path': '/draft' });
    assert.deepEqual(c.e.action, { functionCall: { '@call': 'openUrl', args: { url: 'https://a2ui.org' } } });
    assert.equal(Object.keys(c).includes('go') || Object.keys(c).includes('ctx'), false, 'value variables emit no component');
    assert.match(bad('root = Button(Text("x"), _, Event("r", message="m"))')[0].message, /Event has no argument message/);
    assert.match(bad('root = Button(Text("x"), _, Event("r", {a: 1}, context={b: 2}))')[0].message, /context twice/);
    assert.match(bad('root = Button(Text("x"), _, Event("r", userMessage={t: 1}))')[0].message, /userMessage is/);
    assert.match(bad('root = Button(Text("x"), _, "go")')[0].message, /An action is Event/);
});

test('Express: a string in a child slot becomes a Text, unless it names a component', () => {
    const c = comps('root = Column([Button("Save", "primary", Event("save")), "Plain text", "title"])\ntitle = Text("T")');
    assert.deepEqual(c.root.children, ['root_children_1', 'root_children_2', 'title']);
    assert.deepEqual(c.root_children_1_child, { id: 'root_children_1_child', component: 'Text', text: 'Save' });
    assert.equal(c.root_children_2.text, 'Plain text');
});

test('Express: data model assignments fold into a new surface', () => {
    const [m] = ok([
        '$/items = [{id: "w1", state: "Draft"}, {id: "w2", state: "Open"}]', '$/items/0/state = "Ready"', '$/more/2/name = "Ada"',
        '$/user = {"first name": "Alice", age: 30}', '$/m = {a: 1}', '$/m/0 = "x"', 'root = Text($/items/0/state)',
    ].join('\n'));
    assert.deepEqual(m.createSurface?.dataModel, {
        items: [{ id: 'w1', state: 'Ready' }, { id: 'w2', state: 'Open' }], more: [null, null, { name: 'Ada' }],
        user: { 'first name': 'Alice', age: 30 }, m: { a: 1, 0: 'x' },
    });
    assert.match(bad('$/a = $/b\nroot = Text("x")')[0].message, /plain data/);
    assert.match(bad('$name = 1\nroot = Text("x")')[0].message, /absolute path/);
    assert.match(bad('$/ = 3\nroot = Text("x")')[0].message, /is a map/);
});

test('Express: updates, several surfaces, deleteSurface and the default surface id', () => {
    const first = ok('surface("board")\n$/subtitle = "Wave 1"\nroot = Card(Column([title, sub]))\ntitle = Text("Board", "h2")\nsub = Text($/subtitle)');
    let state = applyA2uiMessages(emptyA2uiState(), first);
    const update = ok('surface("board")\n$/subtitle = "Wave 2"\n$/items/0/state = "Ready"\nsub = Text($/subtitle, "caption")', { state });
    assert.deepEqual(update.map((m) => Object.keys(m)[1]), ['updateComponents', 'updateDataModel', 'updateDataModel']);
    assert.deepEqual(update[1].updateDataModel, { surfaceId: 'board', path: '/subtitle', value: 'Wave 2' });
    const relaid = ok('surface("board")\nroot = Card(Column([title, sub, Badge("Live", "positive")]))', { state });
    assert.ok(relaid[0].updateComponents, 'a root on a surface that exists updates it');
    const lastShown = ok('$/subtitle = "Wave 3"', { state });
    assert.equal(lastShown[0].updateDataModel?.surfaceId, 'board');
    state = applyA2uiMessages(state, [{ version: '1.0', createSurface: { surfaceId: 'default_surface', catalogId: BEEFLOW_CATALOG_ID } }]);
    assert.equal(ok('root = Text("x")', { state })[0].createSurface?.surfaceId, 'default_surface_2');
    const two = ok('surface("a")\nroot = Text("One")\nsurface("b", sendDataModel=true)\nroot = Text("Two")\ndeleteSurface("board")', { state });
    assert.deepEqual(two.map((m) => m.createSurface?.surfaceId ?? m.deleteSurface?.surfaceId), ['a', 'b', 'board']);
    assert.equal(two[1].createSurface?.sendDataModel, true);
    const basic = applyA2uiMessages(emptyA2uiState(), ok('surface("plain", "' + BASIC_CATALOG_ID + '")\nroot = Text("x")'));
    assert.match(bad('surface("plain")\nroot = Stat("a", "b")', { state: basic })[0].message, /not in this surface's catalogue/);
    assert.match(bad('surface("x", "https://example.com/c.json")\nroot = Text("x")')[0].message, /Unknown catalogue/);
});

test('Express: syntax errors carry a line, a column and a sentence to act on', () => {
    const cases = [
        ['root = Card(\n  Text("Hi"\n)', 3, 2, /Expected ","/],
        ['root = Text("Hi")\nx = Text(\'single\')', 2, 10, /double quotes/],
        ['root = Text("open', 1, 13, /not closed/],
        ['root = Slider("a", 1e, 2, $/x)', 1, 20, /exponent without digits/],
        ['root = Slider("a", 1e999, 2, $/x)', 1, 20, /out of range/],
        ['root = Column([a,, b])', 1, 18, /item is missing/],
        ['"lonely"', 1, 1, /lone value/],
        ['true = Text("x")', 1, 1, /reserved/],
        ['/* never closed', 1, 1, /not closed/],
        ['', 1, 1, /no statements/],
    ];
    for (const [text, line, column, pattern] of cases) {
        const [e] = bad(/** @type {string} */ (text));
        assert.equal(e.code, 'PARSE_ERROR', String(text));
        assert.deepEqual([e.line, e.column], [line, column], `${text}: ${e.message}`);
        assert.match(e.message, /** @type {RegExp} */ (pattern));
    }
    assert.match(formatA2uiExpressErrors(bad('root = Card(')), /^Line 1, column 13: /);
    assert.match(bad('root = Text("x"(')[0].message, /Expected/);
});

test('Express: compile and validation errors point at the statement or component', () => {
    const cases = [
        ['root = Card(col)\ncol = Column([t, Stat("x")])\nt = Text("a", "huge")', [[2, 18, /needs the property "value"/], [3, 5, /display, h1/]]],
        ['root = Card(missing)', [[1, 13, /missing is not defined/]]],
        ['root = Gauge(0.5)', [[1, 8, /Unknown component or function Gauge/]]],
        ['root = Text("a", colour="red")', [[1, 18, /Text has no property colour/]]],
        ['root = Divider("horizontal", 1, 2)', [[1, 33, /at most 2 arguments/]]],
        ['root = Text("a", text="b")', [[1, 13, /text twice/]]],
        ['a = b\nb = a\nroot = Text(a)', [[3, 13, /refers to itself/]]],
        ['root = Text("a")\nroot = Text("b")', [[2, 1, /assigned twice/]]],
        ['root = Card(Text("x"))\nopenUrl("https://a2ui.org")', [[2, 1, /cannot stand on its own line/]]],
        ['root_child = Text("c2")\nroot = Card(Text("c1"))', [[2, 13, /appears twice/]]],
        ['root = Text(formatNumber($/n, places=2))', [[1, 31, /no argument places/]]],
        ['root = Text(Event("x"))', [[1, 13, /is an action/]]],
        ['root = Column([Text("a")], "middle")', [[1, 8, /Expected one of start, center/]]],
    ];
    for (const [text, expected] of cases) {
        const errors = bad(/** @type {string} */ (text));
        for (const [line, column, pattern] of /** @type {Array<[number, number, RegExp]>} */ (expected)) {
            assert.ok(errors.some((e) => e.line === line && e.column === column && pattern.test(e.message)), `${text}\n${formatA2uiExpressErrors(errors)}`);
        }
    }
});

test('Express: limits on size, depth and expansion', () => {
    assert.match(bad('x'.repeat(A2UI_LIMITS.expressChars + 1))[0].message, /at most/);
    const deep = `root = Text(${'['.repeat(40)}1${']'.repeat(40)})`;
    assert.match(bad(deep)[0].message, /nested more than/);
    const blowup = ['a0 = [1, 2, 3, 4]', ...Array.from({ length: 12 }, (_, i) => `a${i + 1} = [a${i}, a${i}, a${i}, a${i}]`), '$/x = a12', 'root = Text("x")'];
    assert.match(bad(blowup.join('\n'))[0].message, /too large/);
    assert.equal(ok('root = Text("x")', { surfaceId: 'bad id' })[0].createSurface?.surfaceId, 'default_surface', 'an invalid default id falls back');
});

test('Express: sentinel tags and a Markdown fence around the text are ignored', () => {
    const [m] = ok('<a2ui>\nroot = Text("Hi")\n</a2ui>');
    assert.equal(m.createSurface?.components[0].text, 'Hi');
    ok('```\nroot = Text("Hi")\n```');
    assert.equal(bad('<a2ui>\nroot = Text("Hi"\n</a2ui>')[0].line, 3);
});

test('Express round trip: text -> messages -> surfaces the renderer draws', () => {
    const text = [
        'surface("weather_ams")', '$/now = {temp: 14}', '$/hours = [{t: "10:00", c: 13}, {t: "11:00", c: 15}]',
        'root = Card(Column([Text("Weather in Amsterdam", "h2"), now, chart, Row([refresh])]))',
        'now = Stat("Now", formatNumber($/now/temp, 0), "°C", icon="cloudSun")',
        'chart = Chart("line", ["10:00", "11:00"], [{name: "Temperature", values: [13, 15]}], "°C")',
        'refresh = Button(Text("Refresh"), "primary", Event("refresh_weather", {place: "Amsterdam"}))',
    ].join('\n');
    const messages = ok(text);
    const state = applyA2uiMessages(emptyA2uiState(), messages);
    const s = state.surfaces.weather_ams;
    assert.equal(s.catalogId, BEEFLOW_CATALOG_ID);
    assert.deepEqual(Object.keys(s.components).sort(), ['chart', 'now', 'refresh', 'refresh_child', 'root', 'root_child', 'root_child_children_1', 'root_child_children_4'].sort());
    assert.deepEqual(s.dataModel, { now: { temp: 14 }, hours: [{ t: '10:00', c: 13 }, { t: '11:00', c: 15 }] });
    const next = ok('surface("weather_ams")\n$/now/temp = 16', { state });
    const after = applyA2uiMessages(state, next);
    assert.equal(after.surfaces.weather_ams.dataModel.now.temp, 16);
    assert.equal(after.surfaces.weather_ams.components.now.component, 'Stat');
});
