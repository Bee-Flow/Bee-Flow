/**
 * A change of what saved tests expect (app_propose_expectation). The AI never changes or drops an
 * expectation itself: it proposes the change, with its cause, and a person confirms it.
 *
 *   prepareProposal  checks the proposal against the tests as they are now and gives every change
 *                    with its before and after, plus the one-line question of the card. The
 *                    builder holds it as ONE card per cause (usecases/ai/appStudioBuilder/heldChanges.mts).
 *   applyProposal    runs when the person answers the card with "apply": every change is applied
 *                    as the person's own save; a test that changed since the proposal is left alone.
 *   proposeOverMcp   over MCP there is no person to confirm it yet: refused with the sentence that
 *                    a person confirms it in the editor.
 */

import { isObject } from '../mcpRunActionPolicy.mts';
import { defaultTestDeps, editableApp, upsertTest } from './runTests.mts';
import { testKindOf } from './kinds.mts';
import type { Obj, TestDeps } from './testTypes.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

const MAX_CHANGES = 20;
const MAX_CAUSE = 200;
const MAX_PROMPT = 1000;

export type Expectation = { path: string; op: string; value?: unknown };
/** One change with what the test expects now (`before`) and what it would expect (`after`); null = none. */
export type ExpectationChange = { testId: string; test: string; path: string; before: Expectation | null; after: Expectation | null };
export type Proposal = { cause: string; changes: ExpectationChange[] };

type Asked = { test: string; path: string; op?: string; value?: unknown; hasValue: boolean; remove: boolean };

function readCause(raw: unknown): string | { error: string } {
    const cause = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (!cause) return { error: 'cause: say in one sentence why the tests should expect something else (the change you made on purpose).' };
    if (cause.length > MAX_CAUSE) return { error: `cause is ${cause.length} characters; at most ${MAX_CAUSE}.` };
    return cause;
}

function readChange(raw: unknown, i: number): Asked | { error: string } {
    if (!isObject(raw)) return { error: `changes[${i}] must be an object { test, path, op, value } or { test, path, remove: true }.` };
    const test = typeof raw.testId === 'string' ? raw.testId : (typeof raw.test === 'string' ? raw.test : '');
    const path = typeof raw.path === 'string' ? raw.path.trim() : '';
    if (!test) return { error: `changes[${i}] needs test: the id or name of a saved test (app_list_tests).` };
    if (!path) return { error: `changes[${i}] needs the path of the expectation.` };
    const remove = raw.remove === true;
    if (!remove && (typeof raw.op !== 'string' || !raw.op)) return { error: `changes[${i}] needs op (or remove: true).` };
    return { test, path, remove, hasValue: Object.hasOwn(raw, 'value'), ...(remove ? {} : { op: String(raw.op) }), ...(Object.hasOwn(raw, 'value') ? { value: raw.value } : {}) };
}

function readChanges(raw: unknown): Asked[] | { error: string } {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CHANGES) {
        return { error: `changes must be a list of 1-${MAX_CHANGES} changes of one cause; propose another cause in another call next turn.` };
    }
    const out: Asked[] = [];
    for (let i = 0; i < raw.length; i += 1) {
        const c = readChange(raw[i], i);
        if ('error' in c) return c;
        out.push(c);
    }
    return out;
}

function findTest(tests: TestRow[], ref: string): TestRow | { error: string } {
    const byId = tests.find((t) => t.id === ref);
    if (byId) return byId;
    const byName = tests.filter((t) => t.name === ref);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) return { error: `More than one test is called "${ref}": name it by its id (app_list_tests).` };
    return { error: `There is no test "${ref}" (app_list_tests lists them).` };
}

const sameExpectation = (a: Expectation | null, b: Expectation | null): boolean => JSON.stringify(a) === JSON.stringify(b);

function expectationsOf(t: TestRow): Expectation[] {
    const kind = testKindOf(t.kind);
    return kind ? kind.expectations(t.spec) : [];
}

/** The spec of `t` with `changes` applied: each replaces the first expectation on its path, drops it, or adds one. */
export function specWith(t: TestRow, changes: readonly ExpectationChange[]): Obj {
    const expect = expectationsOf(t).map((e) => ({ ...e }));
    for (const c of changes) {
        const at = expect.findIndex((e) => e.path === c.path);
        if (c.after === null) { if (at >= 0) expect.splice(at, 1); } else if (at >= 0) expect[at] = { ...c.after };
        else expect.push({ ...c.after });
    }
    return { ...t.spec, expect };
}

function show(e: Expectation | null): string {
    if (!e) return '(nothing)';
    return Object.hasOwn(e, 'value') ? `${e.op} ${JSON.stringify(e.value ?? null).slice(0, 60)}` : e.op;
}

/** The question of the card: the cause, then every change as before → after. */
export function describeProposal(p: Proposal): string {
    const tests = new Set(p.changes.map((c) => c.testId)).size;
    const lines = p.changes.map((c) => `"${c.test}" ${c.path}: ${show(c.before)} → ${show(c.after)}`);
    const text = `Change what ${tests} test(s) expect, because ${p.cause}: ${lines.join('; ')}?`;
    return text.length > MAX_PROMPT ? `${text.slice(0, MAX_PROMPT - 2)}…?` : text;
}

