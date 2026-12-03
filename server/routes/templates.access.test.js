/**
 * Who reaches the Word templates (routes/templates.js) and what a list answers.
 *
 *   - They are part of Documents → Templates and ungated like the library: a signed-in member without any beta
 *     feature lists, opens and fills their own templates; without a session it is a 401.
 *   - Every template carries the fields a form asks for (text, lists, yes/no choices), read from its tags.
 *   - Only the caller's own templates are read: the store query is scoped to the session's user.
 *
 * Run: cd server && node --test routes/templates.access.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');

const ROW = {
    id: 't1', user_id: 'u1', name: 'Offerte', description: 'Onze offerte', file_name: 'Offerte.docx', storage_key: 'users/u1/templates/x.docx',
    parameters: JSON.stringify(['klant', '#regels', 'omschrijving', '/regels', '#korting', '/korting']), created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-02T10:00:00Z',
};

const betaAsked = [];
const { db, api } = h.routeUnderTest(test, '/api/templates', () => {
    // A beta check here would be a gate: record any so the test can say none was asked.
    const beta = require('../core/entitlements/betaFeatures');
    const real = beta.requireBetaFeature;
    beta.requireBetaFeature = (id) => { betaAsked.push(id); return real(id); };
    return require('./templates');
}, { answer: (sql) => (/FROM word_templates/i.test(sql) ? { rows: [ROW], rowCount: 1 } : undefined) });

test('a member without any beta feature lists their templates, each with its form fields', async () => {
    const res = await api.call('GET', '/api/templates');
    assert.strictEqual(res.status, 200, res.text);
    assert.deepStrictEqual(betaAsked, [], 'no beta feature is asked for');
    const [tpl] = res.body.templates;
    assert.strictEqual(tpl.name, 'Offerte');
    assert.deepStrictEqual(tpl.fields, [
        { kind: 'text', key: 'klant', help: '' },
        { kind: 'list', key: 'regels', help: '', columns: [{ key: 'omschrijving', help: '' }] },
        { kind: 'yesno', key: 'korting', help: '' },
    ]);
    const read = db.queries.find((q) => /FROM word_templates/i.test(q));
    assert.match(read, /WHERE user_id = \$1/, 'only the caller\'s own');
});

test('one template opens with its fields too', async () => {
    const res = await api.call('GET', '/api/templates/t1');
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(res.body.template.fields.length, 3);
});

test('without a session it is a 401, before the store is read', async () => {
    const res = await api.call('GET', '/api/templates', { user: null });
    assert.strictEqual(res.status, 401);
    assert.deepStrictEqual(db.queries.filter((q) => /word_templates/.test(q) && !/CREATE|ALTER/i.test(q)), []);
});
