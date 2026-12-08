import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    A2UI_LIMITS, BASIC_CATALOG_ID, applyA2uiMessages, emptyA2uiState, foldA2uiHistory, upgradeV09Message, validateA2uiMessages,
} from './index.mjs';

const CAT = BASIC_CATALOG_ID;
/** @param {string} id @param {object[]} components @param {object} [extra] */
const create = (id, components, extra = {}) => ({ version: '1.0', createSurface: { surfaceId: id, catalogId: CAT, components, ...extra } });
/** @param {string} id @param {object[]} components */
const update = (id, components) => ({ version: '1.0', updateComponents: { surfaceId: id, components } });
const text = (id, value = 'Hi') => ({ id, component: 'Text', text: value });
/** @param {string} id */
const remove = (id) => ({ version: '1.0', deleteSurface: { surfaceId: id } });
/** A conversation that already shows the most surfaces allowed: s0 (oldest) to s29. */
const fullState = () => {
    let state = emptyA2uiState();
    for (let i = 0; i < A2UI_LIMITS.surfacesPerConversation; i++) state = applyA2uiMessages(state, [create(`s${i}`, [text('root')])]);
    return state;
};
/** @param {import('./index.mjs').A2uiState} state */
const liveCount = (state) => state.order.filter((s) => !state.surfaces[s].deleted).length;
/** One surface with a root Column around the given components. */
const surfaceWith = (...components) => [create('s1', [{ id: 'root', component: 'Column', children: components.map((c) => c.id) }, ...components])];
/** @param {unknown} raw @param {object} [opts] */
const errorsOf = (raw, opts) => validateA2uiMessages(raw, opts).errors;
/** @param {unknown} raw @param {object} [opts] */
const firstError = (raw, opts) => {
    const errors = errorsOf(raw, opts);
    assert.ok(errors.length > 0, 'expected an error');
    return errors[0];
};

// Contact form stream of the protocol's "Example Stream", written out as JSONL.
const CONTACT_STREAM = [
    { version: '1.0', createSurface: { surfaceId: 'contact_form_1', catalogId: CAT } },
    update('contact_form_1', [
        { id: 'root', component: 'Card', child: 'form_container' },
        { id: 'form_container', component: 'Column', children: ['header_row', 'email_field', 'phone_field', 'pref_picker', 'divider_1', 'newsletter_checkbox', 'submit_button'], justify: 'start', align: 'stretch' },
        { id: 'header_row', component: 'Row', children: ['header_icon', 'header_text'], align: 'center' },
        { id: 'header_icon', component: 'Icon', name: 'mail' },
        { id: 'header_text', component: 'Text', text: '# Contact Us' },
        { id: 'email_field', component: 'TextField', label: 'Email', value: { '@path': '/contact/email' }, variant: 'shortText', '@checks': [
            { condition: { '@call': 'required', args: { value: { '@path': '/contact/email' } } }, message: 'Email is required.' },
            { condition: { '@call': 'email', args: { value: { '@path': '/contact/email' } } }, message: 'Please enter a valid email address.' },
        ] },
        { id: 'phone_field', component: 'TextField', label: 'Phone', value: { '@path': '/contact/phone' }, '@checks': [
            { condition: { '@call': 'regex', args: { value: { '@path': '/contact/phone' }, pattern: '^\\d{10}$' } }, message: 'Phone number must be 10 digits.' },
        ] },
        { id: 'pref_picker', component: 'ChoicePicker', variant: 'mutuallyExclusive', options: [{ label: 'Email', value: 'email' }, { label: 'Phone', value: 'phone' }], value: { '@path': '/contact/preference' } },
        { id: 'divider_1', component: 'Divider', axis: 'horizontal' },
        { id: 'newsletter_checkbox', component: 'CheckBox', label: 'Subscribe to our newsletter', value: { '@path': '/contact/subscribe' } },
        { id: 'submit_button_label', component: 'Text', text: 'Send Message' },
        { id: 'submit_button', component: 'Button', child: 'submit_button_label', variant: 'primary', action: { event: { name: 'submitContactForm', context: {
            formId: 'contact_form_1',
            rendererTime: { '@call': 'formatDate', args: { value: '2026-02-02T15:17:00Z', format: 'E MMM d, YYYY h:mm a' } },
            isNewsletterSubscribed: { '@path': '/contact/subscribe' },
        } } } },
    ]),
    { version: '1.0', updateDataModel: { surfaceId: 'contact_form_1', path: '/contact', value: { email: 'john.doe@example.com', phone: '1234567890', preference: ['email'], subscribe: true } } },
    { version: '1.0', deleteSurface: { surfaceId: 'contact_form_1' } },
];

