// @typecheck strict
/**
 * The never-redact layer.
 *
 * A pasted meeting transcript came back with Microsoft, PostNL, Coca-Cola and
 * Capgemini each behind an [organization_N] token. None of those is personal
 * data, and hiding them costs the model the context it needs to answer.
 *
 * The dangerous failure here is the opposite one — allowlisting something that
 * IS confidential — so the matching rule is exact-on-normalised and never
 * substring. These tests pin both directions.
 *
 * Run: node --test server/core/dlp/allowTerms.test.js
 */

const assert = require('assert');
const { test } = require('node:test');

const { buildAllowMatcher, filterAllowedEntities, normaliseAllowValue, withoutPublicNames } = require('./allowTerms');

test('well-known public companies are not treated as personal data', () => {
    const m = buildAllowMatcher({});
    for (const name of ['Microsoft', 'PostNL', 'Coca-Cola', 'Capgemini', 'Power BI']) {
        assert.ok(m.isAllowed(name, 'Organization'), `${name} should be allowlisted`);
    }
});

test('a country, a public body or a news outlet read as an organisation is not personal data; a person of that name still is', () => {
    const m = buildAllowMatcher({});
    for (const name of ['Nederland', 'the Netherlands', 'Verenigde Staten', 'Europese Unie', 'Rijksoverheid', 'Tweede Kamer', 'NOS', 'Reuters']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), true, name);
    }
    assert.strictEqual(m.isAllowed('Nederland', 'Person'), false);
    assert.strictEqual(m.isAllowed('Nederland Advies BV', 'Organization'), false, 'exact, never a part of another name');
});

test('spelling variants of a public company still match', () => {
    const m = buildAllowMatcher({});
    for (const variant of ['coca cola', 'CocaCola', 'COCA-COLA', ' Coca-Cola ']) {
        assert.ok(m.isAllowed(variant, 'Organization'), variant);
    }
});

test('the shipped list never silences anything but an organisation', () => {
    // "Shell" as a surname, "X" as a person — the list is organisations only.
    const m = buildAllowMatcher({});
    assert.strictEqual(m.isAllowed('Shell', 'Person'), false);
    assert.strictEqual(m.isAllowed('Microsoft', 'Person'), false);
    assert.strictEqual(m.isAllowed('Apple', 'Address'), false);
});

test('matching is exact, never substring — this is the leak guard', () => {
    const m = buildAllowMatcher({});
    // A real (fictional) client whose name merely contains an allowlisted one.
    for (const name of ['Shell Advies BV', 'Microsoft Partner Nederland', 'PostNL Pakketservice Zuid']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), false,
            `${name} must stay redacted`);
    }
});

test('an organisation can add its own never-redact terms, for any category', () => {
    const m = buildAllowMatcher({ piiAllowTerms: ['Dekker Techniek', 'Bee Flow'] });
    assert.ok(m.isAllowed('Dekker Techniek', 'Organization'));
    assert.ok(m.isAllowed('dekker-techniek', 'Organization'));
    // Own terms are not category-scoped: an admin who writes it down means it.
    assert.ok(m.isAllowed('Bee Flow', 'Person'));
    assert.strictEqual(m.isAllowed('Dekker Workforce', 'Organization'), false);
});

test('the shipped list can be switched off entirely', () => {
    const m = buildAllowMatcher({ piiAllowPublicOrgs: false, piiAllowTerms: ['Eigen BV'] });
    assert.strictEqual(m.isAllowed('Microsoft', 'Organization'), false);
    assert.ok(m.isAllowed('Eigen BV', 'Organization'));
});

