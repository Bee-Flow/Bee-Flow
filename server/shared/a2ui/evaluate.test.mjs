import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    coerceBoolean, evaluateAs, evaluateChecks, evaluateDynamic, resolveActionEvent, runActionFunction, toA2uiText,
} from './index.mjs';

/** @param {Record<string, unknown>} dataModel @param {object} [extra] */
const ctx = (dataModel = {}, extra = {}) => ({ dataModel, scope: '', locale: 'en-US', ...extra });
/** @param {string} name @param {Record<string, unknown>} args */
const call = (name, args) => ({ '@call': name, args });
const ev = (value, model = {}, extra = {}) => evaluateDynamic(value, ctx(model, extra));
const fmt = (template, model = {}, extra = {}) => ev(call('formatString', { value: template }), model, extra);

test('literals, absolute and relative bindings, missing paths', () => {
    const model = { company: 'Acme', employees: [{ name: 'Alice' }, { name: 'Bob' }], 'a/b': { '~x': 1 } };
    assert.equal(ev('plain ${/company}', model), 'plain ${/company}');
    assert.equal(ev(5), 5);
    assert.equal(ev({ '@path': '/company' }, model), 'Acme');
    assert.equal(ev({ '@path': 'name' }, model, { scope: '/employees/1' }), 'Bob');
    assert.equal(ev({ '@path': '/company' }, model, { scope: '/employees/1' }), 'Acme');
    assert.equal(ev({ '@path': '/a~1b/~0x' }, model), 1);
    assert.equal(ev({ '@path': '/nope/deeper' }, model), undefined);
    assert.deepEqual(ev({ '@path': '/' }, model), model);
    assert.equal(ev({ '@path': '/__proto__' }, model), undefined);
});

test('literal objects and arrays resolve nested values; @@ keys are unescaped, single-@ keys dropped', () => {
    const out = ev({ who: { '@path': '/n' }, list: [1, { '@path': '/n' }], '@@type': 'Person', '@bad': 1, path: '/n' }, { n: 'Ann' });
    assert.deepEqual(out, { who: 'Ann', list: [1, 'Ann'], '@type': 'Person', path: '/n' });
});

test('DynamicBoolean coercion table', () => {
    for (const [value, expected] of /** @type {Array<[unknown, boolean]>} */ ([
        [true, true], [false, false], [{ valid: true }, true], [{ valid: false, code: 'X' }, false], ['TRUE', true], ['False', false],
        ['', false], ['hello', false], [0, false], [-2, true], [NaN, false], [null, false], [undefined, false], [{}, false], [[], false], [[1], false],
    ])) {
        assert.equal(coerceBoolean(value), expected, JSON.stringify(value));
    }
});

test('formatString: paths, calls, nesting, escapes and type conversion', () => {
    const model = { user: { name: 'Ann', age: 7, tags: ['a'], meta: { k: 1 }, none: null }, when: '2026-01-16T14:30:00Z', n: 1234.5 };
    assert.equal(fmt('Hi ${/user/name}, ${/user/age}, ${/user/tags}, ${/user/meta}, [${/user/none}] [${/missing}]', model), 'Hi Ann, 7, ["a"], {"k":1}, [] []');
    assert.equal(fmt("${formatDate(value:${/when}, format:'MMM dd, yyyy')}", model), 'Jan 16, 2026');
    assert.equal(fmt("${formatDate(value: /when, format: 'HH:mm')}", model), '14:30');
    assert.equal(fmt('cost: ${formatCurrency(value: ${/n}, currency: "EUR")}', model), 'cost: €1,234.50');
    assert.equal(fmt('\\${/user/name} is literal', model), '${/user/name} is literal');
    assert.equal(fmt('${true} ${false} ${null} ${-1.5e1} ${"q\\"t"}', model), 'true false  -15 q"t');
    assert.equal(fmt('${upper(value: 1)} after', model), ' after');
    assert.equal(fmt('broken ${/user/name', model), '');
    assert.equal(fmt('${name}', model, { scope: '/user' }), 'Ann');
    assert.equal(ev(call('formatString', { value: { '@path': '/tpl' } }), { tpl: 'x=${/x}', x: 3 }), 'x=3');
});

