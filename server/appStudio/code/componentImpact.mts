/**
 * Which code components a change since the last publication touches, for the fast round of the
 * tests (appTests/roundTier.mts): a component test runs when its component is touched.
 *
 * A component is touched when its declaration changed (or is new), or when a file in its import
 * closure changed: its entry file and everything that file imports, transitively, as the build
 * recorded it (the `imports` of the pinned build, buildWorker.mts). Without an import graph every
 * component counts as touched by any file change: a test is never left out on a guess.
 */

import { createRequire } from 'node:module';
import { codeComponentNodes, componentDecl, isObject } from './codeComponents.mts';
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;

const pinOf = (def: unknown): Obj => (isObject(def) && isObject(def.code) ? def.code : {});
const names = (def: unknown): string[] => (isObject(def) && isObject(def.codeComponents) ? Object.keys(def.codeComponents) : []);

/** An explicit placement, the only one, or the shared component when multiple placements exist. */
export function placementOf(def: Obj, component: string, nodeId?: string) {
    const matches = codeComponentNodes(def).filter(({ props }) => props.component === component && props.enabled !== false);
    if (nodeId !== undefined) return matches.find(({ node }) => node.id === nodeId);
    return matches.length === 1 ? matches[0] : undefined;
}

function designsOf(def: unknown) {
    const designs = new Map<string, unknown[]>();
    for (const { props, node } of codeComponentNodes(def)) {
        if (typeof props.component !== 'string' || props.enabled === false) continue;
        const instances = designs.get(props.component) || [];
        instances.push([node.id, props.design]);
        designs.set(props.component, instances);
    }
    return designs;
}

/** Every file `entry` reaches through `imports` (itself included). */
export function importClosure(entry: string, imports: Record<string, string[]>): Set<string> {
    const seen = new Set<string>();
    const todo = [entry];
    while (todo.length) {
        const file = todo.pop() as string;
        if (seen.has(file)) continue;
        seen.add(file);
        for (const next of Object.hasOwn(imports, file) ? imports[file] : []) todo.push(next);
    }
    return seen;
}

/** The paths whose text differs between two trees (added and removed included). */
export function changedFiles(before: Record<string, string>, after: Record<string, string>): Set<string> {
    const out = new Set<string>();
    for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) if (before[path] !== after[path]) out.add(path);
    return out;
}

/** Pure: the components of `def` touched since `publishedDef`, given the changed files and the import graph. */
export function componentsTouched(input: { publishedDef: unknown; def: unknown; changed: Set<string>; imports: Record<string, string[]> | null }): Set<string> {
    const out = new Set<string>();
    const before = designsOf(input.publishedDef);
    const after = designsOf(input.def);
    for (const name of names(input.def)) {
        const now = componentDecl(input.def, name) as Obj;
        const was = componentDecl(input.publishedDef, name);
        if (!was || JSON.stringify(was) !== JSON.stringify(now)) { out.add(name); continue; }
        if (now.visual === true && JSON.stringify(before.get(name)) !== JSON.stringify(after.get(name))) { out.add(name); continue; }
        if (!input.changed.size) continue;
        if (!input.imports) { out.add(name); continue; }
        const closure = importClosure(String(now.entry ?? ''), input.imports);
        if ([...input.changed].some((f) => closure.has(f))) out.add(name);
    }
    return out;
}

function defaultStore(): CodeStore {
    return (nodeRequire('../../stores/studioAppCode/index.mts') as { codeStore: () => CodeStore }).codeStore();
}

/** The touched components of an app, reading the two pinned trees and the current build's import graph. */
export async function touchedComponents(appId: string, publishedDef: unknown, def: unknown, store: CodeStore = defaultStore()): Promise<Set<string>> {
    if (!names(def).length) return new Set();
    const was = pinOf(publishedDef);
    const now = pinOf(def);
    let changed = new Set<string>();
    if (was.tree !== now.tree) {
        const before = typeof was.tree === 'string' ? await store.treeTexts(appId, was.tree) : {};
        const after = typeof now.tree === 'string' ? await store.treeTexts(appId, now.tree) : {};
        changed = before && after ? changedFiles(before, after) : new Set(['*']);
    }
    const build = typeof now.build === 'string' ? await store.getBuild(appId, now.build) : null;
    const imports = build && isObject(build.imports) && Object.keys(build.imports).length ? build.imports : null;
    return componentsTouched({ publishedDef, def, changed, imports: changed.has('*') ? null : imports });
}

/** A different type contract, rule revision or dependency can produce identical JS. */
export function testedProject(def: unknown) {
    const pin = pinOf(def);
    return {
        build: typeof pin.build === 'string' ? pin.build : null,
        bundle: typeof pin.bundle === 'string' ? pin.bundle : null,
    };
}

/** A result that predates build-level provenance runs again before it can count. */
export function ranOnOtherBundle(touch: unknown, def: unknown): boolean {
    const now = testedProject(def);
    return !now.build || !now.bundle || !isObject(touch) || touch.build !== now.build || touch.bundle !== now.bundle;
}
