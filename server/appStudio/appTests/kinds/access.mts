/**
 * The test kind `access`: what each role reaches, in the app's test twin. Generated from the access
 * contract (goLive/reachSmoke.mts): per persona of the test data, its reads per table against its
 * role's class, and that it cannot change a row another persona made where its role changes only
 * its own. A person adds probes of their own: { as: "persona:<key>", table, read: { where?, count } },
 * how many rows that persona reads where the fields hold those values. The spec is { probes }.
 * One per app is enough (target {}); it needs the twin and its personas.
 */

import { isDeepStrictEqual } from 'node:util';
import { isObject } from '../../mcpRunActionPolicy.mts';
import { readTestName, unknownKeyProblem } from '../testSpec.mts';
import { probeCount, reachSmoke } from '../../goLive/reachSmoke.mts';
import type { ReachLine } from '../../goLive/reachSmoke.mts';
import { reportBase, staleReport } from './action.mts';
import type { ExpectationResult } from '../expectations.mts';
import type { Obj, SpecProblem, TestKind, TestReport } from '../testTypes.mts';

export const ACCESS_SPEC_KEYS: readonly string[] = Object.freeze(['probes']);
const MAX_PROBES = 50;
const PERSONA_RE = /^persona:[A-Za-z0-9_-]{1,40}$/;

export type Probe = { as: string; table: string; read: { where?: Obj; count: number } };

/** One probe, or null when it is none. */
function readProbe(p: unknown): Probe | null {
    if (!isObject(p) || typeof p.as !== 'string' || !PERSONA_RE.test(p.as) || typeof p.table !== 'string' || !p.table || !isObject(p.read)) return null;
    const { count, where } = p.read;
    if (unknownKeyProblem(p, ['as', 'table', 'read'], 'probe') || unknownKeyProblem(p.read, ['where', 'count'], 'read')) return null;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || (where !== undefined && !isObject(where))) return null;
    return { as: p.as, table: p.table, read: { count, ...(isObject(where) ? { where } : {}) } };
}

function readProbes(raw: unknown): Probe[] | SpecProblem {
    if (raw === undefined || raw === null) return [];
    const bad: SpecProblem = { error: `probes is a list of at most ${MAX_PROBES} { as: "persona:<name>", table, read: { where?, count } }.`, key: 'studio_tests.err_probes', values: { max: MAX_PROBES } };
    if (!Array.isArray(raw) || raw.length > MAX_PROBES) return bad;
    const out = raw.map(readProbe);
    return out.every((p): p is Probe => p !== null) ? out : bad;
}

const lineResult = (l: ReachLine): ExpectationResult => ({
    path: `reach.${l.persona}.${l.table}.${l.check}`, op: 'eq', expected: l.expected, actual: l.actual, pass: l.pass,
    ...(l.reason ? { reason: l.reason, reasonMsg: { key: l.check === 'read' ? 'studio_tests.reach_read_more' : 'studio_tests.reach_update_other', values: { persona: l.persona, table: l.table, actual: l.actual, total: l.total } } } : {}),
});

async function run(c: Parameters<TestKind['run']>[0], t: Parameters<TestKind['run']>[1]): Promise<TestReport> {
    const started = c.deps.run.now();
    const probes = readProbes(t.spec.probes);
    if ('error' in probes) return staleReport(t, false, probes);
    if (!c.twin) return { ...reportBase(t, false), status: 'error', code: 'needs_twin', ms: 0, failures: [], error: 'An access test runs in the test copy of the app, which this server does not have.' };
    const session = c.twin;
    const personas = session.state.personas;
    if (!personas.some((p) => p.role || p.groups)) {
        return { ...reportBase(t, false), status: 'error', code: 'no_personas', ms: 0, failures: [], error: 'An access test needs personas with a role (or groups) in the test data.' };
    }
    const deps = { query: <T,>(fn: Parameters<typeof session.read<T>>[0]) => session.read(fn), viewerOf: (p: (typeof personas)[number]) => session.viewerOf({ persona: p.key }) };
    const results = (await reachSmoke(c.target.def, session.state.model, personas, deps)).map(lineResult);
    for (const [i, probe] of probes.entries()) {
        const persona = personas.find((p) => `persona:${p.key}` === probe.as);
        const viewer = persona ? await session.viewerOf({ persona: persona.key }) : null;
        const actual = persona && viewer ? await probeCount(persona, viewer, session.state.model, { table: probe.table, ...(probe.read.where ? { where: probe.read.where } : {}) }, deps) : null;
        results.push({ path: `probes[${i}]`, op: 'eq', expected: probe.read.count, actual, pass: actual === probe.read.count });
    }
    if (!results.length) return { ...reportBase(t, false), status: 'error', code: 'no_checks', ms: 0, failures: [], error: 'No table access was checked. Add a table and a persona with a matching role, or add a read probe.' };
    const failures = results.filter((r) => !r.pass);
    return { ...reportBase(t, false), status: failures.length ? 'failed' : 'passed', ms: Math.max(0, c.deps.run.now() - started), failures, free: true };
}

export const accessTestKind: TestKind = {
    kind: 'access',
    specKeys: ACCESS_SPEC_KEYS,
    readTarget: () => ({ target: {}, targetKey: 'access' }),
    describe: () => ({ text: 'What each role reaches', key: 'studio_tests.label_access', values: {} as Record<string, string> }),
    check(_def, _target, args) {
        const probes = readProbes(args.probes);
        if ('error' in probes) return probes;
        const named = readTestName(args.name ?? 'What each role reaches');
        if ('error' in named) return named;
        return { name: named.name, spec: { probes }, mockPaths: [], hints: [] };
    },
    isSmoke: () => false,
    expectations: (spec) => (Array.isArray(spec.probes) ? spec.probes.filter(isObject).map((p, i) => ({ path: `probes[${i}]`, op: 'eq', value: isObject(p.read) ? p.read.count : null })) : []),
    // A probe's count alone does not identify what was checked. Only append new probes.
    changedParts(_def, _target, saved, next) {
        const probes = Array.isArray(saved.probes) ? saved.probes : [];
        return Array.isArray(next.probes) && isDeepStrictEqual(probes, next.probes.slice(0, probes.length)) ? [] : ['probes'];
    },
    run,
};
