/**
 * Who reaches the Word templates (routes/templates.js) and what a list answers.
 *
 *   - They are behind the templates beta feature: a member without it gets a 403 before the store is read; without
 *     a session it is a 401.
 *   - With the feature, every template carries the fields a form asks for (text, lists, yes/no choices), read from
 *     its tags.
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

/** Who holds the templates beta feature in this test. */
const granted = new Set(['u1']);
const betaAsked = [];
const { db, api } = h.routeUnderTest(test, '/api/templates', () => {
    const beta = require('../core/entitlements/betaFeatures');
    beta.requireBetaFeature = (id) => {
        betaAsked.push(id);
        return (req, res, next) => (granted.has(req.session?.user?.id) ? next() : res.status(403).json({ error: 'Beta feature not enabled' }));
    };
    return require('./templates');
}, { answer: (sql) => (/FROM word_templates/i.test(sql) ? { rows: [ROW], rowCount: 1 } : undefined) });

const reads = () => db.queries.filter((q) => q.includes('word_templates')).length;

test('every template route is behind the templates beta feature', () => {
    assert.deepStrictEqual(betaAsked, ['templates']);
});

test('a member with the feature lists their templates, each with its form fields', async () => {
    const res = await api.call('GET', '/api/templates');
    assert.strictEqual(res.status, 200, res.text);
    const [tpl] = res.body.templates;
    assert.strictEqual(tpl.name, 'Offerte');
    assert.deepStrictEqual(tpl.fields, [
        { kind: 'text', key: 'klant', help: '' },
        { kind: 'list', key: 'regels', help: '', columns: [{ key: 'omschrijving', help: '' }] },
        { kind: 'yesno', key: 'korting', help: '' },
    ]);
});

test('one template opens with its fields too', async () => {
    const res = await api.call('GET', '/api/templates/t1');
    assert.strictEqual(res.status, 200, res.text);
    assert.strictEqual(res.body.template.fields.length, 3);
});

test('a member without the feature gets a 403 on every route, before the store is read', async () => {
    const before = reads();
    const other = { ...h.USER, id: 'u2' };
    for (const [method, path, body] of [['GET', '/api/templates'], ['GET', '/api/templates/t1'], ['POST', '/api/templates/t1/fill', { values: {} }], ['DELETE', '/api/templates/t1']]) {
        const res = await api.call(method, path, { user: other, body });
        assert.strictEqual(res.status, 403, `${method} ${path}`);
    }
    assert.strictEqual(reads(), before);
});

test('without a session it is a 401 or 403, before the store is read', async () => {
    const before = reads();
    const res = await api.call('GET', '/api/templates', { user: null });
    assert.ok([401, 403].includes(res.status), String(res.status));
    assert.strictEqual(reads(), before);
});