test('the protocol\'s contact form stream validates as JSONL and applies', () => {
    const jsonl = CONTACT_STREAM.map((m) => JSON.stringify(m)).join('\n');
    const result = validateA2uiMessages(jsonl);
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
    assert.equal(result.messages.length, 4);
    const shown = applyA2uiMessages(emptyA2uiState(), result.messages.slice(0, 3));
    const surface = shown.surfaces.contact_form_1;
    assert.equal(Object.keys(surface.components).length, 12);
    assert.deepEqual(surface.dataModel, { contact: { email: 'john.doe@example.com', phone: '1234567890', preference: ['email'], subscribe: true } });
    const after = applyA2uiMessages(shown, result.messages.slice(3));
    assert.equal(after.surfaces.contact_form_1.deleted, true);
});

test('input may be an array, one envelope, JSON text or {messages}', () => {
    const one = create('a', [text('root')]);
    assert.equal(validateA2uiMessages(one).ok, true);
    assert.equal(validateA2uiMessages([one]).ok, true);
    assert.equal(validateA2uiMessages(JSON.stringify([one])).ok, true);
    assert.equal(validateA2uiMessages(JSON.stringify(one)).ok, true);
    assert.equal(validateA2uiMessages({ messages: [one] }).ok, true);
    assert.match(firstError('not json').message, /not valid JSON/);
    assert.match(firstError([]).message, /at least one message/);
});

test('the catalogue\'s own examples (a form and a template list) validate', () => {
    const form = create('main', [
        { id: 'root', component: 'Column', children: ['repField', 'valueField'] },
        { id: 'repField', component: 'TextField', label: 'Representative', value: { '@path': '/form/rep' }, placeholder: 'Enter name' },
        { id: 'valueField', component: 'TextField', label: 'Deal Value', value: { '@path': '/form/value' }, variant: 'number',
            '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/form/value' } } }, message: 'Deal value is required.' }] },
    ], { dataModel: { form: { rep: 'John Doe', value: 1500 } } });
    const list = create('list', [
        { id: 'root', component: 'Card', child: 'breedList' },
        { id: 'breedList', component: 'List', children: { path: '/breeds', componentId: 'breedTemplate' }, direction: 'horizontal' },
        { id: 'breedTemplate', component: 'Image', url: { '@path': 'url' } },
    ], { dataModel: { breeds: [{ url: 'https://example.com/poodle.jpg' }] } });
    assert.deepEqual(errorsOf([form, list]), []);
});

test('envelope shape: version, exactly one message key, unsupported messages', () => {
    assert.match(firstError({ createSurface: { surfaceId: 'a', catalogId: CAT } }).path, /^\/0\/version$/);
    assert.match(firstError({ version: '1.0', createSurface: { surfaceId: 'a', catalogId: CAT }, deleteSurface: { surfaceId: 'a' } }).message, /exactly one/);
    assert.match(firstError({ version: '1.0', somethingElse: {} }).message, /exactly one of createSurface/);
    const rpc = firstError({ version: '1.0', callRendererFunction: { functionCallId: 'x', callFunction: { '@call': 'required', catalogId: CAT } } });
    assert.equal(rpc.code, 'UNSUPPORTED');
    assert.equal(firstError({ version: '1.0', agentFunctionResponse: { functionCallId: 'x', value: 1 } }).code, 'UNSUPPORTED');
    assert.match(firstError({ version: 'v0.9', deleteSurface: { surfaceId: 'a' } }).message, /v0\.9/);
});

