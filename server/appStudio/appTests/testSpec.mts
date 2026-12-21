/**
 * One saved action test, checked against the action it tests. Pure.
 *
 * Runs at save time (app_save_test) AND at run time (app_run_tests) against the CURRENT action:
 * a test whose mock or expectation names a step that is gone is stale, and reports status
 * error with a fix hint instead of a misleading pass or fail.
 *
 *   name     1-80 characters, no line break
 *   scope    as app_run_action's (readScope, at most the action body limit, runBodyLimit.mts)
 *   mock     keys on mockable walker paths of the action (checkMock), at most 50, the same limit
 *   expect   1-50 items { path ≤300, op, value ≤4 KB }; a parseable path with a known root
 *   as       optional: "persona:<key>", the persona of the test data the test acts as
 *            (appStudio/goLive/personas.mts); without it the test acts as the owner of the app's
 *            test twin, never as the app's owner
 *   given    optional: rows this test adds to the test data, { <table>: [row, ...] } in the shape
 *            of goLive/fixtures.mts; checked against the data model when the test runs
 *   whole    at most a scope and a mock at their limit plus 128 KB, as JSON
 */

import { TEST_MOCK_KINDS, readScope } from '../mcpRunActionPolicy.mts';
import { scopeBodyLimit } from '../runBodyLimit.mts';
import type { Obj, RunScope } from '../mcpRunActionPolicy.mts';
import { stepPaths } from '../sequenceWalk.mts';
import { checkMock, mockablePaths } from './mockStep.mts';
import type { CallOpts } from './mockStep.mts';
import { expectationOps, isUnaryOp, pathProblem } from './expectations.mts';
import type { Expectation } from './expectations.mts';

export const MAX_TEST_NAME = 80;
export const MAX_EXPECTATIONS = 50;
export const MAX_EXPECT_PATH = 300;
export const MAX_EXPECT_VALUE_BYTES = 4 * 1024;
/** The whole test: a scope and a mock each at their limit, plus 128 KB for the name and the expectations. */
export const maxSpecBytes = (): number => 2 * scopeBodyLimit() + 128 * 1024;

export type TestSpec = { scope: RunScope; mock: Obj; expect: Expectation[]; as?: string; given?: Record<string, Obj[]> };
export type CheckedTest = { name: string; spec: TestSpec; mockPaths: string[]; unmockedAiPaths: string[]; hints: string[] };
/** A refusal: the English sentence, and the key and values the editor shows in the person's language. */
export type SpecProblem = { error: string; _fixHint?: string; key?: string; values?: Record<string, string | number> };

/** The parts of an action test; any other key of a spec is refused by name, never dropped. */
export const SPEC_KEYS: readonly string[] = Object.freeze(['scope', 'mock', 'expect', 'as', 'given']);
const MAX_GIVEN_ROWS = 200;
const AS_RE = /^persona:[A-Za-z0-9_-]{1,40}$/;

/** `as` of an action test: a persona, or nothing. */
function readAsOf(raw: unknown): { as?: string } | SpecProblem {
    if (raw === undefined || raw === null || raw === '') return {};
    if (typeof raw === 'string' && AS_RE.test(raw)) return { as: raw };
    return { error: 'as names a persona of the test data: "persona:<name>".', key: 'studio_tests.err_as' };
}

/** `given` of a test: rows per table, at most MAX_GIVEN_ROWS in all; their fields are checked when it runs. */
export function readGiven(raw: unknown): { given?: Record<string, Obj[]> } | SpecProblem {
    if (raw === undefined || raw === null) return {};
    const bad: SpecProblem = { error: `given holds rows per table: { "<table>": [ { field: value }, ... ] }, at most ${MAX_GIVEN_ROWS} rows.`, key: 'studio_tests.err_given', values: { max: MAX_GIVEN_ROWS } };
    if (!isObject(raw)) return bad;
    let n = 0;
    for (const rows of Object.values(raw)) {
        if (!Array.isArray(rows) || rows.some((r) => !isObject(r))) return bad;
        n += rows.length;
    }
    if (n > MAX_GIVEN_ROWS) return bad;
    return Object.keys(raw).length ? { given: raw as Record<string, Obj[]> } : {};
}
/** The keys of one expectation. */
export const EXPECTATION_KEYS: readonly string[] = Object.freeze(['path', 'op', 'value']);

