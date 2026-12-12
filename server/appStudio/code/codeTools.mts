/**
 * The AI builder tools for an app's code components (builderTools/tools/app_code_*.js): list, read,
 * write, edit and delete the files of the code tree, declare a component's schema, build, show the
 * types a component is checked against, and turn a react_block into a code component.
 *
 * Every tool refuses with a sentence while code components are off (codePolicy.mts) and while the
 * app is not saved yet (the code is stored next to the app, by its id). Each change to a file or a
 * schema builds the code at once and pins the outcome in the definition (`code`), so the answer
 * carries the build with its first diagnostics: fix them and change the file again.
 */

import { applySourceEdits, SourceEditFailure, sourceEditsProblem, type SourceEdit } from '../../utils/sourceEdits.mts';
import { codeComponentsRefusal, draftOrgId } from '../codePolicy.mts';
import { adoptCanonical, ops } from '../builderTools/blockToolShared.mts';
import { buildAndPin, codeFileProblem, defaultCodeStore, writeCodeFile, type CodeCtx } from './codeTree.mts';
import { canonCodeComponents, COMPONENTS_DIR, isComponentName, isMemberName, isObject } from './codeComponents.mts';
import { renameCodeProp } from '../../shared/appDefinition/codeOps.mjs';
import { codeComponentEnvTypes } from './envTypes.mts';
import { frameModules } from './vendorPackage.mts';
import { buildRefusal } from './buildBudget.mts';

type Obj = Record<string, unknown>;
export type CodeToolWrap = { def: Obj; appId?: string | null; orgId?: string | null; userId?: string; dataModel?: unknown };
type ToolError = { error: string; _fixHint?: string };

const READ_LINES_MAX = 400;

