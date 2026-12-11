/**
 * The step paths of a saved test, pinned to stable step ids (stepIds.mts), so a test keeps
 * naming the same step after a step is inserted or removed before it.
 *
 *   pinTestSpec      as stored: each step path of the action (a mock key, an expectation's path)
 *                    becomes `@<sid>` plus what followed the step path
 *   resolveTestSpec  as run: each `@<sid>` becomes the step's CURRENT walker path again, so the
 *                    walker, the checks and the expectations keep reading plain paths
 *
 * Only the action's own steps are pinned; a path into a called action (`….call.steps[i]`) keeps
 * the callee's ordinals after the pinned call step. A sid that is gone stays `@<sid>`: the spec
 * check then calls the test stale, never a pass. A step without a sid keeps its path.
 */

import { stepIndex } from './stepIds.mts';
import type { IndexedStep } from './stepIds.mts';

type Obj = Record<string, unknown>;

export const PIN = '@';

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const follows = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}.`);

/** `path` with the longest step path of `steps` that carries a sid replaced by `@<sid>`. */
export function pinPath(path: string, steps: readonly IndexedStep[]): string {
    if (path.startsWith(PIN)) return path;
    let best: IndexedStep | null = null;
    for (const at of steps) {
        if (at.sid && follows(path, at.path) && (!best || at.path.length > best.path.length)) best = at;
    }
    return best ? `${PIN}${best.sid}${path.slice(best.path.length)}` : path;
}

/** `path` with a leading `@<sid>` replaced by that step's current path; unchanged when the sid is gone. */
export function resolvePath(path: string, bySid: ReadonlyMap<string, string>): string {
    if (!path.startsWith(PIN)) return path;
    const end = path.indexOf('.');
    const sid = path.slice(PIN.length, end === -1 ? undefined : end);
    const now = bySid.get(sid);
    return now === undefined ? path : `${now}${end === -1 ? '' : path.slice(end)}`;
}

function mapSpec(spec: unknown, fn: (path: string) => string): Obj {
    if (!isObject(spec)) return {};
    const out: Obj = { ...spec };
    if (isObject(spec.mock)) {
        const mock: Obj = {};
        for (const [key, value] of Object.entries(spec.mock)) mock[fn(key)] = value;
        out.mock = mock;
    }
    if (Array.isArray(spec.expect)) {
        out.expect = spec.expect.map((e) => (isObject(e) && typeof e.path === 'string' ? { ...e, path: fn(e.path) } : e));
    }
    return out;
}

/** The test spec as stored: its step paths pinned to the sids of `action`. */
export function pinTestSpec(spec: unknown, action: unknown): Obj {
    const steps = stepIndex(action);
    return mapSpec(spec, (p) => pinPath(p, steps));
}

/** The test spec (or app_save_test arguments) as run: every pinned path resolved against `action`. */
export function resolveTestSpec(spec: unknown, action: unknown): Obj {
    const bySid = new Map<string, string>();
    for (const at of stepIndex(action)) if (at.sid) bySid.set(at.sid, at.path);
    return mapSpec(spec, (p) => resolvePath(p, bySid));
}
