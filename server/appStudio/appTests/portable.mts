/**
 * The tests of an app as a part that travels with it (appStudio/appParts.mts): an export carries
 * them, and a template or a Solution when the person chose so. Each test travels as it is now:
 * its earlier revisions stay in this app. A file made before that, which carries revisions, is
 * still read.
 *
 *   captureTests(appId, store)            the app's tests as they travel: no ids, no people, no rows
 *   sanitizeTests(raw, definition)        what a file carries, decided again (pure)
 *   installTests(appId, tests, userId)    into a freshly created app
 *
 * Identity never travels: no test id, no author, no confirmation, no last run, and no row of the
 * app's data: the row a test starts from ("Start from a row", `scope.item`) stays in this app, in
 * every revision, so a test that starts from one arrives without it. A test arrives
 * unconfirmed (its intent is kept, a person here confirms it), so it counts as coverage only
 * after that. A test whose action this app does not have is kept: run, it reports `error` with
 * a hint (kinds/action.mts), never a pass; the import says how many there are.
 */

import { createRequire } from 'node:module';
import { isObject, limitText, runLimits } from '../mcpRunActionPolicy.mts';
import { testKindOf } from './kinds.mts';
import { maxSpecBytes, readTestName } from './testSpec.mts';
import type { Obj } from './testTypes.mts';
import type { ImportedTest, TestOrigin, TestStore } from '../../stores/studioApp/tests.mts';

const nodeRequire = createRequire(import.meta.url);
type Tests = typeof import('./runTests.mts');
const tests = (): Tests => nodeRequire('./runTests.mts') as Tests;

const ORIGINS: readonly TestOrigin[] = ['person', 'ai', 'characterise'];

/** One test as it travels. */
export type PortableTest = {
    kind: string; target: Obj; name: string; spec: Obj; intent: string | null; origin: TestOrigin; revision: number;
    revisions: Array<{ revision: number; spec: Obj; intent: string | null; origin: TestOrigin }>;
};

/** A spec as it travels: without the row of the app's data it starts from (`scope.item`). */
export function travellingSpec(spec: Obj): Obj {
    const scope = spec.scope;
    if (!isObject(scope) || !Object.hasOwn(scope, 'item')) return spec;
    const { item: _row, ...rest } = scope;
    return { ...spec, scope: rest };
}

/**
 * The tests of `appId` as they are now: the current spec of each, no earlier revision (a value the
 * author later took out of a test stays out of the file).
 */
export async function captureTests(appId: string, store: TestStore = tests().defaultStore()): Promise<PortableTest[]> {
    return (await store.listTests(appId)).map((t) => ({
        kind: t.kind, target: t.target, name: t.name, spec: travellingSpec(t.spec), intent: t.intent, origin: t.origin, revision: t.revision,
        revisions: [],
    }));
}

const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v) ?? '', 'utf8');
const positiveInt = (v: unknown): number | null => (Number.isInteger(v) && (v as number) > 0 ? v as number : null);
const originOf = (v: unknown): TestOrigin => (ORIGINS.includes(v as TestOrigin) ? v as TestOrigin : 'person');
const intentOf = (v: unknown): string | null => {
    const read = tests().readIntent(v);
    return typeof read === 'string' ? read : null;
};

/** The saved revisions of one test: whole entries only, newest first, the current one always there. */
function readRevisions(raw: unknown, current: PortableTest['revisions'][number], max: number): PortableTest['revisions'] {
    const seen = new Set<number>([current.revision]);
    const kept: PortableTest['revisions'] = [current];
    for (const r of Array.isArray(raw) ? raw : []) {
        if (!isObject(r)) continue;
        const revision = positiveInt(r.revision);
        if (revision === null || revision > current.revision || seen.has(revision)) continue;
        if (!isObject(r.spec) || bytes(r.spec) > maxSpecBytes()) continue;
        seen.add(revision);
        kept.push({ revision, spec: r.spec, intent: intentOf(r.intent), origin: originOf(r.origin) });
    }
    kept.sort((a, b) => b.revision - a.revision);
    return max ? kept.slice(0, max) : kept;
}