test('createSurface: surfaceId, catalogue, theme and existing ids', () => {
    assert.match(firstError(create('bad id', [text('root')])).message, /Invalid surfaceId/);
    assert.equal(firstError({ version: '1.0', createSurface: { surfaceId: 'a', catalogId: 'https://example.com/other.json' } }).code, 'UNSUPPORTED');
    assert.match(firstError({ version: '1.0', createSurface: { surfaceId: 'a' } }).message, /needs "catalogId"/);
    assert.match(firstError({ version: '1.0', createSurface: { surfaceId: 'a', catalogId: CAT, theme: { primaryColor: '#f00' } } }).message, /theme is not part/);
    const state = applyA2uiMessages(emptyA2uiState(), [create('taken', [text('root')]), create('gone', [text('root')]), { version: '1.0', deleteSurface: { surfaceId: 'gone' } }]);
    const exists = firstError(create('taken', [text('root')]), { state });
    assert.equal(exists.code, 'INTEGRITY_ERROR');
    assert.equal(exists.path, '/0/createSurface/surfaceId');
    assert.match(firstError(create('gone', [text('root')]), { state }).message, /never reused/);
    assert.match(firstError([create('twice', [text('root')]), create('twice', [text('root')])]).message, /already exists/);
});

test('updates of an unknown or deleted surface are integrity errors; the state of the conversation counts', () => {
    const unknown = firstError(update('nope', [text('root')]));
    assert.equal(unknown.code, 'INTEGRITY_ERROR');
    assert.equal(unknown.surfaceId, 'nope');
    assert.equal(firstError({ version: '1.0', updateDataModel: { surfaceId: 'nope', value: {} } }).code, 'INTEGRITY_ERROR');
    assert.equal(firstError({ version: '1.0', deleteSurface: { surfaceId: 'nope' } }).code, 'INTEGRITY_ERROR');
    const state = foldA2uiHistory([[create('old', [text('root')])], null]);
    assert.equal(validateA2uiMessages(update('old', [text('root', 'Changed')]), { state }).ok, true);
    assert.equal(validateA2uiMessages([{ version: '1.0', deleteSurface: { surfaceId: 'old' } }, update('old', [text('root')])], { state }).errors[0].code, 'INTEGRITY_ERROR');
});

test('a failed createSurface is not reported again by the messages after it', () => {
    const errors = errorsOf([create('a', [{ id: 'root', component: 'Nope' }]), update('a', [text('root')])]);
    assert.equal(errors.length, 2);
    assert.match(errors[1].message, /was not created because its createSurface has errors/);
});

test('component ids: UAX #31, unique per list, root required, references resolve', () => {
    assert.match(firstError(create('s', [text('user-card')])).message, /not valid/);
    assert.match(firstError(create('s', [text('1st')])).message, /not valid/);
    assert.equal(errorsOf(create('s', [text('root'), text('naïve_ok')])).length, 0);
    assert.match(firstError(create('s', [text('root'), text('root')])).message, /appears twice/);
    const noRoot = firstError(create('s', [text('main')]));
    assert.match(noRoot.message, /no component with id "root"/);
    assert.equal(noRoot.path, '/0/createSurface');
    const missing = firstError(create('s', [{ id: 'root', component: 'Column', children: ['a', 'ghost'] }, text('a')]));
    assert.equal(missing.path, '/0/createSurface/components/0/children/1');
    assert.match(missing.message, /"ghost"/);
    // a reference may be satisfied by a later message of the same call
    assert.deepEqual(errorsOf([create('s', [{ id: 'root', component: 'Card', child: 'later' }]), update('s', [text('later')])]), []);
});

test('loops and depth are refused', () => {
    const loop = firstError(create('s', [{ id: 'root', component: 'Card', child: 'a' }, { id: 'a', component: 'Card', child: 'root' }]));
    assert.match(loop.message, /cannot loop/);
    const self = firstError(create('s', [{ id: 'root', component: 'Column', children: { componentId: 'root', path: '/x' } }]));
    assert.match(self.message, /cannot loop/);
    const chain = [];
    for (let i = 0; i <= A2UI_LIMITS.depth; i++) chain.push({ id: i === 0 ? 'root' : `c${i}`, component: 'Card', child: `c${i + 1}` });
    chain.push(text(`c${A2UI_LIMITS.depth + 1}`));
    assert.match(firstError(create('s', chain)).message, /levels deep/);
});

