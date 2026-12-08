import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    A2UI_ICON_NAMES, A2UI_LIMITS, A2UI_MIME_TYPE, BASIC_CATALOG_ID, BASIC_COMPONENTS, BASIC_FUNCTIONS, a2uiActionModelText,
    a2uiCatalogPrompt, a2uiComponentReferences, a2uiFromMcpResult, applyA2uiMessages, checkA2uiRegex, emptyA2uiState, foldA2uiHistory,
    getPointer, isAllowedA2uiMediaUrl, isJsonPointer, resolvePath, sanitizeA2uiAction, setPointer, validateA2uiMessages,
} from './index.mjs';
import { parseTemplate } from './expression.mjs';

const CAT = BASIC_CATALOG_ID;

test('JSON Pointers: syntax, resolution, reads', () => {
    for (const p of ['', '/', '/a', '/a/0', '/a~1b/~0c']) assert.equal(isJsonPointer(p), true, p);
    for (const p of ['a', '/a~2', '/~', 5]) assert.equal(isJsonPointer(p), false, String(p));
    assert.equal(resolvePath('/x', '/items/0'), '/x');
    assert.equal(resolvePath('name', '/items/0'), '/items/0/name');
    assert.equal(resolvePath('name', ''), '/name');
    assert.equal(resolvePath('/', '/items/0'), '');
    assert.equal(resolvePath('', '/items/2'), '/items/2');
    const model = { items: [{ name: 'a' }], 'x/y': 1 };
    assert.equal(getPointer(model, '/items/0/name'), 'a');
    assert.equal(getPointer(model, '/items/01'), undefined);
    assert.equal(getPointer(model, '/items/0/name/length'), undefined);
    assert.equal(getPointer(model, '/x~1y'), 1);
    assert.equal(getPointer(model, '/constructor'), undefined);
});

test('setPointer is immutable, creates intermediates and deletes on null', () => {
    const model = { a: { b: 1, keep: true }, list: [1, 2, 3], other: { untouched: true } };
    const set = setPointer(model, '/a/b', 2);
    assert.deepEqual(model.a, { b: 1, keep: true });
    assert.deepEqual(set.a, { b: 2, keep: true });
    assert.equal(set.other, model.other);
    assert.deepEqual(setPointer({}, '/x/y/z', 'deep'), { x: { y: { z: 'deep' } } });
    assert.deepEqual(setPointer(model, '/a/b', null).a, { keep: true });
    assert.deepEqual(setPointer(model, '/list/1', null).list, [1, 3]);
    assert.deepEqual(setPointer(model, '/list/-', 4).list, [1, 2, 3, 4]);
    assert.deepEqual(setPointer(model, '/list/9', 4).list, [1, 2, 3]);
    assert.equal(setPointer(model, '/missing/deeper', null), model);
    assert.deepEqual(setPointer(model, '', { fresh: 1 }), { fresh: 1 });
    assert.deepEqual(setPointer(model, '/', null), {});
    const polluted = setPointer({}, '/__proto__/polluted', 1);
    assert.deepEqual(polluted, {});
    assert.equal(/** @type {Record<string, unknown>} */ ({}).polluted, undefined);
});