type Problem = { error: string; _fixHint?: string };

/** One asked change against its test: before and after, or why it is no proposal. */
function resolveChange(tests: TestRow[], c: Asked): ExpectationChange | Problem {
    const t = findTest(tests, c.test);
    if ('error' in t) return t;
    const before = expectationsOf(t).find((e) => e.path === c.path) ?? null;
    if (!before) {
        return c.remove
            ? { error: `The test "${t.name}" has no expectation on ${c.path} to drop.` }
            : { error: `The test "${t.name}" has no expectation on ${c.path}: add one with app_upsert_test, no confirmation needed.` };
    }
    const after: Expectation | null = c.remove ? null : { path: c.path, op: String(c.op), ...(c.hasValue ? { value: c.value } : {}) };
    if (sameExpectation(before, after)) return { error: `The test "${t.name}" already expects ${show(after)} on ${c.path}.` };
    return { testId: t.id, test: t.name, path: c.path, before, after };
}

/** Every changed test must still be a valid test of the app. */
function resultingProblem(def: Obj, tests: TestRow[], changes: ExpectationChange[]): Problem | null {
    for (const t of tests) {
        const mine = changes.filter((c) => c.testId === t.id);
        if (!mine.length) continue;
        const kind = testKindOf(t.kind);
        if (!kind) return { error: `This server does not know the test kind "${t.kind}".` };
        const checked = kind.check(def, t.target, { name: t.name, ...specWith(t, mine) });
        if ('error' in checked) return { error: `After this change the test "${t.name}" would not be valid: ${checked.error}`, ...(checked._fixHint ? { _fixHint: checked._fixHint } : {}) };
    }
    return null;
}

/** Check a proposal against the tests as they are; the changes with before and after, and the card's question. */
export async function prepareProposal(args: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<{ ok: true; proposal: Proposal; prompt: string } | Problem> {
    const a = isObject(args) ? args : {};
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    if (!appId) return { error: 'app_propose_expectation needs an appId.' };
    const cause = readCause(a.cause);
    if (typeof cause !== 'string') return cause;
    const asked = readChanges(a.changes);
    if ('error' in asked) return asked;
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const tests = await deps.store().listTests(app.id);
    const changes: ExpectationChange[] = [];
    for (const c of asked) {
        const change = resolveChange(tests, c);
        if ('error' in change) return change;
        changes.push(change);
    }
    const problem = resultingProblem(isObject(app.definition) ? app.definition : {}, tests, changes);
    if (problem) return problem;
    const proposal: Proposal = { cause, changes };
    return { ok: true, proposal, prompt: describeProposal(proposal) };
}

function readHeld(raw: unknown): Proposal | null {
    if (!isObject(raw) || typeof raw.cause !== 'string' || !Array.isArray(raw.changes)) return null;
    const changes = raw.changes.filter((c): c is ExpectationChange => isObject(c) && typeof c.testId === 'string' && typeof c.path === 'string');
    return changes.length ? { cause: raw.cause, changes } : null;
}

/**
 * The person answered the card with "apply": each test gets the changes as the person's save. A
 * change whose `before` is no longer what the test expects is skipped and named.
 */
export async function applyProposal(appId: string, held: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const proposal = readHeld(held);
    if (!proposal) return { error: 'The held proposal could not be read.' };
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const store = deps.store();
    const tests = await store.listTests(app.id, { ids: [...new Set(proposal.changes.map((c) => c.testId))] });
    const skipped: string[] = [];
    const saved: Obj[] = [];
    for (const t of tests) {
        const now = expectationsOf(t);
        const mine = proposal.changes.filter((c) => c.testId === t.id && sameExpectation(now.find((e) => e.path === c.path) ?? null, c.before));
        for (const c of proposal.changes) if (c.testId === t.id && !mine.includes(c)) skipped.push(`"${t.name}" ${c.path}`);
        if (!mine.length) continue;
        const out = await upsertTest({ appId: app.id, kind: t.kind, target: t.target, name: t.name, spec: specWith(t, mine) }, userId, deps, 'person');
        if (out.error) skipped.push(`"${t.name}": ${String(out.error)}`);
        else saved.push({ test: t.name, revision: isObject(out.test) ? out.test.revision : null });
    }
    const gone = proposal.changes.filter((c) => !tests.some((t) => t.id === c.testId)).map((c) => `"${c.test}" (removed)`);
    return { ok: saved.length > 0, applied: saved, ...(skipped.length || gone.length ? { skipped: [...skipped, ...gone] } : {}) };
}

/** Over MCP: refused, there is no person to confirm the change there. */
export async function proposeOverMcp(): Promise<Obj> {
    return {
        error: 'A change of what a test expects waits for a person: they confirm it in the App Studio editor. Over MCP it cannot be confirmed.',
        _fixHint: 'Say in your answer which expectation should change and why; a person changes it in the Tests tab, or confirms it when the builder in the editor proposes it.',
    };
}