test('a tree that would draw too many components is refused: shared children and nested templates multiply', () => {
    // A doubling chain: 25 components, 2^24 nodes once drawn.
    const doubling = [];
    for (let i = 0; i < A2UI_LIMITS.depth - 1; i++) doubling.push({ id: i === 0 ? 'root' : `c${i}`, component: 'Column', children: [`c${i + 1}`, `c${i + 1}`] });
    doubling.push(text(`c${A2UI_LIMITS.depth - 1}`));
    assert.match(firstError(create('s', doubling)).message, /would draw more than \d+ components/);
    // Templates inside templates on one absolute list: 4 components, 500^3 nodes.
    const xs = Array.from({ length: A2UI_LIMITS.templateItems }, () => 0);
    const nested = [
        { id: 'root', component: 'Column', children: { componentId: 'a', path: '/xs' } },
        { id: 'a', component: 'Column', children: { componentId: 'b', path: '/xs' } },
        { id: 'b', component: 'Column', children: { componentId: 't', path: '/xs' } },
        text('t'),
    ];
    assert.match(firstError(create('s', nested, { dataModel: { xs } })).message, /would draw more than \d+ components/);
    // The same tree is fine while the list is short, and refused once a data model update makes it long.
    const short = create('s', nested, { dataModel: { xs: [0, 0, 0] } });
    assert.deepEqual(errorsOf([short]), []);
    const state = applyA2uiMessages(emptyA2uiState(), [short]);
    const grow = { version: '1.0', updateDataModel: { surfaceId: 's', path: '/xs', value: xs } };
    assert.match(firstError([grow], { state }).message, /would draw more than \d+ components/);
    // A long list of small rows stays allowed.
    const rows = [
        { id: 'root', component: 'Column', children: { componentId: 'row', path: '/items' } },
        { id: 'row', component: 'Row', children: ['name', 'qty'] },
        text('name'), text('qty'),
    ];
    assert.deepEqual(errorsOf([create('s', rows, { dataModel: { items: xs } })]), []);
});

test('unknown components and properties, required properties, enums and kinds', () => {
    assert.match(firstError(surfaceWith({ id: 't', component: 'Table' })).message, /Unknown component "Table"/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Surface' })).message, /reserved/);
    const extra = firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', color: 'red' }));
    assert.equal(extra.path, '/0/createSurface/components/1/color');
    assert.match(extra.message, /no property "color"/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text' })).message, /needs the property "text"/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', variant: 'h1' })).message, /one of caption, body/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 42 })).message, /Expected a string/);
    assert.match(firstError(surfaceWith({ id: 'n', component: 'Slider', max: '10', value: 1 })).message, /literal number/);
    assert.match(firstError(surfaceWith({ id: 'n', component: 'Slider', max: 10, value: 1, steps: 0 })).message, /at least 1/);
    assert.match(firstError(surfaceWith({ id: 'c', component: 'ChoicePicker', options: [{ label: 'A', value: 'a' }], value: 'a' })).message, /array of strings/);
    assert.match(firstError(surfaceWith({ id: 'c', component: 'ChoicePicker', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'a' }], value: [] })).message, /appears twice/);
    assert.match(firstError(surfaceWith({ id: 'c', component: 'CheckBox', label: 'x', value: 'yes' })).message, /true or false/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', checks: [] })).message, /Write "@checks"/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', '@style': {} })).message, /not a component directive/);
});

test('children are ids or a template, never inline', () => {
    assert.match(firstError(surfaceWith({ id: 'r', component: 'Row', children: [{ id: 'x', component: 'Text', text: 'x' }] })).message, /never written inline/);
    assert.match(firstError(surfaceWith({ id: 'r', component: 'Row', children: { componentId: 'x' } })).message, /needs "path"/);
    assert.match(firstError(surfaceWith({ id: 'r', component: 'Row', children: { componentId: 'x', path: '/a', extra: 1 } })).message, /no property "extra"/);
});

test('Tabs, Modal, Icon and media URLs', () => {
    assert.deepEqual(errorsOf(surfaceWith(
        { id: 'tabs', component: 'Tabs', tabs: [{ title: 'One', child: 'one' }] }, text('one'),
        { id: 'modal', component: 'Modal', trigger: 'open', content: 'body' }, { id: 'open', component: 'Button', child: 'open_label', action: { event: { name: 'noop' } } },
        text('open_label'), text('body'),
        { id: 'icon', component: 'Icon', name: 'warning' }, { id: 'icon2', component: 'Icon', name: { svgPath: 'M0 0L10 10Z' } }, { id: 'icon3', component: 'Icon', name: { '@path': '/icon' } },
        { id: 'img', component: 'Image', url: '/api/storage/file/abc.png' }, { id: 'vid', component: 'Video', url: 'https://cdn.example.com/a.mp4', posterUrl: { '@path': '/poster' } },
    )), []);
    assert.match(firstError(surfaceWith({ id: 'tabs', component: 'Tabs', tabs: [] })).message, /1 to/);
    assert.match(firstError(surfaceWith({ id: 'i', component: 'Icon', name: 'rocket' })).message, /Unknown icon/);
    assert.match(firstError(surfaceWith({ id: 'i', component: 'Icon', name: { svgPath: '<script>' } })).message, /path data/);
    for (const url of ['http://example.com/a.png', 'data:image/png;base64,AA', 'javascript:alert(1)', '//evil.example/a.png', 'images/a.png', 'blob:https://x/1']) {
        assert.match(firstError(surfaceWith({ id: 'img', component: 'Image', url })).message, /media URL/, url);
    }
});