test('the reducer: create applies dataModel then components, updates replace, delete keeps the id', () => {
    const create = { version: '1.0', createSurface: { surfaceId: 's', catalogId: CAT, sendDataModel: true, dataModel: { n: 1 }, components: [{ id: 'root', component: 'Text', text: 'a' }] } };
    const s0 = emptyA2uiState();
    const s1 = applyA2uiMessages(s0, [create]);
    assert.deepEqual(s0, { surfaces: {}, order: [] });
    assert.deepEqual(s1.surfaces.s, { surfaceId: 's', catalogId: CAT, sendDataModel: true, components: { root: { id: 'root', component: 'Text', text: 'a' } }, dataModel: { n: 1 }, deleted: false });
    const s2 = applyA2uiMessages(s1, [
        { version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Text', text: 'b', variant: 'caption' }] } },
        { version: '1.0', updateDataModel: { surfaceId: 's', path: '/m', value: 2 } },
        { version: '1.0', updateDataModel: { surfaceId: 's', path: '/n', value: null } },
    ]);
    assert.deepEqual(s2.surfaces.s.components.root, { id: 'root', component: 'Text', text: 'b', variant: 'caption' });
    assert.deepEqual(s2.surfaces.s.dataModel, { m: 2 });
    assert.equal(s1.surfaces.s.components.root.text, 'a');
    const s3 = applyA2uiMessages(s2, [{ version: '1.0', updateDataModel: { surfaceId: 's', value: { all: 'new' } } }]);
    assert.deepEqual(s3.surfaces.s.dataModel, { all: 'new' });
    const s4 = applyA2uiMessages(s3, [{ version: '1.0', deleteSurface: { surfaceId: 's' } }, create, { version: '1.0', updateDataModel: { surfaceId: 's', value: { x: 1 } } }]);
    assert.equal(s4.surfaces.s.deleted, true);
    assert.deepEqual(s4.surfaces.s.components, {});
    assert.deepEqual(s4.order, ['s']);
    assert.equal(applyA2uiMessages(s4, [null, 7, { version: '1.0', updateComponents: { surfaceId: 'nope', components: [] } }]), s4);
});

test('foldA2uiHistory replays the lists of a conversation in order', () => {
    const a = { version: '1.0', createSurface: { surfaceId: 'a', catalogId: CAT } };
    const b = { version: '1.0', createSurface: { surfaceId: 'b', catalogId: CAT } };
    const state = foldA2uiHistory([[a], undefined, [], [b, { version: '1.0', deleteSurface: { surfaceId: 'a' } }]]);
    assert.deepEqual(state.order, ['a', 'b']);
    assert.equal(state.surfaces.a.deleted, true);
    assert.equal(state.surfaces.b.deleted, false);
});

test('regex dialect: the protocol\'s accepted and rejected examples', () => {
    for (const p of ['^[a-z]+@[a-z]+\\.com$', '^(?=.*\\d).{8,}$', '\\w+\\s+\\w+', '^\\d{10}$', '[a-z-]+', '(?:ab)?c{2,3}', '\\u{1F600}', '[^\\s]', 'a|b', '(?!x)y', '\\b\\.\\$', 'a+?b']) {
        assert.equal(checkA2uiRegex(p), null, p);
    }
    for (const p of ['(a+)+$', '(a|ab)*c', '\\d+\\s*\\d+', '(\\w)\\1', '\\k<n>', '(?<=a)b', '(?<!a)b', '(?<n>a)', '\\p{L}', '\\P{L}', '(?i)a', '\\cA', '\\01', '\\q',
        'a{', '(a', 'a)', '[a', '[]', '*a', 'a**', '[z-a]', '\\x4', 'a{3,1}', 'x'.repeat(A2UI_LIMITS.regexLength + 1), 5]) {
        assert.equal(typeof checkA2uiRegex(p), 'string', String(p));
    }
    assert.equal(checkA2uiRegex('(a{1,1000})?'), null);
    assert.match(String(checkA2uiRegex('(?:a*)*')), /unbounded/);
    assert.match(String(checkA2uiRegex('(?:x|y|xz)+')), /alternation/);
    assert.match(String(checkA2uiRegex('a*(?:b)?a*')), /next to each other/);
});

test('formatString template parser', () => {
    assert.deepEqual(parseTemplate('plain').parts, ['plain']);
    assert.deepEqual(parseTemplate('a ${/x} b').parts, ['a ', { '@path': '/x' }, ' b']);
    assert.deepEqual(parseTemplate("${f(a: 'x}', b: ${/y}, c: 2, d: true)}").parts, [{ '@call': 'f', args: { a: 'x}', b: { '@path': '/y' }, c: 2, d: true } }]);
    assert.deepEqual(parseTemplate('${@index()}').parts, [{ '@call': '@index', args: {} }]);
    assert.deepEqual(parseTemplate('\\${x}').parts, ['${x}']);
    for (const bad of ['${', "${f(a 1)}", '${f(1)}', "${'open}", '${@index}', '${/a b}', '${1.2.3}']) {
        assert.equal(typeof parseTemplate(bad).error, 'string', bad);
    }
});

test('media URLs: https or /api/ paths only', () => {
    for (const url of ['https://example.com/a.png', ' https://cdn.example.com/x?y=1 ', '/api/storage/file/abc', '/api/web-images/t0k3n']) assert.equal(isAllowedA2uiMediaUrl(url), true, url);
    for (const url of ['http://example.com/a.png', 'HTTP://x', 'https:host', 'https:///x', 'https://user:pw@example.com/a', '//evil.example/a', '/\\evil.example', '\\\\evil', 'data:image/png;base64,AA',
        'javascript:alert(1)', 'blob:https://x/1', 'file:///etc/passwd', 'images/a.png', '/static/a.png', '/api/../admin', '/api/%2e%2e/x', 'ht\ttps://x', 'https://ex ample.com', '', null, 42]) {
        assert.equal(isAllowedA2uiMediaUrl(url), false, String(url));
    }
});

test('sanitizeA2uiAction keeps the allowed shape only', () => {
    const raw = {
        name: ' submit ', surfaceId: 'form_1', sourceComponentId: 'send', timestamp: '2026-06-02T08:57:23Z', userMessage: 'Sent',
        context: { email: 'a@example.com', n: Infinity, f: () => 1, nested: JSON.parse('{"__proto__": {"bad": 1}, "ok": [1, "x"]}') }, dataModel: { form: { email: 'a@example.com' } }, extra: 'dropped',
    };
    const action = sanitizeA2uiAction(raw);
    assert.deepEqual(action, {
        name: 'submit', surfaceId: 'form_1', sourceComponentId: 'send', timestamp: '2026-06-02T08:57:23Z', userMessage: 'Sent',
        context: { email: 'a@example.com', n: null, nested: { ok: [1, 'x'] } }, dataModel: { form: { email: 'a@example.com' } },
    });
    const wrapped = sanitizeA2uiAction({ version: '1.0', action: { name: 'go', surfaceId: 's', sourceComponentId: 'b', timestamp: 'nonsense', context: 'x' } });
    assert.equal(wrapped?.name, 'go');
    assert.deepEqual(wrapped?.context, {});
    assert.ok(!Number.isNaN(Date.parse(String(wrapped?.timestamp))));
    assert.equal(sanitizeA2uiAction({ ...raw, name: '' }), null);
    assert.equal(sanitizeA2uiAction({ ...raw, name: 'x'.repeat(65) }), null);
    assert.equal(sanitizeA2uiAction({ ...raw, surfaceId: 'bad id' }), null);
    assert.equal(sanitizeA2uiAction({ ...raw, sourceComponentId: 'bad-id' }), null);
    assert.equal(sanitizeA2uiAction({ ...raw, context: { big: Array.from({ length: 10 }, () => 'z'.repeat(3000)) } }), null);
    assert.equal(sanitizeA2uiAction('nope'), null);
    const capped = sanitizeA2uiAction({ ...raw, userMessage: 'u'.repeat(5000), dataModel: undefined });
    assert.equal(capped?.userMessage?.length, A2UI_LIMITS.stringLength);
});

test('a2uiActionModelText: a readable line, the action envelope and the data model metadata', () => {
    const action = { name: 'submit', surfaceId: 'form_1', sourceComponentId: 'send', timestamp: '2026-06-02T08:57:23Z', userMessage: 'Sent\nthe form', context: { a: 1 }, dataModel: { form: { a: 1 } } };
    const lines = a2uiActionModelText(action).split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[0], /surface "form_1", component "send"\): "Sent the form"\.$/);
    assert.deepEqual(JSON.parse(lines[1]), { version: '1.0', action: { name: 'submit', surfaceId: 'form_1', sourceComponentId: 'send', timestamp: '2026-06-02T08:57:23Z', userMessage: 'Sent\nthe form', context: { a: 1 } } });
    assert.deepEqual(JSON.parse(lines[2]), { a2uiRendererDataModel: { version: '1.0', surfaces: { form_1: { form: { a: 1 } } } } });
    const plain = a2uiActionModelText({ name: 'go', surfaceId: 's', sourceComponentId: 'b', timestamp: 't', context: {} }).split('\n');
    assert.equal(plain.length, 2);
    assert.match(plain[0], /the action "go"/);
});