/** The keys of `obj` outside `known`, or the refusal that names the first of them. */
export function unknownKeyProblem(obj: Obj, known: readonly string[], where: string): SpecProblem | null {
    const extra = Object.keys(obj).filter((k) => !known.includes(k));
    if (!extra.length) return null;
    return {
        error: `${where}.${extra[0]} is not part of a test: ${where} holds only ${known.join(', ')} (found ${extra.slice(0, 5).join(', ')}).`,
        key: 'studio_tests.err_unknown_key', values: { key: `${where}.${extra[0]}`, known: known.join(', ') },
    };
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const bytes = (v: unknown): number => (JSON.stringify(v) ?? '').length;

/** A test name, trimmed, or the reason it is not one. */
export function readTestName(raw: unknown): { name: string } | SpecProblem {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name) return { error: 'A test needs a name (1-80 characters).' };
    if (name.length > MAX_TEST_NAME) return { error: `The test name is ${name.length} characters; at most ${MAX_TEST_NAME}.` };
    if (/[\r\n]/.test(name)) return { error: 'The test name must be one line.' };
    return { name };
}

function readExpectation(raw: unknown, i: number, known: Set<string>, ops: string[]): Expectation | SpecProblem {
    const where = `expect[${i}]`;
    if (!isObject(raw)) return { error: `${where} must be an object { path, op, value }.` };
    const extra = unknownKeyProblem(raw, EXPECTATION_KEYS, where);
    if (extra) return extra;
    if (typeof raw.path !== 'string' || raw.path.length > MAX_EXPECT_PATH) return { error: `${where}.path must be a path of at most ${MAX_EXPECT_PATH} characters.` };
    const problem = pathProblem(raw.path, known);
    if (problem) return { error: `${where}: ${problem}.`, _fixHint: `Step paths of this action: ${[...known].slice(0, 30).join(', ') || '(none)'}.` };
    const op = typeof raw.op === 'string' ? raw.op : '';
    if (!ops.includes(op)) return { error: `${where}.op "${String(raw.op).slice(0, 40)}" is not an op.`, _fixHint: `Ops: ${ops.join(', ')}.` };
    if (!isUnaryOp(op) && raw.value === undefined) return { error: `${where} (${op}) needs a value.` };
    if (bytes(raw.value ?? null) > MAX_EXPECT_VALUE_BYTES) return { error: `${where}.value is larger than ${MAX_EXPECT_VALUE_BYTES / 1024} KB.` };
    return { path: raw.path.trim(), op, ...(isUnaryOp(op) ? {} : { value: raw.value }) };
}

function readExpectations(raw: unknown, action: unknown, opts: CallOpts): Expectation[] | SpecProblem {
    if (!Array.isArray(raw) || raw.length === 0) return { error: 'expect must be a list of 1-50 { path, op, value } items.' };
    if (raw.length > MAX_EXPECTATIONS) return { error: `expect has ${raw.length} items; at most ${MAX_EXPECTATIONS}.` };
    const known = new Set(stepPaths(action, opts).map((p) => p.path));
    const ops = expectationOps();
    const out: Expectation[] = [];
    for (let i = 0; i < raw.length; i += 1) {
        const e = readExpectation(raw[i], i, known, ops);
        if ('error' in e) return e;
        out.push(e);
    }
    return out;
}

/**
 * The test as stored, checked against `action` (null = the action no longer exists).
 * `args` carries { scope?, mock?, expect } in the app_save_test shape.
 */