test('@index: only inside a template, with an offset', () => {
    assert.equal(ev(call('@index', {}), {}, { index: 2 }), 2);
    assert.equal(ev(call('@index', { offset: 1 }), {}, { index: 2 }), 3);
    assert.equal(ev(call('@index', {})), undefined);
    assert.equal(fmt('#${@index(offset: 1)}', {}, { index: 0 }), '#1');
    assert.equal(fmt('#${@index()}'), '#');
});

test('checks: required, regex, length, numeric, email', () => {
    const valid = (name, args, model = {}) => /** @type {{ valid: boolean }} */ (ev(call(name, args), model)).valid;
    assert.equal(valid('required', { value: 'x' }), true);
    for (const empty of [null, '', []]) assert.equal(valid('required', { value: empty }), false);
    assert.equal(valid('required', { value: { '@path': '/missing' } }), false);
    assert.equal(valid('required', { value: 0 }), true);
    assert.equal(valid('regex', { value: '1234567890', pattern: '^\\d{10}$' }), true);
    assert.equal(valid('regex', { value: '12345', pattern: '^\\d{10}$' }), false);
    assert.equal(valid('regex', { value: 'xab', pattern: 'ab' }), true);
    assert.equal(valid('regex', { value: 'aaa', pattern: '(a+)+$' }), false);
    assert.equal(valid('regex', { value: 'a'.repeat(4097), pattern: 'a' }), false);
    assert.equal(valid('regex', { value: 'line\n', pattern: '^line$' }), false);
    assert.equal(valid('length', { value: 'abc', min: 2, max: 3 }), true);
    assert.equal(valid('length', { value: 'a', min: 2 }), false);
    assert.equal(valid('length', { value: '😀😀', max: 2 }), true);
    assert.equal(valid('numeric', { value: '12', min: 10, max: 20 }), true);
    assert.equal(valid('numeric', { value: 9, min: 10 }), false);
    assert.equal(valid('numeric', { value: 'abc', min: 0 }), false);
    assert.equal(valid('numeric', { value: '', min: 0 }), false);
    assert.equal(valid('email', { value: 'a.b@example.com' }), true);
    assert.equal(valid('email', { value: 'a@b' }), false);
    assert.deepEqual(ev(call('required', { value: '' })), { valid: false, code: 'REQUIRED' });
});

test('and, or, not take booleans and ValidationResults', () => {
    const req = (path) => call('required', { value: { '@path': path } });
    const model = { a: 'x', b: '' };
    assert.equal(ev(call('and', { values: [req('/a'), true] }), model), true);
    assert.equal(ev(call('and', { values: [req('/a'), req('/b')] }), model), false);
    assert.equal(ev(call('or', { values: [req('/b'), 'true'] }), model), true);
    assert.equal(ev(call('or', { values: [req('/b'), 0] }), model), false);
    assert.equal(ev(call('not', { value: req('/b') }), model), true);
    assert.equal(ev(call('not', { value: 'hello' }), model), true);
});