test('a2uiFromMcpResult reads embedded A2UI resources and the a2ui:// template uri', () => {
    const msg = { version: '1.0', updateDataModel: { surfaceId: 'recipe-card', value: { title: 'Soup' } } };
    const result = {
        content: [
            { type: 'text', text: 'Generated recipe: Soup' },
            { type: 'resource', resource: { uri: 'a2ui://recipe-card/data', mimeType: A2UI_MIME_TYPE, text: JSON.stringify([msg]) } },
            { type: 'resource', resource: { uri: 'a2ui://x', mimeType: 'application/json+a2ui', text: `${JSON.stringify(msg)}\n${JSON.stringify(msg)}` } },
            { type: 'resource', resource: { uri: 'file:///x', mimeType: 'application/json', text: JSON.stringify(msg) } },
            { type: 'resource', resource: { mimeType: A2UI_MIME_TYPE, text: 'not json' } },
            { type: 'resource', resource: { mimeType: A2UI_MIME_TYPE, blob: 'AAAA' } },
        ],
        _meta: { ui: { resourceUri: 'a2ui://recipe-card', mimeType: A2UI_MIME_TYPE } },
    };
    assert.deepEqual(a2uiFromMcpResult(result), { messages: [msg, msg, msg], resourceUri: 'a2ui://recipe-card' });
    assert.equal(a2uiFromMcpResult({ content: [], _meta: { ui: { resourceUri: 'ui://app/page' } } }).resourceUri, null);
    assert.deepEqual(a2uiFromMcpResult(null), { messages: [], resourceUri: null });
    const many = { content: [{ type: 'resource', resource: { mimeType: A2UI_MIME_TYPE, text: JSON.stringify(Array.from({ length: 100 }, () => msg)) } }] };
    const extracted = a2uiFromMcpResult(many).messages;
    assert.equal(extracted.length, A2UI_LIMITS.messagesPerCall + 1);
    assert.equal(validateA2uiMessages(extracted).ok, false);
});