export function normaliseTestSpec(args: Obj, action: unknown, actionId: string, calls: Pick<CallOpts, 'resolveCallee'> = {}): CheckedTest | SpecProblem {
    // A saved test mocks what its `test` answer says (componentSpecs/stepMeta.js), a GET included.
    const opts: CallOpts = { ...calls, rootId: actionId, kinds: TEST_MOCK_KINDS };
    const named = readTestName(args.name);
    if ('error' in named) return named;
    if (!isObject(action)) return { error: `The app has no action "${actionId}".`, _fixHint: 'Point the test at an existing action, or ask a person to remove it in the Tests tab.' };
    const scope = readScope(args.scope);
    if ('error' in scope) return scope;
    const mock = checkMock(args.mock, action, opts);
    if ('error' in mock) return mock;
    const expect = readExpectations(args.expect, action, opts);
    if ('error' in expect) return expect;
    const as = readAsOf(args.as);
    if ('error' in as) return as;
    const given = readGiven(args.given);
    if ('error' in given) return given;
    const spec: TestSpec = { scope, mock: mock.mock, expect, ...as, ...given };
    if (bytes(spec) > maxSpecBytes()) return { error: `The test is larger than ${Math.round(maxSpecBytes() / 1024)} KB.` };
    const mockPaths = Object.keys(mock.mock);
    // await_approval has an answer of its own (approved) when nobody mocks it.
    const unmocked = mockablePaths(action, opts).filter((p) => !Object.hasOwn(mock.mock, p.path) && p.kind !== 'await_approval');
    const hints = unmocked.slice(0, 10).map((p) => `${p.path} (${p.kind}) is not mocked: a test never reaches outside Bee Flow, so running it ends in error needs_mock until the test gives this step its answer.`);
    return { name: named.name, spec, mockPaths, unmockedAiPaths: unmocked.map((p) => p.path), hints };
}

/** What a write of a test takes: the arguments of app_upsert_test and of its older name app_save_test. */
const WRITE_ARGS: readonly string[] = Object.freeze(['appId', 'kind', 'target', 'actionId', 'name', 'spec', 'scope', 'mock', 'expect', 'intent', 'characterise', 'confirm', 'remove', 'expectRevision']);
/** The parts of a test given flat, next to the other arguments, instead of inside `spec`. */
const FLAT_PARTS: readonly string[] = Object.freeze(['scope', 'mock', 'expect']);


/**
 * A write with an argument it does not know, a spec part the kind does not know, or `spec` next to
 * flat parts (one of the two would be dropped) is refused, naming the part.
 */
export function writeArgsProblem(a: Obj, specKeys: readonly string[]): Obj | null {
    if (a.expectRevision !== undefined && (!Number.isSafeInteger(a.expectRevision) || Number(a.expectRevision) < 0)) {
        return { error: 'expectRevision must be a non-negative integer. Use 0 to create a new test only.' };
    }
    const unknown = Object.keys(a).filter((k) => !WRITE_ARGS.includes(k));
    if (unknown.length) {
        return {
            error: `${unknown[0]} is not part of a test: a test takes only ${WRITE_ARGS.join(', ')} (found ${unknown.slice(0, 5).join(', ')}).`,
            key: 'studio_tests.err_unknown_key', values: { key: unknown[0], known: WRITE_ARGS.join(', ') },
        };
    }
    if (a.spec !== undefined && !isObject(a.spec)) return { error: 'spec must be an object.' };
    if (!isObject(a.spec)) return null;
    const flat = FLAT_PARTS.filter((k) => a[k] !== undefined);
    if (flat.length) {
        return {
            error: `This test has a spec and also ${flat.join(', ')} next to it; give them inside spec, or leave spec out.`,
            key: 'studio_tests.err_spec_and_flat', values: { parts: flat.join(', ') },
        };
    }
    return unknownKeyProblem(a.spec, specKeys, 'spec');
}
