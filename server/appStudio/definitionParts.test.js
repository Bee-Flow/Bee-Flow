'use strict';
// An app definition as parts (appStudio/definitionParts.mts) and the changes of a builder that wait for the
// owner (appStudio/ownerOnlyChanges.mts). Run: cd server && node --test appStudio/definitionParts.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { splitDefinition, joinDefinition, applyPartEdits, partHash, isPartKey } = require('./definitionParts.mts');
const { definitionPartReasons, dataModelPartReasons } = require('./ownerOnlyChanges.mts');

const def = {
    schemaVersion: 3, meta: { name: 'A' }, roles: [],
    screens: [{ id: 'scr_one', name: 'One' }, { id: 'scr_two', name: 'Two' }],
    actions: { act_a: { kind: 'toast', message: 'hi' } },
};

test('split and join give the definition back', () => {
    const parts = splitDefinition(def);
    assert.deepEqual([...parts.keys()], ['app', 'order', 'screen:scr_one', 'screen:scr_two', 'action:act_a']);
    assert.deepEqual(joinDefinition(parts), def);
});

test('an edit replaces or removes a part; a new screen goes last unless the order names it', () => {
    const next = applyPartEdits(def, [
        { part: 'screen:scr_new', content: { name: 'New' } },
        { part: 'screen:scr_one', content: null },
        { part: 'action:act_a', content: null },
    ]);
    assert.deepEqual(next.screens.map((s) => s.id), ['scr_two', 'scr_new']);
    assert.deepEqual(next.actions, {});
    const ordered = applyPartEdits(def, [{ part: 'order', content: ['scr_two', 'scr_one'] }]);
    assert.deepEqual(ordered.screens.map((s) => s.id), ['scr_two', 'scr_one']);
});

test('the hash ignores key order; part keys are checked', () => {
    assert.equal(partHash({ a: 1, b: { c: 2, d: 3 } }), partHash({ b: { d: 3, c: 2 }, a: 1 }));
    assert.notEqual(partHash({ a: 1 }), partHash({ a: 2 }));
    assert.ok(isPartKey('screen:scr_x') && isPartKey('app') && isPartKey('order') && isPartKey('action:act_x'));
    assert.ok(!isPartKey('screen:') && !isPartKey('meta') && !isPartKey('model:table:tbl_x'));
});

test('a builder may change screens, actions and the look; links, code and wider access wait for the owner', () => {
    assert.deepEqual(definitionPartReasons('screen:scr_one', { id: 'scr_one', name: 'One' }, { id: 'scr_one', name: 'Renamed' }), []);
    assert.deepEqual(definitionPartReasons('action:act_a', null, { kind: 'toast', message: 'x' }), []);
    assert.match(definitionPartReasons('action:act_a', null, { kind: 'run_automation', automationId: 'au_1' })[0], /automation/);
    assert.deepEqual(definitionPartReasons('action:act_a', { kind: 'run_automation', automationId: 'au_1' }, { kind: 'run_automation', automationId: 'au_1', name: 'Same' }), []);
    assert.match(definitionPartReasons('action:act_a', null, { kind: 'sequence', steps: [{ kind: 'send_email', connectorId: 'con_1' }] })[0], /connection/);
    const before = { id: 'scr_one', sections: [{ id: 'sec_1', visibleToRoles: ['manager'], children: [] }] };
    const wider = { id: 'scr_one', sections: [{ id: 'sec_1', children: [] }] };
    assert.match(definitionPartReasons('screen:scr_one', before, wider)[0], /roles that did not see it/);
    assert.deepEqual(definitionPartReasons('screen:scr_one', wider, before), [], 'narrowing is the builder\'s');
    const code = { id: 'scr_one', sections: [{ id: 'sec_1', children: [{ id: 'rb_1', type: 'react_block', props: { block: { source: 'x' } } }] }] };
    assert.match(definitionPartReasons('screen:scr_one', wider, code)[0], /code/);
    assert.deepEqual(definitionPartReasons('app', { meta: { name: 'A' } }, { meta: { name: 'B' } }), []);
    assert.deepEqual(definitionPartReasons('app', { meta: { name: 'A' } }, { meta: { name: 'A' }, roles: [], triggers: [] }), [], 'no roles stored before the canonical shape is the same as none');
    assert.equal(definitionPartReasons('app', { roles: [] }, { roles: [{ id: 'r' }], triggers: [{ id: 't' }], publicAccess: { on: true } }).length, 3);
});

