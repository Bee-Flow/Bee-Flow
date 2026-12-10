/**
 * A proposal of derive rules, the whole request (studioDerivePropose.mts), with the model and the
 * table's rows stood in: which values are read and sent, how the answer is checked and measured,
 * and what each refusal says. The prompt and the clamps have their own test
 * (appStudio/derive/derivePropose.test.js).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/studioDerivePropose.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { PROPOSE_TOOL } = require('../appStudio/derive/derivePropose.mts');
const { proposeRules } = require('./studioDerivePropose.mts');

const { ctx, VALUES, ANSWER } = require('../appStudio/derive/proposeSample.fixture.js');

// ── The whole request ───────────────────────────────────────────────────────

/** The rows of the table as the reader's query answers them, and what was asked. */
function fakeRows(values) {
    const asked = [];
    const query = async (_o, _a, sql, params) => {
        asked.push(sql);
        if (params.length) return { rows: [] };
        return { rows: values.map((description, i) => ({ id: `rec_${String(i).padStart(4, '0')}`, description, supplier: 'NORTH-SUPPLY' })) };
    };
    return { asked, query };
}

function fakeModel(answer) {
    const seen = { messages: null, usage: [], options: null };
    return {
        seen,
        resolveModel: async () => 'model-fast',
        chat: async (_modelId, messages, tool, options) => { seen.messages = messages; seen.options = options; assert.equal(tool, PROPOSE_TOOL); return { structured: answer, usage: { input_tokens: 10 } }; },
        logUsage: (call) => { seen.usage.push(call); },
        now: () => 1000,
    };
}

test('propose: the values of the one field go to the model, the answer is checked and measured on them', async () => {
    const rows = fakeRows([...VALUES, 'BIKE 4SPD 1L', '', null]);
    const ai = fakeModel(ANSWER);
    const out = await proposeRules(ctx, { from: 'description', goal: 'speeds and lights' }, { userId: 'owner-1' }, { ...rows, ...ai });
    assert.ok(rows.asked.length >= 1);
    assert.match(ai.seen.messages[1].content, /BIKE 11SPD 2L EBIKE/);
    assert.doesNotMatch(JSON.stringify(ai.seen.messages), /NORTH-SUPPLY/, 'no other field of the row reaches the model');
    assert.equal(out.sampled, 4, 'different, non-empty values');
    assert.equal(out.rules.length, 5);
    assert.deepEqual(out.fields.map((f) => f.key), ['lights', 'category']);
    assert.deepEqual(out.fill, { speeds: 0.5, lights: 0.5, category: 1, ebike: 1 });
    assert.deepEqual(ai.seen.usage.map((u) => [u.source, u.userId, u.orgId, u.model]), [['studio_derive_propose', 'owner-1', 'org-1', 'model-fast']]);
});

test('propose: a field that is no text field, a table without values, no model and an unusable answer are each a sentence', async () => {
    const ai = fakeModel(ANSWER);
    await assert.rejects(proposeRules(ctx, { from: 'price' }, { userId: 'u' }, { ...fakeRows(VALUES), ...ai }), (e) => e.status === 400 && e.code === 'bad_source');
    await assert.rejects(proposeRules(ctx, { from: 'nope' }, { userId: 'u' }, { ...fakeRows(VALUES), ...ai }), (e) => e.code === 'bad_source');
    await assert.rejects(proposeRules(ctx, { from: 'description' }, { userId: 'u' }, { ...fakeRows([]), ...ai }), (e) => e.status === 409 && e.code === 'no_values');
    await assert.rejects(proposeRules(ctx, { from: 'description' }, { userId: 'u' }, { ...fakeRows(VALUES), ...ai, resolveModel: async () => null }), (e) => e.status === 503 && e.code === 'no_model');
    await assert.rejects(proposeRules(ctx, { from: 'description' }, { userId: 'u' }, { ...fakeRows(VALUES), ...fakeModel({ rules: [{ target: 'speeds', kind: 'regex', patterns: ['(?!x)'] }] }) }),
        (e) => e.status === 502 && e.code === 'ai_unusable' && /^The model did not return rules that can run \(.+\)\./.test(e.message));
    assert.equal(ai.seen.messages, null, 'the model is not asked before the request is known to be fine');
});