test('@checks only on checkable components, with a binding or call as condition', () => {
    const rule = { condition: { '@call': 'required', args: { value: { '@path': '/x' } } } };
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', '@checks': [rule] })).message, /does not take @checks/);
    assert.match(firstError(surfaceWith({ id: 'f', component: 'TextField', label: 'x', value: '', '@checks': [{ condition: true }] })).message, /check condition/);
    assert.match(firstError(surfaceWith({ id: 'f', component: 'TextField', label: 'x', value: '', '@checks': [{ condition: { '@call': 'formatString', args: { value: 'x' } } }] })).message, /returns string/);
    assert.deepEqual(errorsOf(surfaceWith({ id: 'f', component: 'TextField', label: 'x', value: '', '@checks': [{ condition: { '@path': '/valid' } }, rule] })), []);
});

test('@accessibility and @metadata shapes', () => {
    assert.deepEqual(errorsOf(surfaceWith({ id: 't', component: 'Text', text: 'x', '@accessibility': { label: 'L', description: { '@path': '/d' }, live: 'polite', hidden: false }, '@metadata': { extensions: { com_example_tag: 1 } } })), []);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', '@accessibility': { role: 'x' } })).message, /no property "role"/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', '@accessibility': { live: 'loud' } })).message, /polite/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', '@metadata': { extensions: { 'bad-key': 1 } } })).message, /identifier/);
    assert.equal(firstError(surfaceWith({ id: 't', component: 'Text', text: 'x', '@catalogId': 'https://example.com/x' })).code, 'UNSUPPORTED');
});

test('function calls: known functions, arguments, return types', () => {
    const t = (value) => surfaceWith({ id: 't', component: 'Text', text: value });
    assert.match(firstError(t({ '@call': 'upper', args: { value: 'x' } })).message, /Unknown function "upper"/);
    assert.match(firstError(t({ '@call': 'formatNumber', args: { value: 1, digits: 2 } })).message, /no argument "digits"/);
    assert.match(firstError(t({ '@call': 'formatCurrency', args: { value: 1 } })).message, /needs the argument "currency"/);
    assert.match(firstError(t({ '@call': 'required', args: { value: 'x' } })).message, /returns validationResult/);
    assert.match(firstError(t({ '@call': 'formatString', args: { value: 'x' }, extra: 1 })).message, /no property "extra"/);
    assert.equal(firstError(t({ '@call': 'formatString', args: { value: 'x' }, catalogId: 'https://example.com/c' })).code, 'UNSUPPORTED');
    assert.match(firstError(t({ '@path': '/a', '@call': 'x' })).message, /no other keys/);
    assert.match(firstError(t({ '@path': '/a~2b' })).message, /JSON Pointer/);
    const check = (condition) => surfaceWith({ id: 'f', component: 'TextField', label: 'x', value: '', '@checks': [{ condition }] });
    assert.match(firstError(check({ '@call': 'length', args: { value: 'x' } })).message, /needs min or max/);
    assert.match(firstError(check({ '@call': 'length', args: { value: 'x', min: -1 } })).message, /whole number/);
    assert.match(firstError(check({ '@call': 'and', args: { values: [true] } })).message, /2 to/);
    assert.deepEqual(errorsOf(check({ '@call': 'and', args: { values: [{ '@call': 'required', args: { value: { '@path': '/a' } } }, { '@call': 'not', args: { value: { '@path': '/b' } } }] } })), []);
});

