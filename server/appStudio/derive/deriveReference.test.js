/**
 * The reference rule set (referenceRules.fixture.js) through the real pieces: the validator, the
 * compiled rules, and the code rule in a real sandbox session. The declarative rules and the code
 * rule must read every sample alike, and a catalogue of a realistic size must go through the
 * declarative rules in well under a minute (the time is logged, not pinned).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveReference.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compileDerive } = require('./deriveCompile.mts');
const { deriveRuleErrors } = require('./deriveValidate.mts');
const { deriveCode, MAX_CALL_ROWS } = require('./deriveCodeSession.mts');
const { TABLE, DECLARATIVE, CODE, SAMPLES, BIKE_FIELDS, BIKE } = require('./referenceRules.fixture.js');

const OUTPUT = ['category', ...BIKE_FIELDS];
const pick = (row) => Object.fromEntries(OUTPUT.map((k) => [k, row[k] ?? null]));
const rowsOf = (texts) => texts.map((description, i) => ({ sku: `A${i}`, description }));

async function withCode(fn) {
    const code = deriveCode(CODE, {});
    try { return await fn(code); } finally { code.close(); }
}

test('both rule sets pass the validator', () => {
    assert.deepEqual(deriveRuleErrors({ ...TABLE, derive: DECLARATIVE }, 'Table "Catalogue"'), []);
    assert.deepEqual(deriveRuleErrors({ ...TABLE, derive: CODE }, 'Table "Catalogue"'), []);
    assert.ok(DECLARATIVE.length >= 15, 'at least fifteen rules');
});

test('declarative rules: a carbon road bike with twenty-four speeds on a double chainring', async () => {
    const derive = compileDerive(TABLE, { rules: DECLARATIVE });
    const out = await derive.run(rowsOf(['TORVEL RD5-PRO BIKE CARBON 2X12 50/34T 28" 7.9KG']));
    assert.equal(out.errors, 0);
    const row = out.rows[0];
    assert.equal(row.category, BIKE);
    assert.equal(row.speeds, 24);
    assert.equal(row.ring_1, 50);
    assert.equal(row.ring_3, null);
    assert.equal(row.frame, 'carbon');
    assert.equal(row.ebike, false);
});

test('declarative rules: every sample', async () => {
    const derive = compileDerive(TABLE, { rules: DECLARATIVE });
    const out = await derive.run(rowsOf(SAMPLES.map(([text]) => text)), undefined, { explain: true });
    assert.deepEqual(out.rowErrors.filter((e) => e && e.length), [], 'no rule failed on a sample');
    SAMPLES.forEach(([text, expected], i) => assert.deepEqual(pick(out.rows[i]), expected, text));
});

test('declarative rules: a tyre, a chain and a lock are not bikes, and get no bike fields', async () => {
    const derive = compileDerive(TABLE, { rules: DECLARATIVE });
    const out = await derive.run(rowsOf(['TORVEL TY29 TYRE 29X2.4 TUBELESS', 'CHAIN 12 SPEED 126L', 'TORVEL LK5 D-LOCK 1.2KG [K]']));
    assert.deepEqual(out.rows.map((r) => r.category), ['tyre', 'chain', 'lock']);
    for (const row of out.rows) for (const key of BIKE_FIELDS) assert.equal(row[key], null, key);
});

test('the code rule reads every sample as the declarative rules do', async () => {
    await withCode(async (code) => {
        const rows = rowsOf(SAMPLES.map(([text]) => text));
        const viaCode = await compileDerive(TABLE, { rules: CODE }).run(rows, { code: code.run }, { explain: true });
        const viaRules = await compileDerive(TABLE, { rules: DECLARATIVE }).run(rows);
        assert.equal(viaCode.errors, 0, JSON.stringify(viaCode.rowErrors.filter(Boolean)));
        SAMPLES.forEach(([text, expected], i) => {
            assert.deepEqual(pick(viaCode.rows[i]), expected, `code: ${text}`);
            assert.deepEqual(pick(viaCode.rows[i]), pick(viaRules.rows[i]), `both: ${text}`);
        });
        assert.equal(code.calls(), 1, 'one sandbox call for the batch');
    });
});

test('the code rule: only its targets come back, and a row that throws is that row\'s failure', async () => {
    const rule = {
        id: 'dr_code02', kind: 'code', targets: ['speeds'],
        code: 'function derive(row) { if (row.description === "X") throw new Error("no"); return { speeds: 4, category: "sneaked", other: 1 }; }',
    };
    const code = deriveCode([rule], {});
    try {
        const out = await compileDerive(TABLE, { rules: [rule] }).run(rowsOf(['A', 'X', 'B']), { code: code.run }, { explain: true });
        assert.deepEqual(out.rows.map((r) => r.speeds), [4, null, 4]);
        assert.ok(out.rows.every((r) => !('category' in r) && !('other' in r)), 'nothing but the targets');
        assert.equal(out.errors, 1);
        assert.match(out.rowErrors[1][0], /^dr_code02: the code failed/);
    } finally { code.close(); }
});

test('the code rule: a large batch goes in calls of at most a thousand rows, through one session', async () => {
    let opened = 0;
    const { openSession } = require('../../automation/codeSandboxSession.mts');
    const code = deriveCode(CODE, { open: (o) => { opened += 1; return openSession(o); } });
    try {
        const rows = rowsOf(Array.from({ length: 2500 }, (_, i) => `TORVEL RD5-PRO BIKE CARBON ${(i % 12) + 1} SPEED 28"`));
        const derive = compileDerive(TABLE, { rules: CODE });
        const first = await derive.run(rows, { code: code.run });
        const again = await derive.run(rows.slice(0, 10), { code: code.run });
        assert.equal(first.errors + again.errors, 0);
        assert.equal(first.rows[13].speeds, 2);
        assert.equal(code.calls(), Math.ceil(2500 / MAX_CALL_ROWS) + 1);
        assert.equal(opened, 1, 'one session for the whole run');
    } finally { code.close(); }
});

test('a session that cannot open counts every row of the code rule, and the run goes on', async () => {
    const code = deriveCode(CODE, { open: async () => { throw new Error('Code steps are busy right now. Try again in a moment.'); } });
    try {
        const out = await compileDerive(TABLE, { rules: CODE }).run(rowsOf(['A', 'B']), { code: code.run }, { explain: true });
        assert.equal(out.errors, 2);
        assert.match(out.rowErrors[0][0], /^dr_code01: the code could not run/);
    } finally { code.close(); }
});

// ── size ────────────────────────────────────────────────────────────────────

const CATALOGUE_ROWS = 250_000;
const WORDS = [
    'TORVEL RD5-PRO BIKE CARBON 2X12 50/34T 28" 7.9KG', 'TORVEL CT2-LTD EBIKE AL6061 3X8 48/36/26T 28" 24.5KG 500WH [TL]', 'citybike 7 speed with light 28"',
    'TORVEL LX200 LIGHT SET 400LM USB', 'TORVEL TY29 TYRE 29X2.4 TUBELESS', 'CHAIN 12 SPEED 126L',
    'SADDLE GEL 145MM', 'FLOOR PUMP 11 BAR', 'WATER BOTTLE 750ML', 'BAR TAPE BLACK 2.5MM', 'BRAKE PADS RESIN PAIR',
    'BELL BRASS 55MM', 'SPOKE 292MM STAINLESS', 'GRIPS LOCK-ON 130MM', 'CABLE HOUSING 4MM 3M',
];

function syntheticRows(count) {
    const rows = new Array(count);
    for (let i = 0; i < count; i += 1) rows[i] = { sku: `A${i}`, description: `${WORDS[i % WORDS.length]} ${i % 97}` };
    return rows;
}

test(`size: ${CATALOGUE_ROWS} rows through the ${DECLARATIVE.length} declarative rules`, async (t) => {
    const all = syntheticRows(CATALOGUE_ROWS);
    const derive = compileDerive(TABLE, { rules: DECLARATIVE });
    const started = process.hrtime.bigint();
    let errors = 0;
    let bikes = 0;
    for (let at = 0; at < all.length; at += 1000) {
        const out = await derive.run(all.slice(at, at + 1000));
        errors += out.errors;
        for (const row of out.rows) if (row.category === BIKE) bikes += 1;
    }
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const line = `derive: ${CATALOGUE_ROWS} rows x ${DECLARATIVE.length} rules in ${Math.round(ms)} ms (${Math.round(CATALOGUE_ROWS / (ms / 1000))} rows/s)`;
    t.diagnostic(line);
    process.stdout.write(`# ${line}\n`);
    assert.equal(errors, 0);
    assert.equal(bikes, Math.ceil(CATALOGUE_ROWS / WORDS.length) * 3 - (CATALOGUE_ROWS % WORDS.length === 0 ? 0 : Math.max(0, 3 - (CATALOGUE_ROWS % WORDS.length))));
    // A wide guard, not a benchmark: a minute is the bar the feature sets, a loaded machine gets twice that.
    assert.ok(ms < 120_000, line);
});

test('size: the code rule over a tenth of that, in calls of a thousand rows', async (t) => {
    const all = syntheticRows(25_000);
    await withCode(async (code) => {
        const derive = compileDerive(TABLE, { rules: CODE });
        const started = process.hrtime.bigint();
        let errors = 0;
        for (let at = 0; at < all.length; at += 1000) errors += (await derive.run(all.slice(at, at + 1000), { code: code.run })).errors;
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const line = `derive code rule: ${all.length} rows in ${Math.round(ms)} ms (${Math.round(all.length / (ms / 1000))} rows/s, ${code.calls()} sandbox calls)`;
        t.diagnostic(line);
        process.stdout.write(`# ${line}\n`);
        assert.equal(errors, 0);
    });
});
