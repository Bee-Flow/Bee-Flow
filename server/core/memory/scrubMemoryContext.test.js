/**
 * tokenizeMemoryContext: the memory block carries reversible conversation
 * tokens, so "My name is tom" is answered "Je naam is tom" instead of the
 * model reading "My name is [User's name]". Dependencies are injected.
 *
 * Run: cd server && node --test core/memory/scrubMemoryContext.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { tokenizeMemoryContext } = require('./scrubMemoryContext');
const { tokenizeText } = require('../privacy/piiDetection/tokenizer');
const { createUntokeniser } = require('../dlp/untokeniseStream');
const { buildTokenPreservationAddendum } = require('../dlp/tokenPreservationPrompt');

const MEMORY = '## Active Memory\n- My name is tom';

function fakeDeps({ failTokenize = false, failDetect = false } = {}) {
    const maps = new Map();
    const dlpRunner = {
        getConversationTokenMap: (id) => maps.get(id) || {},
        getConversationTokenMapAsync: async (id) => maps.get(id) || {},
        mergeTokenMap: (id, m) => { maps.set(id, { ...(maps.get(id) || {}), ...m }); },
    };
    return {
        maps, dlpRunner,
        ALL_PII_CATEGORY_IDS: ['Person'],
        DEFAULT_PII_CONFIDENCE_THRESHOLD: 0.7,
        detectPii: async (text) => {
            if (failDetect) throw new Error('guard down');
            const i = text.indexOf('tom');
            return { hasPii: i >= 0, entities: i < 0 ? [] : [{ category: 'Person', label: 'Person', text: 'tom', offset: i, length: 3 }] };
        },
        tokenizeText: (...a) => { if (failTokenize) throw new Error('boom'); return tokenizeText(...a); },
        buildSeed: async (_u, _e, existing) => ({ tokenMap: { ...existing }, counterFloors: {} }),
        filterAllowed: (e) => e,
    };
}

test('shield on: memory gets a reversible token, map + addendum + stream restore it', async () => {
    const deps = fakeDeps();
    const r = await tokenizeMemoryContext(MEMORY, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    assert.strictEqual(r.mode, 'tokens');
    assert.match(r.text, /My name is \[person_1\]/i);
    assert.ok(!r.text.includes('tom'));
    assert.ok(!r.text.includes("[User's name]"));
    const map = deps.dlpRunner.getConversationTokenMap('c1');
    const token = Object.keys(map)[0];
    assert.strictEqual(map[token], 'tom');
    assert.ok(buildTokenPreservationAddendum(map).includes('`' + token + '`'));
    const ut = createUntokeniser(() => deps.dlpRunner.getConversationTokenMap('c1'));
    assert.strictEqual(ut.push(`Je naam is ${token}`) + ut.flush(), 'Je naam is tom');
});

test('tokens mode carries the note that the placeholder is the user\'s own value', async () => {
    const deps = fakeDeps();
    const block = '<memories>\n## Active Memory\n- My name is tom\n</memories>\n';
    const r = await tokenizeMemoryContext(block, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    assert.strictEqual(r.mode, 'tokens');
    const token = Object.keys(r.tokenMap)[0];
    assert.ok(r.text.includes(`Placeholders such as \`${token}\` in these notes stand for the user's own data`));
    assert.match(r.text, /answer with the placeholder verbatim, never that it is unknown/);
    // Inside the block, so it is remembered data, not a free-standing instruction.
    assert.ok(r.text.indexOf('Placeholders such as') < r.text.indexOf('</memories>'));
    assert.ok(r.text.trimEnd().endsWith('</memories>'));
});

test('label mode and untouched text carry no note', async () => {
    const labels = await tokenizeMemoryContext(MEMORY, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps: fakeDeps({ failTokenize: true }) });
    assert.ok(!labels.text.includes('Placeholders such as'));
    const none = await tokenizeMemoryContext('## Active Memory\n- likes tea', { enabled: true }, { conversationId: 'c1', deps: fakeDeps() });
    assert.ok(!none.text.includes('Placeholders such as'));
});

test('the same value keeps its token across a second call', async () => {
    const deps = fakeDeps();
    const a = await tokenizeMemoryContext(MEMORY, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    const b = await tokenizeMemoryContext(MEMORY, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    assert.strictEqual(a.text, b.text);
});

test('tokenising fails: label scrub, raw value never sent', async () => {
    const r = await tokenizeMemoryContext(MEMORY, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps: fakeDeps({ failTokenize: true }) });
    assert.strictEqual(r.mode, 'labels');
    assert.ok(!r.text.includes('tom'));
    assert.match(r.text, /\[name\]/);
});

test('no PII found: text unchanged', async () => {
    const r = await tokenizeMemoryContext('## Active Memory\n- likes tea', { enabled: true }, { conversationId: 'c1', deps: fakeDeps() });
    assert.strictEqual(r.mode, 'none');
    assert.strictEqual(r.text, '## Active Memory\n- likes tea');
});

test('empty input is returned as an empty string', async () => {
    const r = await tokenizeMemoryContext('', null, { conversationId: 'c1', deps: fakeDeps() });
    assert.strictEqual(r.text, '');
});

// ─── Account identity (userIdentityContext) ──────────────────────────
const { buildUserIdentity } = require('./userIdentityContext');

function silentDeps() {
    const deps = fakeDeps();
    deps.ALL_PII_CATEGORY_IDS = ['Person', 'Email', 'Organization'];
    deps.detectPii = async () => ({ hasPii: false, entities: [] });
    return deps;
}

test('account name and e-mail are tokenised although the detector finds nothing', async () => {
    const deps = silentDeps();
    const id = buildUserIdentity({ displayName: 'Ada Visser', email: 'ada@example.test' });
    const r = await tokenizeMemoryContext(id.text, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps, knownEntities: id.knownEntities });
    assert.strictEqual(r.mode, 'tokens');
    assert.ok(!r.text.includes('Ada Visser'));
    assert.ok(!r.text.includes('ada@example.test'));
    const nameTok = Object.keys(r.tokenMap).find((t) => r.tokenMap[t] === 'Ada Visser');
    const mailTok = Object.keys(r.tokenMap).find((t) => r.tokenMap[t] === 'ada@example.test');
    assert.ok(r.text.includes(`Name: ${nameTok}`));
    assert.ok(r.text.includes(`\`${nameTok}\` is the user's name`));
    assert.ok(r.text.includes(`\`${mailTok}\` is the user's e-mail address`));
    const ut = createUntokeniser(() => deps.dlpRunner.getConversationTokenMap('c1'));
    assert.strictEqual(ut.push(`Je heet ${nameTok} (${mailTok})`) + ut.flush(), 'Je heet Ada Visser (ada@example.test)');
});

test('a first name in a memory folds onto the token of the account name', async () => {
    const deps = fakeDeps();
    deps.ALL_PII_CATEGORY_IDS = ['Person', 'Email'];
    deps.detectPii = async (text) => {
        // The detector is handed the note on its own, without its list marker.
        const i = text.indexOf('My name is Ada');
        if (i < 0) return { hasPii: false, entities: [] };
        return { hasPii: true, entities: [{ category: 'Person', text: 'Ada', offset: i + 'My name is '.length, length: 3 }] };
    };
    const id = buildUserIdentity({ displayName: 'Ada Visser' });
    const text = id.text + '<memories>\n- My name is Ada\n</memories>\n';
    const r = await tokenizeMemoryContext(text, { enabled: true }, { conversationId: 'c1', userId: 'u1', deps, knownEntities: id.knownEntities });
    const toks = Object.keys(r.tokenMap);
    assert.strictEqual(toks.length, 1, JSON.stringify(r.tokenMap));
    assert.ok(r.text.includes(`Name: ${toks[0]}`));
    assert.ok(r.text.includes(`My name is ${toks[0]}`));
});

test('a category the org switched off stays plain', async () => {
    const deps = silentDeps();
    const id = buildUserIdentity({ displayName: 'Ada Visser', email: 'ada@example.test' });
    const r = await tokenizeMemoryContext(id.text, { enabled: true, piiDetectionCategories: ['Email'] }, { conversationId: 'c1', userId: 'u1', deps, knownEntities: id.knownEntities });
    assert.ok(r.text.includes('Ada Visser'));
    assert.ok(!r.text.includes('ada@example.test'));
});

test('detector down: the account values are still tokenised', async () => {
    const deps = fakeDeps({ failDetect: true });
    deps.ALL_PII_CATEGORY_IDS = ['Person'];
    const id = buildUserIdentity({ displayName: 'Ada Visser' });
    const r = await tokenizeMemoryContext(id.text, { enabled: true, piiFailureMode: 'fail_open' }, { conversationId: 'c1', userId: 'u1', deps, knownEntities: id.knownEntities });
    assert.strictEqual(r.mode, 'tokens');
    assert.ok(!r.text.includes('Ada Visser'));
});

test('label mode: a known value is labelled at EVERY mention, not only the first', async (t) => {
    const { scrubMemoryContext } = require('./scrubMemoryContext');
    // The detector is down (fail-open): the known values are the whole net.
    t.mock.method(require('../privacy/piiDetection'), 'detectPii', async () => { throw new Error('guard down'); });
    const known = [{ text: 'Jan Jansen', category: 'Person', role: 'name' }, { text: 'jan@example.nl', category: 'Email', role: 'e-mail address' }];
    const text = 'Name: Jan Jansen\nE-mail: jan@example.nl\n- Jan Jansen likes tea; write to jan@example.nl';

    const direct = await scrubMemoryContext(text, { piiDetectionCategories: ['Person', 'Email'] }, { knownEntities: known });
    assert.ok(!direct.scrubbed.includes('Jan Jansen') && !direct.scrubbed.includes('jan@example.nl'), direct.scrubbed);
    assert.strictEqual(direct.scrubbed, "Name: [name]\nE-mail: [User's email address]\n- [name] likes tea; write to [User's email address]");

    // No conversation id: tokenizeMemoryContext answers with the same labels.
    const r = await tokenizeMemoryContext(text, { piiDetectionCategories: ['Person', 'Email'] }, { knownEntities: known });
    assert.strictEqual(r.mode, 'labels');
    assert.strictEqual(r.text, direct.scrubbed);
});

test('tokenise failure falls back to labels that cover every mention of a known value', async () => {
    const deps = fakeDeps({ failTokenize: true, failDetect: true });
    const known = [{ text: 'Jan Jansen', category: 'Person', role: 'name' }];
    const r = await tokenizeMemoryContext('Name: Jan Jansen\n- Jan Jansen likes tea', { enabled: true, piiFailureMode: 'fail_open' }, { conversationId: 'c9', userId: 'u1', deps, knownEntities: known });
    assert.strictEqual(r.mode, 'labels');
    assert.ok(!r.text.includes('Jan Jansen'), r.text);
});


test('a strict detector failure never adds unscanned memories to the model request', async (t) => {
    const text = 'Name: Ada Visser\n- Some further sensitive information';
    const knownEntities = [{ text: 'Ada Visser', category: 'Person' }];
    const shield = { enabled: true, piiFailureMode: 'fail_closed' };
    const deps = fakeDeps({ failDetect: true });
    const detector = t.mock.method(require('../privacy/piiDetection'), 'detectPii', deps.detectPii);
    for (const detect of [deps.detectPii, async () => null, async () => ({ degraded: true }), async () => ({ guardAbsent: true })]) {
        detector.mock.mockImplementation(detect);
        for (const conversationId of [null, 'existing']) {
            const out = await tokenizeMemoryContext(text, shield, { knownEntities, conversationId, deps: { ...deps, detectPii: detect } });
            assert.equal(out.text, '');
            assert.deepEqual(out.tokenMap, {});
        }
    }
});

test('memory uses the active selection and the same failure policy as text', async () => {
    const { memoryScanPolicy } = require('./scrubMemoryContext');
    assert.equal(memoryScanPolicy(null, {}), null);
    assert.equal(memoryScanPolicy({ enabled: true, explicitPiiCategories: true, piiDetectionCategories: [] }, {}), null);
    const global = memoryScanPolicy({ enabled: false }, { piiDetectionEnabled: true, piiDetectionCategories: ['Person'] });
    assert.deepEqual(global.piiDetectionCategories, ['Person']);
    const strict = { enabled: true, dlpEnabled: true, dlpFailureMode: 'fail_open', piiFailureMode: 'fail_closed' };
    const r = await tokenizeMemoryContext(MEMORY, memoryScanPolicy(strict, null), { conversationId: 'c1', deps: fakeDeps({ failDetect: true }) });
    assert.equal(r.text, '');
});

// ─── One scan per note, remembered (memoryBlockScan) ─────────────────
test('a turn with the same notes does not ask the detector again; a new note is asked alone', async () => {
    require('./memoryBlockScan.mts')._resetMemoryScanCache();
    const deps = fakeDeps();
    const asked = [];
    deps.detectPii = async (text) => {
        asked.push(text);
        const i = text.indexOf('tom');
        return {
            hasPii: i >= 0, engineFingerprint: 'engine-1',
            entities: i < 0 ? [] : [{ category: 'Person', label: 'Person', text: 'tom', offset: i, length: 3 }],
        };
    };
    const block = (...notes) => `<memories>\n## Active Memory\n${notes.map((n) => `- ${n}\n`).join('')}</memories>\n`;

    const first = await tokenizeMemoryContext(block('My name is tom', 'Likes tea'), { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    assert.match(first.text, /My name is \[person_1\]/);
    assert.deepStrictEqual(asked, ['<memories>\n## Active Memory', 'My name is tom', 'Likes tea', '</memories>']);

    asked.length = 0;
    const again = await tokenizeMemoryContext(block('My name is tom', 'Likes tea'), { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    assert.deepStrictEqual(asked, []);
    assert.strictEqual(again.text, first.text);

    const next = await tokenizeMemoryContext(block('Likes tea', 'Works with tom', 'My name is tom'), { enabled: true }, { conversationId: 'c1', userId: 'u1', deps });
    assert.deepStrictEqual(asked, ['Works with tom']);
    assert.match(next.text, /Works with \[person_1\]/);
    assert.ok(!next.text.includes('tom'));
});