test('propose static: fixed rules from the values, no model asked; nothing that recurs is a 409', async () => {
    const values = [
        'TORVEL 310.04 SWITCH 2P WHITE', 'TORVEL 520.33 FRAME 16A BLACK', 'VANTRO QX118 SOCKET 16A 230V',
        'VANTRO RT205 SWITCH 2P 230V', 'MERLOK 6620417 FRAME 10A WHITE', 'TORVEL 31.880 SOCKET 16A 230V',
        'MERLOK 7710 FRAME 2P', 'VANTRO QX120 SWITCH 10A', 'TORVEL 412.10 SOCKET 230V',
    ];
    const never = { resolveModel: async () => { throw new Error('no model may be asked'); }, chat: async () => { throw new Error('no model may be asked'); } };
    const out = await proposeRules(ctx, { from: 'description', mode: 'static' }, { userId: 'u' }, { ...fakeRows(values), ...never });
    const keys = out.fields.map((f) => f.key);
    // The table has a field `code` already: the new one is `code_2`, the old one is left alone.
    for (const k of ['maker', 'code_2', 'kind', 'current_a', 'voltage_v']) assert.ok(keys.includes(k), `${k} in ${keys}`);
    assert.ok(!out.rules.some((r) => r.target === 'code'));
    assert.equal(out.dropped.length, 0);
    await assert.rejects(proposeRules(ctx, { from: 'description', mode: 'static' }, { userId: 'u' }, { ...fakeRows(['alpha', 'beta gamma', 'delta']), ...never }),
        (e) => e.status === 409 && e.code === 'nothing_recurs');
});

test('propose: a model that fails is a 502 whose words hold nothing of the prompt', async () => {
    const failing = { ...fakeModel(null), chat: async (_m, messages) => { throw Object.assign(new Error(`bad request: ${messages[1].content}`), { status: 400 }); } };
    await assert.rejects(proposeRules(ctx, { from: 'description' }, { userId: 'u' }, { ...fakeRows(VALUES), ...failing }),
        (e) => e.status === 502 && e.code === 'ai_failed' && !/BIKE/.test(e.message));
});

test('propose: what each field missed comes back with the rules left out', async () => {
    const answer = { ...ANSWER, rules: [...ANSWER.rules, { target: 'speeds', kind: 'code', code: 'x' }] };
    const out = await proposeRules(ctx, { from: 'description' }, { userId: 'u' }, { ...fakeRows([...VALUES, 'BIKE 4SPD 1L']), ...fakeModel(answer) });
    assert.deepEqual(Object.keys(out.notFound).sort(), ['category', 'ebike', 'lights', 'speeds']);
    for (const [target, missed] of Object.entries(out.notFound)) {
        assert.equal(missed.count, Math.round((1 - out.fill[target]) * out.sampled), target);
        assert.equal(missed.values.length, missed.count);
    }
    assert.deepEqual(out.dropped.map((d) => [d.target, d.kind]), [['speeds', 'code']]);
});

test('propose: sample rows stand in for an empty table, also for a source field not saved yet', async () => {
    const rows = fakeRows([]);
    const sample = [{ notes: 'TORVEL BIKE 11SPD' }, { notes: 'VANTRO CHAIN 9SPD' }, { notes: 'TORVEL BIKE 11SPD' }, { notes: '' }, { other: 'x' }];
    const out = await proposeRules(ctx, { from: 'notes', rows: sample }, { userId: 'u' }, {
        ...rows, ...fakeModel({ fields: [], rules: [{ target: 'speeds', kind: 'regex', patterns: ['(\\d+)SPD'] }] }),
    });
    assert.deepEqual(rows.asked, [], 'no stored row is read');
    assert.equal(out.sampled, 2, 'the different values of the field');
    assert.deepEqual(out.fill, { speeds: 1 });
    await assert.rejects(proposeRules(ctx, { from: 'Not A Key', rows: sample }, { userId: 'u' }, { ...rows, ...fakeModel(ANSWER) }), (e) => e.code === 'bad_source');
});

test('an answer without a rule that can run is asked for once more, told why, and the second answer is taken', async () => {
    const asked = [];
    const answers = [
        { fields: [{ key: 'maker', name: 'Maker', type: 'text' }], rules: [] },
        { fields: [{ key: 'maker', name: 'Maker', type: 'text' }], rules: [{ target: 'maker', kind: 'regex', patterns: ['^\\s*([^\\s]+)'] }] },
    ];
    const deps = {
        ...fakeRows(VALUES), resolveModel: async () => 'm', logUsage: () => {},
        chat: async (_m, messages) => { asked.push(messages); return { structured: answers[asked.length - 1] }; },
    };
    const out = await proposeRules(ctx, { from: 'description', goal: 'maker' }, { userId: 'u' }, deps);
    assert.equal(asked.length, 2);
    assert.match(asked[1][asked[1].length - 1].content, /held no rule that can run/);
    assert.deepEqual(out.rules.map((r) => r.target), ['maker']);
});

// ── mode: formula ───────────────────────────────────────────────────────────

const { PROPOSE_FORMULA_TOOL } = require('../appStudio/derive/deriveFormulaPropose.mts');

