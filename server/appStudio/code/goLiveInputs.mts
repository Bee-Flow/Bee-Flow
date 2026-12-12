/**
 * What app code adds to the check before publication (goLive/): one input of the access contract
 * and two sections of "What changes". Imported for its registrations by goLive/gate.mts and
 * goLive/modelGate.mts, so every contract and every impact they build carries them.
 *
 *   contract input `codeEvents`   per role, the code events it can fire and the action each runs;
 *                                 per wiring, the steps that send data out of Bee Flow
 *                                 (codeReachPolicy.mts). A wiring a role newly reaches and a newly
 *                                 outbound wiring are `weaker` lines: each needs an acknowledgement,
 *                                 so publishing waits until a person confirms it.
 *   impact section `codeFiles`    the files of the pinned code tree, added, removed or changed
 *                                 (paths and hashes only, never content; the trees come from the
 *                                 gate's `codeTrees` dependency)
 *   impact section `codeSchemas`  the declared component schemas, per component and per part
 *
 * An app without code builds no value (null), so the contract of every other app is unchanged.
 */

import { createRequire } from 'node:module';
import { registerContractInput } from '../goLive/accessContract.mts';
import type { ContractLine, Direction } from '../goLive/accessContract.mts';
import { registerImpactSection } from '../goLive/impact.mts';
import type { Change, ImpactInput } from '../goLive/impact.mts';
import { roleKeysOf } from '../goLive/defWalk.mts';
import { codeWirings, hasCode, publicComponents } from '../codeReachPolicy.mts';
import type { CodeWiring } from '../codeReachPolicy.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export type CodeEventsValue = {
    /** role -> the wirings it can fire, `<key>-><actionId>`, sorted. */
    roles: Record<string, string[]>;
    /** wiring key -> its action and the outbound step kinds it reaches (only wirings that reach any). */
    outbound: Record<string, { actionId: string; steps: string[] }>;
    public: string[];
};

/** The ids of the nodes `role` does not see: hidden by the node, its section, its screen or an ancestor. */
function hiddenNodes(def: unknown, role: string): Set<string> {
    const { roleAllows } = nodeRequire('../runGateRules.js') as { roleAllows: (o: unknown, role: string) => boolean };
    const hidden = new Set<string>();
    const walk = (nodes: unknown, visible: boolean): void => {
        for (const node of listOf(nodes)) {
            if (!isObject(node)) continue;
            const seen = visible && roleAllows(node, role);
            if (!seen && typeof node.id === 'string') hidden.add(node.id);
            walk(node.children, seen);
        }
    };
    for (const screen of listOf(isObject(def) ? def.screens : undefined)) {
        if (!isObject(screen)) continue;
        for (const section of listOf(screen.sections)) {
            if (isObject(section)) walk(section.children, roleAllows(screen, role) && roleAllows(section, role));
        }
    }
    return hidden;
}

const reach = (w: CodeWiring): string => `${w.key}->${w.actionId}`;

/** The value of the contract input for one version (null without code). */
export function codeEventsOf(def: unknown, model: unknown): CodeEventsValue | null {
    if (!hasCode(def)) return null;
    const wirings = codeWirings(def);
    const roles: Record<string, string[]> = {};
    for (const role of roleKeysOf(def, model)) {
        const hidden = hiddenNodes(def, role);
        roles[role] = wirings.filter((w) => !hidden.has(w.nodeId)).map(reach).sort();
    }
    const outbound: CodeEventsValue['outbound'] = {};
    for (const w of wirings) if (w.outbound.length) outbound[w.key] = { actionId: w.actionId, steps: w.outbound };
    return { roles, outbound, public: publicComponents(def) };
}

const EMPTY: CodeEventsValue = { roles: {}, outbound: {}, public: [] };
const valueOf = (v: unknown): CodeEventsValue => (isObject(v) ? { ...EMPTY, ...(v as Partial<CodeEventsValue>) } : EMPTY);

function line(code: string, direction: Direction, role: string | null, subject: string, text: string): ContractLine {
    return { key: `${code}:${role ?? '-'}:${subject}`, code, direction, role, subject, text };
}