test('formatNumber, formatCurrency, pluralize use the locale', () => {
    assert.equal(ev(call('formatNumber', { value: 1234.567, decimals: 2 })), '1,234.57');
    assert.equal(ev(call('formatNumber', { value: 1234.5, decimals: 1, grouping: false })), '1234.5');
    assert.equal(ev(call('formatNumber', { value: 1234.5, decimals: 1 }), {}, { locale: 'nl-NL' }), '1.234,5');
    assert.equal(ev(call('formatNumber', { value: 'abc' })), '');
    assert.equal(ev(call('formatNumber', { value: 5 }), {}, { locale: 'not a locale!' }), '5');
    assert.equal(ev(call('formatCurrency', { value: 9.5, currency: 'usd' })), '$9.50');
    assert.equal(ev(call('formatCurrency', { value: 1500, currency: 'EUR', decimals: 0 }), {}, { locale: 'nl-NL' }), '€\u00a01.500');
    assert.equal(ev(call('formatCurrency', { value: 1, currency: 'EURO' })), '1.00 EURO');
    const plural = (n, locale = 'en-US') => ev(call('pluralize', { value: n, zero: 'none', one: 'one item', other: 'many items' }), {}, { locale });
    assert.equal(plural(0), 'none');
    assert.equal(plural(1), 'one item');
    assert.equal(plural(5), 'many items');
    assert.equal(ev(call('pluralize', { value: 3, few: 'few', other: 'other' }), {}, { locale: 'pl-PL' }), 'few');
    assert.equal(ev(call('pluralize', { value: 'x', one: 'one', other: 'other' })), 'other');
});

test('formatDate: TR35 tokens, offsets, invalid dates', () => {
    const d = (value, format, locale) => ev(call('formatDate', { value, format }), {}, locale ? { locale } : {});
    assert.equal(d('2026-02-02T15:17:00Z', 'E MMM d, YYYY h:mm a'), 'Mon Feb 2, 2026 3:17 PM');
    assert.equal(d('2026-01-16T14:30:00+02:00', 'EEEE, d MMMM HH:mm'), 'Friday, 16 January 14:30');
    assert.equal(d('2026-01-06', "dd/MM/yy 'om' H:mm"), '06/01/26 om 0:00');
    assert.equal(d('2026-01-06T09:05:03', 'hh:mm:ss a'), '09:05:03 AM');
    assert.equal(d('2026-03-01', 'd MMMM yyyy', 'nl-NL'), '1 maart 2026');
    assert.equal(d('14:30', 'h:mm a'), '2:30 PM');
    assert.equal(d('2026-02-30', 'yyyy-MM-dd'), '');
    assert.equal(d('not a date', 'yyyy'), '');
    assert.equal(d(Date.UTC(2026, 0, 2), 'yyyy-MM-dd'), '2026-01-02');
    assert.equal(d('2026-01-02T03:04:05Z', 'ISO'), '2026-01-02T03:04:05.000Z');
    assert.equal(d("2026-01-02", "'it''s' d"), "it's 2");
});

test('openUrl runs only on a user gesture and only for http, https and mailto', () => {
    /** @type {string[]} */
    const opened = [];
    const base = { openUrl: (/** @type {string} */ url) => opened.push(url) };
    const button = (url) => ({ functionCall: call('openUrl', { url }) });
    assert.equal(runActionFunction(button('https://example.com/a'), ctx({}, base)), true);
    runActionFunction(button({ '@path': '/link' }), ctx({ link: 'mailto:hi@example.com' }, base));
    runActionFunction(button('javascript:alert(1)'), ctx({}, base));
    runActionFunction(button('data:text/html,x'), ctx({}, base));
    runActionFunction(button('/relative'), ctx({}, base));
    ev(call('openUrl', { url: 'https://example.com/passive' }), {}, base);
    fmt("${openUrl(url:'https://example.com/tpl')}", {}, { ...base, userActivated: true });
    evaluateChecks([{ condition: call('openUrl', { url: 'https://example.com/check' }) }], ctx({}, { ...base, userActivated: true }));
    assert.deepEqual(opened, ['https://example.com/a', 'mailto:hi@example.com']);
    assert.equal(runActionFunction({ event: { name: 'x' } }, ctx({}, base)), false);
});