/** A model that answers in turn and records each ask (and which tool it was given). */
function turnModel(answers) {
    const asked = [];
    return {
        asked,
        resolveModel: async () => 'm', logUsage: () => {},
        chat: async (_m, messages, tool) => { asked.push({ messages, tool }); return { structured: answers[asked.length - 1] }; },
    };
}

test('formula: one formula rule from the model, measured on the values, with the fields it adds', async () => {
    const ai = turnModel([{ fields: [{ key: 'speeds', name: 'Speeds', type: 'number' }, { key: 'kind', name: 'Kind', type: 'text' }], formula: '{ speeds: unit(value, "SPD"), kind: word(value, 1) }' }]);
    const out = await proposeRules(ctx, { from: 'description', mode: 'formula' }, { userId: 'u' }, { ...fakeRows(VALUES), ...ai });
    assert.equal(ai.asked.length, 1);
    assert.equal(ai.asked[0].tool, PROPOSE_FORMULA_TOOL);
    assert.match(ai.asked[0].messages[0].content, /unit\(text, "unit"/);
    assert.deepEqual(out.rules.map((r) => [r.kind, r.targets]), [['formula', ['speeds', 'kind']]]);
    assert.deepEqual(out.fields, [{ key: 'kind', name: 'Kind', type: 'text' }]);
    assert.deepEqual(out.fill, { speeds: 0.5, kind: 1 });
    assert.equal(out.sampled, 4);
});

test('formula: a formula that cannot run, or fills nothing, is asked for once more with why', async () => {
    const good = { fields: [{ key: 'kind', name: 'Kind', type: 'text' }], formula: '{ kind: word(value, 1) }' };
    const broken = turnModel([{ fields: [{ key: 'kind', name: 'Kind', type: 'text' }], formula: '{ kind: nope(value) }' }, good]);
    const out = await proposeRules(ctx, { from: 'description', mode: 'formula' }, { userId: 'u' }, { ...fakeRows(VALUES), ...broken });
    assert.equal(broken.asked.length, 2);
    assert.match(broken.asked[1].messages.at(-1).content, /held no formula that can run[\s\S]*Unknown function: nope/);
    assert.deepEqual(out.fill, { kind: 1 });

    const empty = turnModel([{ fields: [{ key: 'kind', name: 'Kind', type: 'text' }], formula: '{ kind: between(value, "<", ">") }' }, good]);
    await proposeRules(ctx, { from: 'description', mode: 'formula' }, { userId: 'u' }, { ...fakeRows(VALUES), ...empty });
    assert.equal(empty.asked.length, 2);
    assert.match(empty.asked[1].messages.at(-1).content, /filled no field on any of the values[\s\S]*<unmatched_values>\nBIKE 11SPD 2L EBIKE/);
});

test('formula: a weak formula that runs is kept when the second answer cannot run; two unusable answers are a 502', async () => {
    const weak = { fields: [{ key: 'kind', name: 'Kind', type: 'text' }], formula: '{ kind: between(value, "<", ">") }' };
    const kept = await proposeRules(ctx, { from: 'description', mode: 'formula' }, { userId: 'u' }, { ...fakeRows(VALUES), ...turnModel([weak, { formula: '' }]) });
    assert.deepEqual(kept.fill, { kind: 0 });
    await assert.rejects(proposeRules(ctx, { from: 'description', mode: 'formula' }, { userId: 'u' }, { ...fakeRows(VALUES), ...turnModel([{ formula: '' }, { formula: '{ x: y }' }]) }),
        (e) => e.status === 502 && e.code === 'ai_unusable');
});

test('the values read are capped by STUDIO_DERIVE_EVALUATE_VALUES and STUDIO_DERIVE_SCAN_ROWS, 0 is no limit', async () => {
    const { readLimits } = require('./studioDerivePropose.mts');
    assert.deepEqual(readLimits(), { values: 50_000, scan: 500_000 });
    process.env.STUDIO_DERIVE_EVALUATE_VALUES = '2';
    process.env.STUDIO_DERIVE_SCAN_ROWS = '0';
    try {
        assert.deepEqual(readLimits(), { values: 2, scan: Number.POSITIVE_INFINITY });
        const ai = turnModel([{ fields: [{ key: 'kind', name: 'Kind', type: 'text' }], formula: '{ kind: word(value, 1) }' }]);
        const out = await proposeRules(ctx, { from: 'description', mode: 'formula' }, { userId: 'u' }, { ...fakeRows(['TORVEL 16A x', 'VANTRO 10A y', 'MERLOK 6A z']), ...ai });
        assert.equal(out.sampled, 2, 'at most two values read');
        assert.doesNotMatch(ai.asked[0].messages[1].content, /MERLOK/);
    } finally {
        delete process.env.STUDIO_DERIVE_EVALUATE_VALUES;
        delete process.env.STUDIO_DERIVE_SCAN_ROWS;
    }
});