/** One carried test, or why it is dropped. */
function readTest(raw: unknown): (PortableTest & { targetKey: string }) | { drop: string } {
    if (!isObject(raw)) return { drop: 'an entry that is not an object' };
    const kind = testKindOf(raw.kind ?? 'action');
    if (!kind) return { drop: `a test of the unknown kind "${String(raw.kind).slice(0, 40)}"` };
    const target = kind.readTarget(raw);
    if ('error' in target) return { drop: 'a test without a target' };
    const named = readTestName(raw.name);
    if ('error' in named) return { drop: 'a test without a usable name' };
    if (!isObject(raw.spec)) return { drop: `"${named.name}": no spec` };
    if (bytes(raw.spec) > maxSpecBytes()) return { drop: `"${named.name}": the spec is too large` };
    const revision = positiveInt(raw.revision) ?? 1;
    const head = { revision, spec: raw.spec, intent: intentOf(raw.intent), origin: originOf(raw.origin) };
    return {
        kind: kind.kind, target: target.target, targetKey: target.targetKey, name: named.name, spec: raw.spec,
        intent: head.intent, origin: head.origin, revision, revisions: readRevisions(raw.revisions, head, tests().testRevisionsMax()),
    };
}

/** How many of the tests do not fit the app as it is (an action that is gone, a step path that moved). */
function misfits(list: PortableTest[], definition: unknown): number {
    const def = isObject(definition) ? definition : {};
    return list.filter((t) => {
        const kind = testKindOf(t.kind);
        return !kind || 'error' in kind.check(def, t.target, { ...t.spec, name: t.name });
    }).length;
}

/**
 * The tests a file carries, decided again: each entry rebuilt from the fields a test has, at
 * most STUDIO_APP_TESTS_MAX, one per kind + target + name. Pure: no database.
 */
export function sanitizeTests(raw: unknown, definition: unknown): { tests: PortableTest[]; warnings: string[] } {
    const list = Array.isArray(raw) ? raw : [];
    const limits = runLimits();
    const cap = limits.testsPerApp || Infinity;
    const out: PortableTest[] = [];
    const keys = new Set<string>();
    const dropped: string[] = [];
    for (const entry of list) {
        const t = readTest(entry);
        if ('drop' in t) { dropped.push(t.drop); continue; }
        const key = JSON.stringify([t.kind, t.targetKey, t.name]);
        if (keys.has(key)) { dropped.push(`"${t.name}": a second test of the same name`); continue; }
        if (out.length >= cap) { dropped.push(`"${t.name}": over the ceiling of ${limitText(limits, 'testsPerApp')}`); continue; }
        keys.add(key);
        const { targetKey: _key, ...test } = t;
        out.push(test);
    }
    const warnings = dropped.slice(0, 5).map((why) => `Test skipped: ${why}.`);
    if (dropped.length > 5) warnings.push(`…and ${dropped.length - 5} more test(s) skipped.`);
    const off = misfits(out, definition);
    if (off) warnings.push(`${off} test(s) do not fit this app as it is: run, they report an error with a hint until they are fixed.`);
    return { tests: out, warnings };
}

/** The organisation of an app, for a kind's refusal. */
async function orgOfApp(appId: string): Promise<string | null> {
    const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<{ organizationId?: string | null } | null> }).getStudioApp(appId);
    return app?.organizationId ?? null;
}

/**
 * The sanitized tests into the app `appId` (just created, or upgraded: a test of the same name is kept
 * as it is). A test of a kind the app's organisation may not write now (its switch is off) is left
 * out, and `onRefused` hears the sentence once per kind.
 */
export async function installTests(appId: string, list: PortableTest[], userId: string, store: TestStore = tests().defaultStore(), opts: { orgOf?: (appId: string) => Promise<string | null>; onRefused?: (sentence: string) => void } = {}): Promise<number> {
    const rows: ImportedTest[] = [];
    const refusals = new Map<string, string | null>();
    for (const t of list) {
        const kind = testKindOf(t.kind);
        const target = kind ? kind.readTarget({ target: t.target }) : null;
        if (!kind || !target || 'error' in target) continue;
        if (kind.refusal) {
            if (!refusals.has(kind.kind)) {
                const sentence = await kind.refusal(await (opts.orgOf ?? orgOfApp)(appId));
                refusals.set(kind.kind, sentence);
                if (sentence) opts.onRefused?.(sentence);
            }
            if (refusals.get(kind.kind)) continue;
        }
        rows.push({ ...t, targetKey: target.targetKey });
    }
    return store.importTests(appId, rows, userId);
}