const fail = (error: string, fixHint?: string): ToolError => (fixHint ? { error, _fixHint: fixHint } : { error });
const argsOf = (args: unknown): Obj => (isObject(args) ? args : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Why the tool may not run now, or null. */
async function refusal(wrap: CodeToolWrap): Promise<ToolError | null> {
    const off = await codeComponentsRefusal(await draftOrgId(wrap));
    if (off) return fail(off, 'Build this part from catalog components instead, or ask the operator to turn code components on.');
    if (!wrap.appId) return fail('The app is not saved yet; its code is stored with it.', 'Make any change that saves the app first (app_set_meta), then write the code.');
    return null;
}

function ctxOf(wrap: CodeToolWrap): CodeCtx {
    return { appId: wrap.appId as string, orgId: wrap.orgId ?? null, userId: wrap.userId ?? null, def: wrap.def, dataModel: wrap.dataModel };
}

/** Build, pin in the draft, and answer with the build. */
async function rebuilt(wrap: CodeToolWrap, extra: Obj = {}): Promise<Obj> {
    const next = structuredClone(wrap.def);
    const over = await buildRefusal(wrap.userId);
    if (over) {
        const kept = adoptCanonical(wrap, next, { ...extra, build: null });
        kept._fixHint = over;
        return kept;
    }
    const report = await buildAndPin({ ...ctxOf(wrap), def: next });
    const result = adoptCanonical(wrap, next, { ...extra, build: report });
    if (report.status !== 'ok') result._fixHint = 'Fix the first diagnostics (file:line, TypeScript code), change the file again, and repeat until build.status is "ok".';
    return result;
}

type Guarded = (wrap: CodeToolWrap, a: Obj) => Promise<Obj>;
const guarded = (fn: Guarded) => async (wrap: CodeToolWrap, args: unknown): Promise<Obj> => (await refusal(wrap)) || fn(wrap, argsOf(args));

export const listCode = guarded(async (wrap) => {
    const store = defaultCodeStore();
    const files = (await store.listFiles(wrap.appId as string)).map((f) => ({ path: f.path, size: f.size, version: f.fileVersion, origin: f.origin }));
    const pin = isObject(wrap.def.code) ? wrap.def.code : {};
    const build = typeof pin.build === 'string' ? await store.getBuild(wrap.appId as string, pin.build) : null;
    const components = Object.entries(isObject(wrap.def.codeComponents) ? wrap.def.codeComponents : {}).map(([name, d]) => ({ name, entry: isObject(d) ? d.entry : null }));
    return {
        files, components,
        build: build ? { buildId: build.buildId, status: build.status, diagnostics: build.diagnostics.slice(0, 20) } : null,
    };
});

export const readCode = guarded(async (wrap, a) => {
    const path = str(a.path);
    const file = await defaultCodeStore().readFile(wrap.appId as string, path);
    if (!file) return fail(`No file ${JSON.stringify(path)}.`, 'app_code_list shows the files there are.');
    const lines = file.text.split('\n');
    const from = Math.max(1, Number.isInteger(a.from) ? Number(a.from) : 1);
    const to = Math.min(lines.length, Number.isInteger(a.to) ? Number(a.to) : from + READ_LINES_MAX - 1, from + READ_LINES_MAX - 1);
    const text = lines.slice(from - 1, to).map((l, i) => `${from + i}| ${l}`).join('\n');
    return { path, version: file.fileVersion, lines: lines.length, from, to, text };
});

async function writeAndBuild(wrap: CodeToolWrap, path: string, text: string, expectedVersion?: number): Promise<Obj> {
    const out = await writeCodeFile(ctxOf(wrap), path, text, { expectedVersion, origin: 'ai' });
    if (!out.ok) {
        if ('error' in out) return fail(out.error);
        return fail(`The file changed since you read it (version ${out.current ?? 'none'} is there now); nothing was written.`, 'Read it again with app_code_read and repeat the change.');
    }
    return rebuilt(wrap, { path, version: out.fileVersion });
}

const versionArg = (v: unknown): number | undefined => (Number.isInteger(v) && Number(v) >= 0 ? Number(v) : undefined);

export const writeCode = guarded(async (wrap, a) => {
    const problem = codeFileProblem(a.path, a.text);
    if (problem) return fail(problem);
    return writeAndBuild(wrap, str(a.path), str(a.text), versionArg(a.version));
});

export const editCode = guarded(async (wrap, a) => {
    const path = str(a.path);
    const problem = sourceEditsProblem(a.edits);
    if (problem) return fail(problem);
    const file = await defaultCodeStore().readFile(wrap.appId as string, path);
    if (!file) return fail(`No file ${JSON.stringify(path)}.`, 'Create it with app_code_write.');
    const expected = versionArg(a.version);
    if (expected !== undefined && expected !== file.fileVersion) return fail(`The file is at version ${file.fileVersion}, not ${expected}; nothing was changed.`, 'Read it again with app_code_read.');
    let text: string;
    try {
        text = applySourceEdits(file.text, a.edits as SourceEdit[], `app_code_read { path: ${JSON.stringify(path)} }`);
    } catch (e) {
        if (e instanceof SourceEditFailure) return fail(e.message, e.fixHint);
        throw e;
    }
    return writeAndBuild(wrap, path, text, file.fileVersion);
});

export const deleteCode = guarded(async (wrap, a) => {
    const path = str(a.path);
    const out = await defaultCodeStore().deleteFile(wrap.appId as string, path);
    if (!out.ok) return fail(`No file ${JSON.stringify(path)}.`, 'app_code_list shows the files there are.');
    return rebuilt(wrap, { deleted: path });
});

/** The declaration as the canonicalizer keeps it, with what it dropped as hints. */
function cleanDecl(name: string, raw: Obj): { decl?: Obj; hints: string[] } {
    const hints: string[] = [];
    const out = canonCodeComponents({ [name]: raw }, (_code, path, message) => hints.push(`${path}: ${message}`));
    return { decl: isObject(out) && isObject(out[name]) ? out[name] : undefined, hints };
}

const DECL_KEYS = ['label', 'category', 'icon', 'description', 'entry', 'props', 'events', 'queries', 'vars', 'targets', 'public', 'phone'];

/** The definition with `renameProp: { from, to }` applied (declaration and every instance), or an error. */
function withRenamedProp(def: Obj, name: string, rename: unknown): { def: Obj } | ToolError {
    if (rename === undefined) return { def };
    if (!isObject(rename) || !isMemberName(rename.from) || !isMemberName(rename.to)) return fail('renameProp is { from: "<old prop>", to: "<new prop>" }, both plain identifiers.');
    return { def: renameCodeProp(def, name, rename.from, rename.to) as Obj };
}

export const declareComponent = guarded(async (wrap, a) => {
    const name = str(a.name);
    if (!isComponentName(name)) return fail('name is a PascalCase component name, such as OrderTimeline.');
    const renamed = withRenamedProp(wrap.def, name, a.renameProp);
    if ('error' in renamed) return renamed;
    const next = structuredClone(renamed.def);
    const all: Obj = isObject(next.codeComponents) ? next.codeComponents : {};
    if (a.remove === true) {
        delete all[name];
    } else {
        const raw: Obj = { ...(isObject(all[name]) ? all[name] : {}) };
        for (const key of DECL_KEYS) if (a[key] !== undefined) raw[key] = a[key];
        const { decl, hints } = cleanDecl(name, raw);
        if (!decl) return fail(`The schema of ${name} is not usable: ${hints.join(' ')}`);
        all[name] = decl;
    }
    next.codeComponents = all;
    wrap.def = next;
    return rebuilt(wrap, { component: name, schema: all[name] ?? null });
});

export const buildCode = guarded(async (wrap) => rebuilt(wrap));

export const componentTypes = guarded(async (wrap, a) => {
    const all = isObject(wrap.def.codeComponents) ? wrap.def.codeComponents : {};
    const name = str(a.component);
    if (name && !isObject(all[name])) return fail(`No component ${JSON.stringify(name)} is declared.`, 'Declare it first with app_code_component.');
    const components = name ? { [name]: all[name] } : all;
    return { types: codeComponentEnvTypes({ components, dataModel: wrap.dataModel }), modules: frameModules() };
});

// ── app_code_promote_block ─────────────────────────────────────────────────────────────────

/** A prop of the schema for an input of a react_block. */
function propFor(binding: unknown): Obj {
    if (isObject(binding) && binding.kind === 'records' && typeof binding.tableId === 'string') {
        return { type: 'binding', bindingKinds: ['records'], shape: { table: binding.tableId } };
    }
    if (isObject(binding) && binding.kind === 'static') {
        const v = binding.value;
        return { type: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string' };
    }
    return { type: 'string' };
}

/** The schema and the instance a react_block becomes. */
function promoted(name: string, block: Obj): { decl: Obj; instance: Obj } {
    const inputs = isObject(block.inputs) ? block.inputs : {};
    const events = isObject(block.events) ? block.events : {};
    const props = Object.fromEntries(Object.entries(inputs).map(([k, b]) => [k, propFor(b)]));
    const wired = Object.fromEntries(Object.entries(events).filter(([, id]) => typeof id === 'string'));
    return {
        decl: { label: name, entry: `${COMPONENTS_DIR}${name}/index.tsx`, props, events: Object.fromEntries(Object.keys(events).map((k) => [k, {}])) },
        instance: { component: name, values: inputs, events: wired, enabled: true },
    };
}

export const promoteBlock = guarded(async (wrap, a) => {
    const name = str(a.name);
    const nodeId = str(a.nodeId);
    if (!isComponentName(name)) return fail('name is a PascalCase component name, such as OrderTimeline.');
    const next = structuredClone(wrap.def);
    const found = ops.findNode(next, nodeId);
    if (!found || found.node.type !== 'react_block') return fail(`No react_block with id ${JSON.stringify(nodeId)}.`, 'app_find_nodes { type: "react_block" } lists them.');
    const all: Obj = isObject(next.codeComponents) ? next.codeComponents : {};
    if (all[name]) return fail(`A component ${name} is declared already.`, 'Pick another name.');
    const block = isObject(found.node.props) && isObject(found.node.props.block) ? found.node.props.block : {};
    const { decl, instance } = promoted(name, block);
    const write = await writeCodeFile(ctxOf(wrap), decl.entry as string, str(block.source), { expectedVersion: 0, origin: 'ai' });
    if (!write.ok) return fail('error' in write ? write.error : `${decl.entry} exists already; nothing was changed.`, 'Pick another name.');
    all[name] = cleanDecl(name, decl).decl ?? decl;
    next.codeComponents = all;
    found.node.type = 'code_component';
    found.node.props = instance;
    wrap.def = next;
    const notes = typeof block.css === 'string' && block.css ? ['The block\'s stylesheet was not carried over: style the component inside its code.'] : [];
    return rebuilt(wrap, { component: name, nodeId, entry: decl.entry, notes });
});