test('regex patterns go through the dialect and safety check', () => {
    const check = (pattern) => surfaceWith({ id: 'f', component: 'TextField', label: 'x', value: '', '@checks': [{ condition: { '@call': 'regex', args: { value: 'x', pattern } } }] });
    assert.deepEqual(errorsOf(check('^[a-z]+@[a-z]+\\.com$')), []);
    for (const [pattern, why] of [['(a+)+$', /unbounded/], ['(a|ab)*c', /alternation/], ['\\d+\\s*\\d+', /next to each other/], ['(\\w)\\1', /backreference/], ['(?<=a)b', /lookbehind/], ['\\p{L}', /\\p/], ['x'.repeat(257), /longer than 256/]]) {
        const err = firstError(check(pattern));
        assert.match(err.message, why, pattern);
        assert.equal(err.path, '/0/createSurface/components/1/@checks/0/condition/args/pattern');
    }
    assert.match(firstError(check({ '@path': '/p' })).message, /literal string/);
});

test('formatString templates are read and their calls checked', () => {
    const t = (value) => surfaceWith({ id: 't', component: 'Text', text: { '@call': 'formatString', args: { value } } });
    assert.deepEqual(errorsOf(t("Hi ${/user/name}, #${@index(offset: 1)} on ${formatDate(value:${/when}, format:'d MMM')} \\${literal}")), []);
    assert.match(firstError(t('Hi ${/user/name')).message, /not closed/);
    assert.match(firstError(t('${shout(value: 1)}')).message, /Unknown function "shout" inside the formatString template/);
    assert.match(firstError(t("${openUrl(url:'https://x.example')}")).message, /needs a press/);
    assert.match(firstError(t('${formatNumber(value: 1, digits: 2)}')).message, /no argument "digits"/);
});

test('openUrl only as a Button action.functionCall; action shapes', () => {
    const button = (action) => surfaceWith({ id: 'b', component: 'Button', child: 'l', action }, text('l'));
    assert.deepEqual(errorsOf(button({ functionCall: { '@call': 'openUrl', args: { url: 'https://example.com' } } })), []);
    assert.deepEqual(errorsOf(button({ functionCall: { '@call': 'openUrl', args: { url: { '@call': 'formatString', args: { value: 'https://x.example/${/id}' } } } } })), []);
    assert.match(firstError(button({ functionCall: { '@call': 'openUrl', args: { url: 'javascript:alert(1)' } } })).message, /https/);
    assert.match(firstError(button({ functionCall: { '@call': 'required', args: { value: 1 } } })).message, /can only call openUrl/);
    assert.match(firstError(button({ event: { name: 'go' }, functionCall: {} })).message, /An action is/);
    assert.match(firstError(button({ event: { name: '' } })).message, /non-empty/);
    assert.match(firstError(button({ event: { name: 'go', target: 'x' } })).message, /no property "target"/);
    assert.match(firstError(surfaceWith({ id: 't', component: 'Text', text: { '@call': 'openUrl', args: { url: 'https://x.example' } } })).message, /needs a press/);
    const passiveCheck = surfaceWith({ id: 'f', component: 'TextField', label: 'x', value: '', '@checks': [{ condition: { '@call': 'not', args: { value: { '@call': 'openUrl', args: { url: 'https://x.example' } } } } }] });
    assert.match(firstError(passiveCheck).message, /needs a press/);
});

test('single-@ keys are reserved in dynamic objects; @@ escapes them', () => {
    const button = (context) => surfaceWith({ id: 'b', component: 'Button', child: 'l', action: { event: { name: 'go', context } } }, text('l'));
    assert.deepEqual(errorsOf(button({ plain: { path: '/not/a/binding', call: 'x' }, '@@type': 'Person', nested: { '@@id': 1, live: { '@path': '/a' } } })), []);
    const err = firstError(button({ nested: { '@type': 'Person' } }));
    assert.equal(err.path, '/0/createSurface/components/1/action/event/context/nested/@type');
    assert.match(err.message, /reserved/);
    assert.match(firstError(button({ '@': 1 })).message, /reserved/);
    assert.match(firstError(button({ deep: [{ '@call': 'nope' }] })).message, /Unknown function/);
});

test('updateDataModel: path and value', () => {
    const base = create('s', [text('root')]);
    assert.deepEqual(errorsOf([base, { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a/b', value: 1 } }, { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a', value: null } }]), []);
    assert.match(firstError([base, { version: '1.0', updateDataModel: { surfaceId: 's', path: '/a' } }]).message, /needs "value"/);
    assert.match(firstError([base, { version: '1.0', updateDataModel: { surfaceId: 's', path: 'a', value: 1 } }]).message, /JSON Pointer/);
    assert.match(firstError([base, { version: '1.0', updateDataModel: { surfaceId: 's', value: [1] } }]).message, /JSON object/);
});

