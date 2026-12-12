'use strict';
/**
 * TypeScript in the code step of an action (./stepTypescript.mts, actionExecutor/steps/code.mts,
 * validate/codeStepChecks.mts): type-checked by the TypeScript 7 of the builds, compiled to
 * JavaScript, run in the same isolate with the same ctx (a log, nothing else).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/stepTypescript.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const sandbox = require('../../automation/codeSandbox.js');
const { compileStepCode, stepCodeSyntax, stepLanguageOf, diagnosticSentence } = require('./stepTypescript.mts');
const { toolchain } = require('./typecheck.mts');
const { runCodeStep } = require('../actionExecutor/steps/code.mts');
const { checkCodeStep } = require('../validate/codeStepChecks.mts');
const { requiredSchemaVersion } = require('../schemaSince.mts');
const { definitionPartReasons } = require('../ownerOnlyChanges.mts');

const skip = 'error' in toolchain() && 'TypeScript 7 is not installed';
const APP = { id: 'app_1', userId: 'u_owner', organizationId: 'org_1' };
const ctxOf = () => ({ viewerId: 'u_owner', role: 'owner', orgId: 'org_1', viewer: { id: 'u_owner', role: 'owner', organizationId: 'org_1' } });

const GOOD = 'function main(inputs: { n: number }, ctx: StepContext): number {\n  ctx.log("doubling");\n  return inputs.n * 2;\n}\n';
const BAD = 'function main(inputs: { n: number }, ctx: StepContext): string {\n  const label: string = inputs.n;\n  return label;\n}\n';

test('typed source compiles to the JavaScript the sandbox runs, and the types are gone', { skip }, async () => {
    const out = await compileStepCode({ language: 'ts', source: GOOD });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.doesNotMatch(out.js, /StepContext|: number/);
    assert.match(out.js, /function main\(inputs, ctx\)/);
    assert.deepEqual(await compileStepCode({ language: 'js', source: 'return 1' }), { ok: true, js: 'return 1' }, 'JavaScript goes through as it is');
});

test('a type error is a TS code with the line of the source', { skip }, async () => {
    const out = await compileStepCode({ language: 'ts', source: BAD });
    assert.equal(out.ok, false);
    const d = out.diagnostics.find((x) => x.code === 'TS2322');
    assert.equal(d.line, 2, JSON.stringify(out.diagnostics));
    assert.match(diagnosticSentence(d), /^TS2322 at line 2: /);
});

test('ctx has the log and nothing else: ctx.http, ctx.integrations and ctx.db do not type-check', { skip }, async () => {
    for (const bridge of ['http', 'integrations', 'db', 'secrets']) {
        const out = await compileStepCode({ language: 'ts', source: `function main(inputs: any, ctx: StepContext) { return ctx.${bridge}; }` });
        assert.equal(out.ok, false, bridge);
        assert.equal(out.diagnostics[0].code, 'TS2339');
    }
    const noMain = await compileStepCode({ language: 'ts', source: 'const x = 1;' });
    assert.equal(noMain.ok, false);
    assert.equal(noMain.diagnostics[0].message, 'The code must declare function main(inputs, ctx).');
});

test('source that does not parse is a syntax diagnostic with its line, without a type check', async () => {
    const out = await compileStepCode({ language: 'ts', source: 'function main(inputs: any {\n  return 1;\n}' });
    assert.equal(out.ok, false);
    assert.equal(out.diagnostics[0].line, 1);
    assert.ok('error' in stepCodeSyntax('function ( {'));
});

test('the executor stops a step with a type error and runs the compiled JavaScript otherwise, in the same sandbox with no extra ctx', { skip }, async () => {
    let seen = null;
    const fake = () => ({ isAvailable: () => true, runCode: async (opts) => { seen = opts; return { result: 4, logs: [] }; } });
    const bad = await runCodeStep(APP, { tables: [] }, { kind: 'code', language: 'ts', code: BAD }, ctxOf(), { sandbox: fake });
    assert.equal(bad.ok, false);
    assert.equal(bad.code, 'code_type_error');
    assert.match(bad.error, /TS2322 at line 2/);
    assert.equal(seen, null, 'a step that does not compile never reaches the sandbox');

    const good = await runCodeStep(APP, { tables: [] }, { kind: 'code', language: 'ts', code: GOOD, inputs: { n: { kind: 'static', value: 2 } } }, ctxOf(), { sandbox: fake });
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.deepEqual(seen.bridges, {}, 'the same bridges as a JavaScript step: none');
    assert.equal(seen.mode, 'live');
    assert.doesNotMatch(seen.code, /StepContext/);
});

test('compiled TypeScript runs in the real isolate', { skip: !sandbox.isAvailable() && 'isolated-vm is not installed here' }, async () => {
    const res = await runCodeStep(APP, { tables: [] }, { kind: 'code', language: 'ts', code: GOOD, inputs: { n: { kind: 'static', value: 21 } } }, ctxOf());
    assert.deepEqual(res, { ok: true, result: 42, notes: ['log: doubling'] });
});

test('the validator reads TypeScript as JavaScript with its types stripped', () => {
    const findings = [];
    const ctx = { pushE: (f) => findings.push(f), pushW: (f) => findings.push(f) };
    checkCodeStep({ kind: 'code', language: 'ts', code: GOOD, resultVar: 'r' }, 'steps[0]', ctx);
    assert.deepEqual(findings, [], 'typed source is not a syntax error');
    checkCodeStep({ kind: 'code', language: 'ts', code: 'function main(inputs: any {', resultVar: 'r' }, 'steps[0]', ctx);
    assert.equal(findings[0].code, 'action.code_syntax');
    findings.length = 0;
    checkCodeStep({ kind: 'code', language: 'ts', code: 'function main(inputs: any, ctx: StepContext) { return ctx.http("x"); }', resultVar: 'r' }, 'steps[0]', ctx);
    assert.equal(findings[0].code, 'action.code_bridge');
});

test('a code step in TypeScript needs definition version 5, so an older install refuses the app', () => {
    const def = (language) => ({ screens: [], actions: { act_x: { kind: 'sequence', steps: [{ kind: 'code', code: GOOD, resultVar: 'r', ...(language ? { language } : {}) }] } } });
    assert.equal(requiredSchemaVersion(def('ts')), 5);
    assert.ok(requiredSchemaVersion(def()) < 5, 'a JavaScript step stays on the version it had');
    assert.equal(stepLanguageOf({ language: 'ts' }), 'ts');
    assert.equal(stepLanguageOf({}), 'js');
    const pin = (libraries) => ({ screens: [], code: { tree: `sha256:${'a'.repeat(64)}`, ...(libraries ? { libraries } : {}) } });
    assert.equal(requiredSchemaVersion(pin({ finance: `sha256:${'b'.repeat(64)}` })), 5);
    assert.ok(requiredSchemaVersion(pin()) < 5, 'a code pin without libraries stays on version 4');
});

test('TypeScript in a step is code, so a builder who is not the owner cannot write or switch it (writing code stays with app management)', () => {
    const action = (step) => ({ kind: 'sequence', steps: [{ kind: 'code', resultVar: 'r', code: 'function main() { return 1; }', ...step }] });
    assert.equal(definitionPartReasons('action:act_x', action({}), action({ language: 'ts' })).length, 1, 'switching a step to TypeScript waits for the owner');
    assert.equal(definitionPartReasons('action:act_x', action({ language: 'ts' }), action({ language: 'ts', resultVar: 'other' })).length, 0, 'what is not the code does not');
    assert.equal(definitionPartReasons('action:act_x', undefined, action({ language: 'ts' })).length, 1, 'a new step in TypeScript waits for the owner');
});

test('an install that reads definition version 4 refuses an app with a library pin or a TypeScript step', () => {
    const { canonicalizeAppDefinition } = require('../canonicalize');
    const { isNewerSchemaVersion } = require('../../shared/appDefinition/schemaEnvelope.mjs');
    const { emptyDefinition } = require('../componentSpecs');
    const hash = (c) => `sha256:${c.repeat(64)}`;
    const withPin = emptyDefinition('Pinned');
    withPin.code = { tree: hash('a'), libraries: { finance: hash('b') } };
    const withStep = emptyDefinition('Typed');
    withStep.actions = { act_ts_one: { kind: 'sequence', steps: [{ kind: 'code', language: 'ts', code: GOOD, resultVar: 'r' }] } };
    const plain = emptyDefinition('Plain');
    plain.code = { tree: hash('a') };
    for (const def of [withPin, withStep]) {
        const { def: stored } = canonicalizeAppDefinition(def);
        assert.equal(stored.schemaVersion, 5, 'stored as version 5');
        assert.equal(isNewerSchemaVersion(stored, 4), true, 'an install that reads up to 4 refuses it');
        assert.equal(isNewerSchemaVersion(stored, 5), false);
    }
    assert.equal(isNewerSchemaVersion(canonicalizeAppDefinition(plain).def, 4), false, 'a code pin without a library stays on version 4');
});