test('evaluateChecks: failing results with message fallback and severity default', () => {
    const model = { email: '', name: 'x', vr: { valid: false, message: 'From data', severity: 'warning', code: 'C' }, ok: { valid: true } };
    const failing = evaluateChecks([
        { condition: call('required', { value: { '@path': '/email' } }), message: 'Email is required.' },
        { condition: call('required', { value: { '@path': '/name' } }), message: 'never shown' },
        { condition: { '@path': '/vr' }, message: 'fallback' },
        { condition: { '@path': '/ok' } },
        { condition: call('and', { values: [true, false] }), message: 'Both needed.' },
        { condition: call('length', { value: { '@path': '/name' }, min: 3 }) },
        { condition: call('no_such_function', {}), message: 'Broken check fails.' },
    ], ctx(model));
    assert.deepEqual(failing, [
        { valid: false, severity: 'error', code: 'REQUIRED', message: 'Email is required.' },
        { valid: false, severity: 'warning', code: 'C', message: 'From data' },
        { valid: false, message: 'Both needed.', severity: 'error' },
        { valid: false, severity: 'error', code: 'TOO_SHORT' },
        { valid: false, message: 'Broken check fails.', severity: 'error' },
    ]);
    assert.deepEqual(evaluateChecks(undefined, ctx()), []);
});

test('resolveActionEvent resolves the context and userMessage at press time', () => {
    const action = { event: { name: 'submit', userMessage: { '@call': 'formatString', args: { value: 'Sent ${/form/email}' } }, context: {
        email: { '@path': '/form/email' }, fixed: 'id-1', missing: { '@path': '/none' }, '@@kind': 'form', '@drop': 1, when: call('formatDate', { value: '2026-02-02T15:17:00Z', format: 'yyyy' }),
    } } };
    assert.deepEqual(resolveActionEvent(action, ctx({ form: { email: 'a@example.com' } })), {
        name: 'submit', userMessage: 'Sent a@example.com', context: { email: 'a@example.com', fixed: 'id-1', missing: null, '@kind': 'form', when: '2026' },
    });
    assert.equal(resolveActionEvent({ functionCall: call('openUrl', { url: 'https://x.example' }) }, ctx()), null);
    assert.equal(resolveActionEvent({ event: {} }, ctx()), null);
    assert.deepEqual(resolveActionEvent({ event: { name: 'go', context: { i: call('@index', { offset: 1 }) } } }, ctx({}, { index: 4 })), { name: 'go', context: { i: 5 } });
});

test('evaluateAs reads a value as its property kind; toA2uiText converts', () => {
    const model = { n: '42', b: 'true', list: ['a', 1, 'b'], obj: { a: 1 } };
    assert.equal(evaluateAs({ '@path': '/n' }, 'number', ctx(model)), 42);
    assert.equal(evaluateAs({ '@path': '/b' }, 'boolean', ctx(model)), true);
    assert.equal(evaluateAs({ '@path': '/missing' }, 'boolean', ctx(model)), false);
    assert.equal(evaluateAs({ '@path': '/obj' }, 'string', ctx(model)), '{"a":1}');
    assert.deepEqual(evaluateAs({ '@path': '/list' }, 'stringList', ctx(model)), ['a', 'b']);
    assert.equal(evaluateAs('abc', 'number', ctx(model)), undefined);
    assert.equal(toA2uiText(null), '');
    assert.equal(toA2uiText(false), 'false');
});

test('bad input never throws', () => {
    const cyclic = /** @type {Record<string, unknown>} */ ({});
    cyclic.self = cyclic;
    let deep = /** @type {unknown} */ ({ '@path': '/x' });
    for (let i = 0; i < 200; i++) deep = call('not', { value: deep });
    for (const value of [call('formatDate', { value: {}, format: 7 }), call('formatString', {}), { '@call': 42 }, { '@path': 7 }, deep, call('and', { values: 'x' })]) {
        assert.doesNotThrow(() => ev(value, { x: cyclic }));
    }
    assert.equal(ev(deep), undefined);
    assert.doesNotThrow(() => evaluateChecks([null, 1, { condition: deep }], ctx()));
});