test('filtering splits kept from allowed and never mutates the input', () => {
    const entities = [
        { text: 'Microsoft', category: 'Organization' },
        { text: 'Dekker Techniek', category: 'Organization' },
        { text: 'Tom Smit', category: 'Person' },
    ];
    const before = JSON.stringify(entities);
    const { entities: kept, allowed } = filterAllowedEntities(entities, buildAllowMatcher({}));

    assert.deepStrictEqual(kept.map(e => e.text), ['Dekker Techniek', 'Tom Smit']);
    assert.deepStrictEqual(allowed.map(e => e.text), ['Microsoft']);
    assert.strictEqual(JSON.stringify(entities), before, 'input was mutated');
});

test('empty and malformed input is handled without throwing', () => {
    const m = buildAllowMatcher({ piiAllowTerms: [null, '', '   ', { term: 'Geldig' }] });
    assert.strictEqual(m.isAllowed('', 'Organization'), false);
    assert.strictEqual(m.isAllowed(null, 'Organization'), false);
    assert.strictEqual(m.isAllowed('!!!', 'Organization'), false);
    assert.ok(m.isAllowed('geldig', 'Organization'), 'object-shaped terms should work');
    assert.deepStrictEqual(filterAllowedEntities(null, m), { entities: [], allowed: [] });
});

test('normalisation strips case, punctuation and whitespace only', () => {
    assert.strictEqual(normaliseAllowValue('Coca-Cola'), 'cocacola');
    assert.strictEqual(normaliseAllowValue('  A.B.N. AMRO '), 'abnamro');
    assert.strictEqual(normaliseAllowValue('---'), '');
});

// ── What stays hidden ───────────────────────────────────────────────
// Each of these is a shape the detector really hands over for a text that
// names a listed company. None of them may be let through by the list: the
// part that is not the listed name can be what makes it somebody else.

test('a listed name the detector read as a person stays hidden: it can be a colleague', () => {
    const m = buildAllowMatcher({});
    // "Dirk", "Claude" and "Israel" are on the list as a shop, a product and a
    // country; in "I spoke to Dirk" the same word is a first name.
    for (const name of ['Dirk', 'Claude', 'Israel', 'Ford', 'Mistral']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), true, `${name} as an organisation`);
        assert.strictEqual(m.isAllowed(name, 'Person'), false, `${name} as a person`);
    }
    assert.strictEqual(m.isAllowed('Claude Dupont', 'Person'), false);
    assert.strictEqual(m.isAllowed('Dirk Bosch', 'Person'), false, 'two listed words can be one person');
});

test('a listed name with a letter or a word added is another name and stays hidden', () => {
    const m = buildAllowMatcher({});
    // A written genitive ("Googles antwoord") gives a span of the name plus an
    // s. So does a different organisation: Stripes, Canvas and Dirks are not
    // Stripe, Canva and Dirk.
    for (const name of ['Stripes', 'Canvas', 'Dirks', 'Googles', 'Microsofts']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), false, name);
    }
    for (const name of ['Google Advies BV', 'Microsoft Partners Utrecht', 'Apple Tree Consultancy', 'Google-topman', 'Dirk Bosch']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), false, name);
    }
});

test('a vendor named with its well-known product or legal form is on the list as that whole name', () => {
    const m = buildAllowMatcher({});
    for (const name of ['Google Gemini', 'Microsoft Copilot', 'Microsoft Teams', 'Apple Inc', 'Microsoft Corporation', 'OpenAI ChatGPT']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), true, name);
        assert.strictEqual(m.isAllowed(name, 'Person'), false, `${name} as a person`);
    }
    assert.strictEqual(buildAllowMatcher({ piiAllowPublicOrgs: false }).isAllowed('Google Gemini', 'Organization'), false);
});