test('the catalogue is complete and the prompt stays compact', () => {
    assert.deepEqual(Object.keys(BASIC_COMPONENTS), ['Text', 'Image', 'Icon', 'Video', 'AudioPlayer', 'Row', 'Column', 'List', 'Card', 'Tabs', 'Modal', 'Divider', 'Button', 'TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput']);
    assert.deepEqual(Object.keys(BASIC_FUNCTIONS), ['required', 'regex', 'length', 'numeric', 'email', 'formatString', 'formatNumber', 'formatCurrency', 'formatDate', 'pluralize', 'calculate', 'openUrl', 'and', 'or', 'not', '@index']);
    assert.equal(A2UI_ICON_NAMES.length, 59);
    assert.deepEqual(Object.keys(BASIC_COMPONENTS).filter((n) => BASIC_COMPONENTS[n].input), ['TextField', 'CheckBox', 'ChoicePicker', 'Slider', 'DateTimeInput']);
    assert.equal(BASIC_FUNCTIONS.openUrl.requiresUserActivation, true);
    const prompt = a2uiCatalogPrompt();
    assert.ok(prompt.length <= 6000, `prompt is ${prompt.length} characters`);
    for (const name of [...Object.keys(BASIC_COMPONENTS), ...Object.keys(BASIC_FUNCTIONS), '/api/storage/file/']) assert.ok(prompt.includes(name), name);
    // both examples in the prompt validate
    const examples = prompt.split('\n').filter((line) => line.startsWith('[{"version"'));
    assert.equal(examples.length, 2);
    for (const example of examples) assert.deepEqual(validateA2uiMessages(example).errors, []);
});

test('a2uiComponentReferences lists the ids a component points at', () => {
    assert.deepEqual(a2uiComponentReferences({ id: 't', component: 'Tabs', tabs: [{ title: 'A', child: 'a' }, { title: 'B', child: 'b' }] }).map((r) => r.id), ['a', 'b']);
    assert.deepEqual(a2uiComponentReferences({ id: 'm', component: 'Modal', trigger: 'open', content: 'body' }), [{ id: 'open', suffix: '/trigger' }, { id: 'body', suffix: '/content' }]);
    assert.deepEqual(a2uiComponentReferences({ id: 'l', component: 'List', children: { componentId: 'row', path: '/rows' } }), [{ id: 'row', suffix: '/children/componentId' }]);
    assert.deepEqual(a2uiComponentReferences({ id: 'x', component: 'Unknown' }), []);
});