test('limits: messages, components, surfaces, strings, data model', () => {
    const many = Array.from({ length: A2UI_LIMITS.messagesPerCall + 1 }, (_, i) => create(`s${i}`, [text('root')]));
    assert.match(firstError(many).message, /at most 40 messages/);
    const big = [{ id: 'root', component: 'Column', children: Array.from({ length: A2UI_LIMITS.componentsPerSurface }, (_, i) => `t${i}`) }];
    for (let i = 0; i < A2UI_LIMITS.componentsPerSurface; i++) big.push(text(`t${i}`));
    assert.match(firstError(create('s', big)).message, /At most 300 components per surface; this list has 301/);
    const half = big.slice(0, 200);
    half[0] = { id: 'root', component: 'Column', children: [] };
    const rest = big.slice(200);
    const grown = firstError([create('s', half), update('s', rest)]);
    assert.match(grown.message, /would hold 301 components/);
    assert.equal(grown.path, '/1/updateComponents');
    assert.match(firstError(create('one_more', [text('root')]), { state: fullState() }).message, /most allowed/);
    const long = firstError(create('s', [text('root', 'x'.repeat(A2UI_LIMITS.stringLength + 1))]));
    assert.equal(long.path, '/0/createSurface/components/0/text');
    assert.match(firstError(create('s', [text('root')], { dataModel: { blob: Array.from({ length: 40 }, () => 'y'.repeat(3000)) } })).message, /bytes/);
    assert.match(firstError(create('x'.repeat(65), [text('root')])).message, /Invalid surfaceId/);
});

test('at the surface cap the error names the oldest surfaces and the deleteSurface that frees one', () => {
    const state = fullState();
    const err = firstError(create('one_more', [text('root')]), { state });
    assert.equal(err.path, '/0/createSurface/surfaceId');
    assert.match(err.message, /already shows 30 surfaces/);
    assert.ok(err.message.includes('{"version":"1.0","deleteSurface":{"surfaceId":"s0"}}'), err.message);
    assert.ok(err.message.includes('deleteSurface("s0")'), err.message);
    assert.ok(err.message.includes('"s0", "s1", "s2", "s3", "s4"'), err.message);
    // Following the error works: the delete first, then the new surface, in one call.
    const freed = validateA2uiMessages([remove('s0'), create('one_more', [text('root')])], { state });
    assert.deepEqual(freed.errors, []);
    assert.deepEqual(freed.retired, []);
});

test('retireOldest: at the cap the oldest surface is deleted before the new one, and reported', () => {
    const state = fullState();
    const result = validateA2uiMessages([create('one_more', [text('root')])], { state, retireOldest: true });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.retired, ['s0']);
    assert.deepEqual(result.messages.map((m) => m.deleteSurface?.surfaceId ?? m.createSurface?.surfaceId), ['s0', 'one_more']);
    assert.ok(result.messages[0].deleteSurface);
    const after = applyA2uiMessages(state, result.messages);
    assert.equal(liveCount(after), A2UI_LIMITS.surfacesPerConversation);
    assert.equal(after.surfaces.s0.deleted, true);
    // Two new surfaces in one call retire the two oldest.
    const two = validateA2uiMessages([create('a', [text('root')]), create('b', [text('root')])], { state, retireOldest: true });
    assert.deepEqual(two.retired, ['s0', 's1']);
    assert.deepEqual(two.messages.map((m) => m.deleteSurface?.surfaceId ?? m.createSurface?.surfaceId), ['s0', 'a', 's1', 'b']);
});

test('retireOldest never retires a surface the call itself names, and does nothing below the cap', () => {
    const state = fullState();
    const result = validateA2uiMessages([update('s0', [text('root', 'Changed')]), create('one_more', [text('root')])], { state, retireOldest: true });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.retired, ['s1']);
    // A call that deletes one itself needs no retirement.
    const own = validateA2uiMessages([remove('s5'), create('one_more', [text('root')])], { state, retireOldest: true });
    assert.deepEqual(own.retired, []);
    assert.equal(own.messages.length, 2);
    const roomy = validateA2uiMessages([create('first', [text('root')])], { retireOldest: true });
    assert.deepEqual(roomy.retired, []);
    assert.equal(roomy.messages.length, 1);
    // A call that fails retires nothing.
    const bad = validateA2uiMessages([create('one_more', [{ id: 'root', component: 'Nope' }])], { state, retireOldest: true });
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.retired, []);
    assert.deepEqual(bad.messages, []);
});