test('the well-known products and plans of a listed vendor are on the list as whole names', () => {
    const m = buildAllowMatcher({});
    const names = [
        'ChatGPT Team', 'ChatGPT Business', 'ChatGPT Enterprise', 'ChatGPT Plus', 'ChatGPT Pro', 'ChatGPT Edu',
        'Microsoft 365', 'Microsoft 365 Copilot', 'Copilot', 'Copilot Pro', 'Microsoft 365 Business Premium', 'Microsoft PowerPoint',
        'Google Workspace', 'Gemini', 'Gemini Advanced', 'Google Meet', 'Google Workspace Business Standard',
        'Claude Pro', 'Claude Enterprise', 'Mistral AI', 'GitHub Copilot Business', 'Adobe Acrobat', 'Apple Intelligence', 'Amazon Bedrock',
    ];
    for (const name of names) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), true, name);
        assert.strictEqual(m.isAllowed(name, 'Person'), false, `${name} as a person`);
    }
    // A product name with more words is another name.
    for (const name of ['ChatGPT Team Utrecht', 'Copilot Advies BV', 'Gemini Consultancy', 'Microsoft 365 Partners Utrecht', 'Claude Pro Services']) {
        assert.strictEqual(m.isAllowed(name, 'Organization'), false, name);
    }
});

test('a listed name inside an address or a longer personal string stays hidden', () => {
    const m = buildAllowMatcher({});
    assert.strictEqual(m.isAllowed('jan@google.com', 'Email'), false);
    assert.strictEqual(m.isAllowed('jan@google.com', 'Organization'), false);
    assert.strictEqual(m.isAllowed('google.com', 'Organization'), false);
    assert.strictEqual(m.isAllowed('https://www.microsoft.com/nl-nl/account/jan', 'URL'), false);
    assert.strictEqual(m.isAllowed('Google', 'Email'), false);
    assert.strictEqual(m.isAllowed('Jan de Vries, Microsoft', 'Organization'), false);
});

// ── The scan of what a tool is about to be given ────────────────────

/** @param {string} text @param {string} category @param {Record<string, unknown>} [more] */
const found = (text, category, more = {}) => ({ text, category, label: category, ...more });

test('a tool call that names a public company is not held for it', () => {
    const scan = [found('Google', 'Organization'), found('OpenAI', 'Organization')];
    assert.deepStrictEqual(withoutPublicNames(scan, { piiAllowPublicOrgs: true }), []);
    // A shield stored before the setting existed has it on.
    assert.deepStrictEqual(withoutPublicNames(scan, {}), []);
});

test('everything else a tool call carries is still judged', () => {
    const scan = [
        found('Google', 'Organization'),
        found('Dirk', 'Person'),
        found('jan@google.com', 'Email'),
        found('Shell Advies BV', 'Organization'),
        found('Googles', 'Organization'),
        found('Google', 'cdt_0123456789'),
    ];
    const before = JSON.stringify(scan);
    const kept = withoutPublicNames(scan, {});
    assert.deepStrictEqual(kept.map(e => `${e.category}:${e.text}`), [
        'Person:Dirk', 'Email:jan@google.com', 'Organization:Shell Advies BV', 'Organization:Googles',
        'cdt_0123456789:Google',
    ]);
    assert.strictEqual(JSON.stringify(scan), before, 'input was mutated');
});

test('with the public list switched off a tool call is judged as before', () => {
    const scan = [found('Google', 'Organization')];
    assert.deepStrictEqual(withoutPublicNames(scan, { piiAllowPublicOrgs: false }), scan);
});

test('without the shield settings in hand nothing is let through', () => {
    const scan = [found('Google', 'Organization')];
    assert.deepStrictEqual(withoutPublicNames(scan, null), scan);
    assert.deepStrictEqual(withoutPublicNames(scan, undefined), scan);
    assert.deepStrictEqual(withoutPublicNames(null, {}), []);
});

test('the organisation\'s own never-redact terms do not open a tool call', () => {
    // They say what the AI model may read. What a tool may be given is the
    // block list's question, and only the public list answers it.
    const scan = [found('Dekker Techniek', 'Organization'), found('Bee Flow', 'Person')];
    assert.deepStrictEqual(withoutPublicNames(scan, { piiAllowTerms: ['Dekker Techniek', 'Bee Flow'] }), scan);
});