/** The lines between two values: a reach or an outbound wiring gained is weaker, one lost is stronger. */
export function compareCodeEvents(beforeRaw: unknown, afterRaw: unknown): ContractLine[] {
    const before = valueOf(beforeRaw);
    const after = valueOf(afterRaw);
    const out: ContractLine[] = [];
    for (const role of new Set([...Object.keys(before.roles), ...Object.keys(after.roles)])) {
        const was = new Set(before.roles[role] ?? []);
        const now = new Set(after.roles[role] ?? []);
        for (const r of now) if (!was.has(r)) out.push(line('code_event_gained', 'weaker', role, r, `The role "${role}" can now fire the code event ${r.replace('->', ', which runs the action ')}.`));
        for (const r of was) if (!now.has(r)) out.push(line('code_event_lost', 'stronger', role, r, `The role "${role}" can no longer fire the code event ${r.split('->')[0]}.`));
    }
    for (const [key, o] of Object.entries(after.outbound)) {
        const old = before.outbound[key];
        const fresh = !old || old.actionId !== o.actionId ? o.steps : o.steps.filter((s) => !old.steps.includes(s));
        if (fresh.length) out.push(line('code_outbound', 'weaker', null, key, `The code event ${key} runs the action "${o.actionId}", which sends data out of Bee Flow (${fresh.join(', ')}).`));
    }
    for (const name of after.public) {
        if (!before.public.includes(name)) out.push(line('code_public', 'weaker', 'public', name, `The code component "${name}" is now public: anonymous visitors see it (with its props only).`));
    }
    return out;
}

// ── "What changes": files and schemas ───────────────────────────────────────

export type TreeFile = { path: string; sha256: string };
export type CodeTrees = { before: TreeFile[] | null; after: TreeFile[] | null };

const treeOf = (def: unknown): string | null => (isObject(def) && isObject(def.code) && typeof def.code.tree === 'string' ? def.code.tree : null);

/** The pinned trees of the published version and the candidate, for the gate's `codeTrees` dependency. */
export function codeTreeRefs(publishedDef: unknown, def: unknown): { before: string | null; after: string | null } {
    return { before: treeOf(publishedDef), after: treeOf(def) };
}

/** The files section: per path added, removed or changed; one line when the trees are not at hand. */
export function codeFileChanges(input: ImpactInput & { codeTrees?: CodeTrees }): Change[] {
    const refs = codeTreeRefs(input.publishedDef, input.def);
    if (refs.before === refs.after) return [];
    const trees = input.codeTrees;
    if (!trees || (!trees.before && refs.before) || (!trees.after && refs.after)) {
        return [{ area: 'codeFile', id: '*', change: 'changed', text: 'The app code changed.', ...(refs.before ? { from: refs.before.slice(0, 19) } : {}), ...(refs.after ? { to: refs.after.slice(0, 19) } : {}) }];
    }
    return treeFileChanges(trees.before ?? [], trees.after ?? []);
}

/** Per path between two file lists: added, removed, or changed (another hash), sorted by path. */
export function treeFileChanges(before: TreeFile[], after: TreeFile[]): Change[] {
    const was = new Map(before.map((f) => [f.path, f.sha256]));
    const now = new Map(after.map((f) => [f.path, f.sha256]));
    const out: Change[] = [];
    for (const [path, sha] of now) {
        if (!was.has(path)) out.push({ area: 'codeFile', id: path, change: 'added', text: `File ${path} added.` });
        else if (was.get(path) !== sha) out.push({ area: 'codeFile', id: path, change: 'changed', text: `File ${path} changed.` });
    }
    for (const path of was.keys()) if (!now.has(path)) out.push({ area: 'codeFile', id: path, change: 'removed', text: `File ${path} removed.` });
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const PARTS = ['props', 'events', 'queries', 'vars', 'targets', 'public', 'phone', 'entry'] as const;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The schemas section: per component added, removed, or changed with the parts that changed. */
export function codeSchemaChanges(input: ImpactInput): Change[] {
    const decls = (def: unknown): Obj => (isObject(def) && isObject(def.codeComponents) ? def.codeComponents : {});
    const was = decls(input.publishedDef);
    const now = decls(input.def);
    const out: Change[] = [];
    for (const [name, d] of Object.entries(now)) {
        if (!Object.hasOwn(was, name)) { out.push({ area: 'codeSchema', id: name, change: 'added', text: `Component ${name} added.` }); continue; }
        const parts = PARTS.filter((p) => !same(isObject(d) ? d[p] : undefined, isObject(was[name]) ? (was[name] as Obj)[p] : undefined));
        if (parts.length) out.push({ area: 'codeSchema', id: name, change: 'changed', text: `Component ${name}: ${parts.join(', ')} changed.` });
    }
    for (const name of Object.keys(was)) if (!Object.hasOwn(now, name)) out.push({ area: 'codeSchema', id: name, change: 'removed', text: `Component ${name} removed.` });
    return out;
}

registerContractInput({ name: 'codeEvents', build: codeEventsOf, compare: compareCodeEvents });
registerImpactSection('codeFiles', codeFileChanges);
registerImpactSection('codeSchemas', codeSchemaChanges);