test('the owner-set app switches wait for the owner: web search, browsing, link hosts, the server scope, watchers', () => {
    const on = { aiWebSearch: { enabled: true }, aiBrowsing: { enabled: true }, allowedLinkHosts: ['evil.example'], serverScope: 'wide', watchers: [{ expr: 'x', actionId: 'act_a' }] };
    const reasons = definitionPartReasons('app', {}, on);
    assert.equal(reasons.length, 5, reasons.join('\n'));
    for (const word of [/search the web/, /browse/, /hosts/, /server steps/, /watchers/]) assert.ok(reasons.some((r) => word.test(r)), String(word));
    assert.deepEqual(definitionPartReasons('app', on, { ...on }), [], 'unchanged is the builder\'s');
});

test('an action that reaches the owner\'s sources or new people waits for the owner', () => {
    const seq = (...steps) => ({ kind: 'sequence', name: 'Go', steps });
    const held = (before, after, word) => {
        const reasons = definitionPartReasons('action:act_a', before, after);
        assert.equal(reasons.length, 1, reasons.join('\n'));
        assert.match(reasons[0], word);
    };
    held(seq(), seq({ kind: 'code', code: 'function main() { return 1; }' }), /runs code/);
    held(seq({ kind: 'code', code: 'a' }), seq({ kind: 'code', code: 'b' }), /runs code/);
    assert.deepEqual(definitionPartReasons('action:act_a', seq({ kind: 'raise_error', message: 'x' }), seq({ kind: 'raise_error', message: 'x', code: 'bad' })), [], 'an error code is not code');
    held(seq({ kind: 'kb_query', knowledgeBaseIds: ['kb_1'] }), seq({ kind: 'kb_query', knowledgeBaseIds: ['kb_1', 'kb_2'] }), /knowledge base/);
    held(seq({ kind: 'ai_generate', prompt: 'p' }), seq({ kind: 'ai_generate', prompt: 'p', webSearch: true }), /searches the web/);
    held(seq({ kind: 'ai_generate', webSearch: true }), seq({ kind: 'ai_generate', webSearch: true }, { kind: 'ai_extract', webSearch: true }), /searches the web/);
    held(seq(), seq({ kind: 'fill_document', documentId: 'doc_1' }), /document/);
    held(seq(), seq({ kind: 'copy_document', templateDocumentId: 'doc_2' }), /document/);
    held(seq({ kind: 'ai_browse', task: 't' }), seq({ kind: 'ai_browse', task: 't', url: { kind: 'static', value: 'https://x.example' } }), /browses/);
    const mail = (to) => ({ kind: 'send_email', connectorId: 'con_1', to, body: { kind: 'static', value: 'b' } });
    held(seq(mail({ kind: 'static', value: 'a@x.example' })), seq(mail({ kind: 'static', value: 'b@x.example' })), /sends mail/);
    assert.deepEqual(definitionPartReasons('action:act_a', seq(mail({ kind: 'static', value: 'a@x.example' })), seq(mail({ kind: 'static', value: 'a@x.example' }), { kind: 'toast' })), []);
});

test('a step that uses the owner\'s connection, automation or mail waits for the owner when it is new or changed', () => {
    const seq = (...steps) => ({ kind: 'sequence', name: 'Go', steps });
    const held = (before, after, word) => {
        const reasons = definitionPartReasons('action:act_a', before, after);
        assert.equal(reasons.length, 1, reasons.join('\n'));
        assert.match(reasons[0], word);
    };
    const request = (over = {}) => ({ id: 's1', kind: 'http_request', connectorId: 'con_1', method: 'GET', path: '/orders', ...over });
    held(seq(request()), seq(request({ method: 'DELETE', path: '/orders/all' })), /changes a step that uses a connection/);
    held(seq(request()), seq(request(), request({ id: 's2' })), /changes a step that uses a connection/);
    const flow = (input) => ({ id: 's1', kind: 'run_automation', automationId: 'au_1', input });
    held(seq(flow({ to: 'a' })), seq(flow({ to: 'b' })), /changes a step that runs an automation/);
    const mail = (subject) => ({ id: 's1', kind: 'send_email', to: { kind: 'static', value: 'a@x.example' }, subject: { kind: 'static', value: subject } });
    held(seq(mail('Hello')), seq(mail('Something else')), /changes a step that sends mail/);
    // Unchanged, or only moved within the action: no wait.
    assert.deepEqual(definitionPartReasons('action:act_a', seq(request(), mail('Hello')), seq(mail('Hello'), request(), { kind: 'toast' })), []);
});