test('errors are capped so the AI gets a short list', () => {
    const bad = Array.from({ length: 40 }, (_, i) => text(`t-${i}`));
    assert.equal(errorsOf(create('s', bad)).length, 25);
});

test('v0.9 envelopes are upgraded with allowV09 and refused without', () => {
    const v09 = [
        { version: 'v0.9', createSurface: { surfaceId: 'old', catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json', theme: { primaryColor: '#00f' } } },
        { version: 'v0.9', updateComponents: { surfaceId: 'old', components: [
            { id: 'root', component: 'Column', children: ['title', 'name', 'list'] },
            { id: 'title', component: 'Text', text: 'Welcome', variant: 'h2' },
            { id: 'name', component: 'TextField', label: 'Name', value: { path: '/name' }, validationRegexp: '^[A-Z]', checks: [{ condition: { call: 'required', args: { value: { path: '/name' } }, returnType: 'boolean' }, message: 'Required' }], accessibility: { label: 'Your name' } },
            { id: 'list', component: 'List', children: { componentId: 'row', path: '/rows' }, listStyle: 'plain' },
            { id: 'row', component: 'Text', text: { path: 'label' } },
        ] } },
        { version: 'v0.9', updateDataModel: { surfaceId: 'old', path: '/name' } },
    ];
    assert.equal(validateA2uiMessages(v09).ok, false);
    const result = validateA2uiMessages(v09, { allowV09: true });
    assert.deepEqual(result.errors, []);
    const [created, updated, data] = result.messages;
    assert.equal(created.createSurface?.catalogId, CAT);
    assert.equal('theme' in (created.createSurface || {}), false);
    const comps = updated.updateComponents?.components || [];
    assert.equal(comps[1].text, '## Welcome');
    assert.equal(comps[1].variant, undefined);
    assert.deepEqual(comps[2].value, { '@path': '/name' });
    assert.deepEqual(comps[2]['@accessibility'], { label: 'Your name' });
    assert.deepEqual(comps[2]['@checks'], [
        { condition: { '@call': 'required', args: { value: { '@path': '/name' } } }, message: 'Required' },
        { condition: { '@call': 'regex', args: { value: { '@path': '/name' }, pattern: '^[A-Z]' } } },
    ]);
    assert.deepEqual(comps[3].children, { componentId: 'row', path: '/rows' });
    assert.equal(comps[3].listStyle, undefined);
    assert.deepEqual(comps[4].text, { '@path': 'label' });
    assert.equal(data.updateDataModel?.value, null);
});

test('upgradeV09Message: headings from bindings, escapes, unknown versions', () => {
    const msg = upgradeV09Message({ version: 'v0.9.1', updateComponents: { surfaceId: 's', components: [
        { id: 't', component: 'Text', text: { path: '/title' }, variant: 'h1' },
        { id: 'b', component: 'Button', child: 't', action: { event: { name: 'go', context: { '@type': 'x', v: { path: '/v' } } } } },
    ] } });
    const comps = msg?.updateComponents?.components || [];
    assert.deepEqual(comps[0].text, { '@call': 'formatString', args: { value: '# ${/title}' } });
    assert.deepEqual(comps[1].action, { event: { name: 'go', context: { '@@type': 'x', v: { '@path': '/v' } } } });
    assert.equal(upgradeV09Message({ version: 'v0.8', deleteSurface: { surfaceId: 's' } }), null);
    assert.equal(upgradeV09Message({ version: 'v0.9', callFunction: { call: 'x' } }), null);
    assert.deepEqual(upgradeV09Message({ version: '1.0', deleteSurface: { surfaceId: 's' } }), { version: '1.0', deleteSurface: { surfaceId: 's' } });
});

test('a valid call returns copies, not the objects it was given', () => {
    const input = create('s', [text('root')]);
    const result = validateA2uiMessages([input]);
    assert.notEqual(result.messages[0], input);
    assert.deepEqual(result.messages[0], input);
});
