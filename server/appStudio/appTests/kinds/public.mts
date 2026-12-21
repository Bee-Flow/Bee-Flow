/**
 * The test kind `public`: one action of the app as an anonymous visitor of its public page runs it,
 * in the app's test twin (goLive/twin.mts). The spec is the action test's { scope, mock, expect,
 * given } without `as`: the visitor is the one it acts as. The action must be on the public surface
 * (publicAccess.resolvePublicSurface: wired on a public screen), and no step of it may be one a
 * public page refuses (the `public` column of the step catalogue); a test that does not fit that
 * is stale. The run reads the tables as the public role does: a table the page does not open is
 * not read.
 *
 * With a target { screenId } the test is the PAGE: a public screen opened as the anonymous visitor,
 * clicked and filled by a journey, in the same test copy (./screen.mts, mode `visitor`). What the
 * page writes, it writes in the copy only; its spec is the screen test's without `as` and `reach`.
 */

import { isObject } from '../../mcpRunActionPolicy.mts';
import { onlyChecksOk } from '../coverage.mts';
import { actionTestKind, reportBase, runPlanned, staleReport } from './action.mts';
import { normaliseTestSpec, unknownKeyProblem } from '../testSpec.mts';
import { PAGE_SPEC_KEYS, checkScreenSpec } from './screenSpec.mts';
import { runScreenTest, screenTestKind } from './screen.mts';
import { walkSteps } from '../../goLive/defWalk.mts';
import { createRequire } from 'node:module';
import type { Obj, SpecProblem, TestKind, TestReport } from '../testTypes.mts';

const nodeRequire = createRequire(import.meta.url);

export const PUBLIC_SPEC_KEYS: readonly string[] = Object.freeze([...new Set(['scope', 'mock', 'expect', 'given', ...PAGE_SPEC_KEYS])]);
const screenIdOf = (target: Obj): string => (typeof target.screenId === 'string' ? target.screenId : '');

const actionIdOf = (target: Obj): string => (typeof target.actionId === 'string' ? target.actionId : '');
const ownAction = (def: Obj, id: string): Obj | null => {
    const actions = isObject(def.actions) ? def.actions : {};
    return Object.hasOwn(actions, id) && isObject(actions[id]) ? actions[id] as Obj : null;
};

function publicSurface(def: Obj) {
    const { resolvePublicSurface } = nodeRequire('../../publicAccess') as typeof import('../../publicAccess.js');
    return resolvePublicSurface(def);
}

/** Only actions wired to a public page and permitted for its visitors can be test targets. */
export function publicTargets(def: Obj) {
    const s = publicSurface(def);
    if (!s.ok) return { screenIds: [], actionIds: [] };
    const actionIds = [...s.actionIds].filter(id => ownAction(def, id) && !refusedSteps(def, id));
    return { screenIds: [...s.screenIds], actionIds };
}

/** Why the action is no action of the public page, or null when it is one. */
export function publicProblem(def: Obj, actionId: string): SpecProblem | null {
    const surface = publicSurface(def);
    if (!surface.ok || !surface.actionIds?.has(actionId)) {
        return { error: 'This action is not on a public page of the app.', _fixHint: 'Wire it on a public screen, or test it as a persona with kind "action".', key: 'studio_tests.err_not_public' };
    }
    return refusedSteps(def, actionId);
}

function refusedSteps(def: Obj, actionId: string): SpecProblem | null {
    const policy = (nodeRequire('../../componentSpecs/stepRegistry.js') as { stepPolicy: (k: unknown, f: string) => string }).stepPolicy;
    const refused: string[] = [];
    walkSteps(ownAction(def, actionId), (step, path) => { if (policy(step.kind, 'public') === 'refuse') refused.push(`${path} (${String(step.kind)})`); });
    return refused.length ? { error: `A public page refuses ${refused.slice(0, 3).join(', ')}: a visitor never runs this action.`, key: 'studio_tests.err_public_refused', values: { steps: refused.slice(0, 3).join(', ') } } : null;
}

function check(def: Obj, target: Obj, args: Obj) {
    if (screenIdOf(target)) return checkScreenSpec(def, target, args, 'visitor');
    const id = actionIdOf(target);
    if (args.as !== undefined && args.as !== null) return { error: 'A public test acts as a visitor of the page: it has no as.', key: 'studio_tests.err_public_as' };
    const extra = unknownKeyProblem(args, ['name', 'scope', 'mock', 'given', 'expect'], 'spec');
    if (extra) return extra;
    const checked = actionTestKind.check(def, target, args);
    if ('error' in checked) return checked;
    return publicProblem(def, id) ?? checked;
}

async function run(c: Parameters<TestKind['run']>[0], t: Parameters<TestKind['run']>[1]): Promise<TestReport> {
    if (screenIdOf(t.target)) return runScreenTest(c, t, 'visitor');
    const smoke = onlyChecksOk(t.spec.expect);
    const id = actionIdOf(t.target);
    const def = c.target.def;
    const spec = actionTestKind.asRun ? actionTestKind.asRun(def, t.target, t.spec) : t.spec;
    const checked = normaliseTestSpec({ name: t.name, ...spec }, ownAction(def, id), id, { resolveCallee: (callee) => ownAction(def, callee) });
    if ('error' in checked) return staleReport(t, smoke, checked);
    const problem = publicProblem(def, id);
    if (problem) return staleReport(t, smoke, problem);
    if (!c.twin) return { ...reportBase(t, smoke), status: 'error', code: 'needs_twin', ms: 0, failures: [], error: 'A test of a public page runs in the test copy of the app, which this server does not have.' };
    return runPlanned(c, t, checked.spec, { actionId: id, def, as: { public: true }, gate: 'public' });
}

export const publicTestKind: TestKind = {
    ...actionTestKind,
    kind: 'public',
    specKeys: PUBLIC_SPEC_KEYS,
    isSmoke: spec => spec.baseline !== true && onlyChecksOk(spec.expect),
    readTarget(args) {
        const target = isObject(args.target) ? args.target : {};
        if (typeof target.screenId === 'string' || typeof args.screenId === 'string') {
            if (target.actionId !== undefined || args.actionId !== undefined) return { error: 'Choose one public page or one public action.' };
            const read = screenTestKind.readTarget(args);
            return 'error' in read ? read : { target: read.target, targetKey: `screen:${read.targetKey}` };
        }
        return actionTestKind.readTarget(args);
    },
    describe(target, def) {
        if (screenIdOf(target)) {
            const screen = (Array.isArray(def.screens) ? def.screens : []).find((x) => isObject(x) && x.id === screenIdOf(target)) as Obj | undefined;
            const name = screen && typeof screen.name === 'string' ? screen.name.trim() : '';
            return name ? { text: `The public page "${name}"`, key: 'studio_tests.label_public_page_named', values: { name } } : { text: 'A public page', key: 'studio_tests.label_public_page', values: {} as Record<string, string> };
        }
        const action = ownAction(def, actionIdOf(target));
        const name = action && typeof action.name === 'string' && action.name.trim() ? action.name.trim() : '';
        return name
            ? { text: `"${name}" on the public page`, key: 'studio_tests.label_public_named', values: { name } }
            : { text: 'An action on the public page', key: 'studio_tests.label_public', values: {} as Record<string, string> };
    },
    check,
    changedParts: (def, target, saved, next) => (screenIdOf(target) ? screenTestKind.changedParts(def, target, saved, next) : actionTestKind.changedParts(def, target, saved, next)),
    run,
};