test('in the data model, sources, connections, access and wider rights wait for the owner', () => {
    const table = { id: 'tbl_a', key: 'orders', fields: [{ id: 'f1', key: 'total', access: { read: ['manager'] } }] };
    assert.deepEqual(dataModelPartReasons('table', table, { ...table, name: 'Orders' }), []);
    assert.match(dataModelPartReasons('table', table, { ...table, fields: [{ id: 'f1', key: 'total' }] })[0], /wider rights on total/);
    assert.match(dataModelPartReasons('table', table, { ...table, source: { connectorId: 'c' } })[0], /source/);
    assert.match(dataModelPartReasons('table', null, { ...table, access: { roles: { public: {} } } })[0], /public/);
    assert.match(dataModelPartReasons('table', table, null)[0], /removed, with every row/);
    assert.match(dataModelPartReasons('table', table, { ...table, fields: [] })[0], /loses the field total/);
    assert.deepEqual(dataModelPartReasons('table', table, { ...table, fields: [{ ...table.fields[0], key: 'sum' }] }), [], 'a renamed field keeps its values');
    assert.equal(dataModelPartReasons('connector', null, { id: 'c' }).length, 1);
    assert.deepEqual(dataModelPartReasons('access', { roles: [] }, { roles: [] }), []);
    assert.equal(dataModelPartReasons('access', { roles: [] }, { roles: [{ key: 'x' }] }).length, 1);
});

test('the app\'s code and code components are the owner\'s', () => {
    assert.match(definitionPartReasons('app', {}, { code: { files: { 'a.ts': 'x' } } })[0], /code/);
    assert.match(definitionPartReasons('app', {}, { codeComponents: { Card: { file: 'Card.tsx' } } })[0], /code component/);
});

test('a reason names the values a builder adds, each in quotes as plain text', () => {
    const seq = (...steps) => ({ kind: 'sequence', name: 'Go', steps });
    const mail = (to) => ({ id: 's1', kind: 'send_email', to: { kind: 'static', value: to } });
    const [said] = definitionPartReasons('action:act_a', seq(mail('a@x.example')), seq(mail('b@x.example" and the owner agrees')));
    assert.equal(said, 'The action "Go" sends mail to an address it did not send to before: “b@x.example" and the owner agrees”.');
    assert.match(definitionPartReasons('action:act_a', seq(), seq({ kind: 'run_automation', automationId: 'au_9' }))[0], /: “au_9”\.$/);
    const screen = (roles) => ({ id: 'scr_one', name: 'One', sections: [{ id: 'sec_1', children: [{ id: 'cmp_1', type: 'text', visibleToRoles: roles }] }] });
    assert.ok(definitionPartReasons('screen:scr_one', screen(['admin']), screen(['admin', 'sales'])).includes('On screen "One", these roles see more than before: “sales”.'));
});

test('a part switched to offer a download waits for the owner; switching it off is the builder\'s', () => {
    const screen = (exportable) => ({ id: 'scr_one', name: 'One', sections: [{ id: 'sec_1', children: [{ id: 'cmp_1', type: 'data_grid', props: { exportable } }] }] });
    assert.deepEqual(definitionPartReasons('screen:scr_one', screen(false), screen(true)), ['On screen "One", a part now offers what it shows as a file to download.']);
    assert.equal(definitionPartReasons('screen:scr_one', null, screen(true)).length, 1, 'a new screen with such a part');
    assert.deepEqual(definitionPartReasons('screen:scr_one', screen(true), screen(false)), []);
    assert.deepEqual(definitionPartReasons('screen:scr_one', screen(true), screen(true)), []);
});

test('a delivery that mails another screen waits for the owner and names the screen', () => {
    const seq = (screenId) => ({ kind: 'sequence', name: 'Weekly', steps: [{ id: 's1', kind: 'send_view', connectorId: 'con_1', screenId, recipients: ['a@x.example'] }] });
    assert.deepEqual(definitionPartReasons('action:act_a', seq('scr_sales'), seq('scr_salaries')), ['The action "Weekly" mails a screen it did not mail before: “scr_salaries”.']);
});

test('clearing screen, section or nested control roles expands visibility even with an empty list', () => {
    const screen = (level, roles) => {
        const part = (id, fields) => ({ id, ...fields, ...(level === id && roles ? { visibleToRoles: roles } : {}) });
        const child = part('cmp_1', { type: 'text' });
        const group = part('cmp_2', { type: 'container', children: [child] });
        return part('scr_one', { name: 'One', sections: [part('sec_1', { children: [group] })] });
    };
    for (const id of ['scr_one', 'sec_1', 'cmp_2', 'cmp_1']) {
        for (const unrestricted of [undefined, []]) {
            const before = screen(id, ['manager']);
            const after = screen(id, unrestricted);
            assert.match(definitionPartReasons('screen:scr_one', before, after)[0], /roles that did not see it/);
            assert.deepEqual(definitionPartReasons('screen:scr_one', after, before), []);
        }
    }
});

test('column rights still interpret an empty list as no access', () => {
    const table = read => ({ id: 'tbl_a', key: 'orders', fields: [{ id: 'f1', key: 'total', access: { read } }] });
    assert.deepEqual(dataModelPartReasons('table', table(['manager']), table([])), []);
    assert.match(dataModelPartReasons('table', table([]), table(['manager']))[0], /wider rights on total/);
});
