/**
 * The AI builder tools for an app's code components (builderTools/tools/app_code_*.js): list, read,
 * write, edit and delete the files of the code tree, declare a component's schema, build, show the
 * types a component is checked against, turn a react_block into a code component, make a code
 * screen (./codeScreen.mts) and draw one component on its own (./codeRender.mts).
 *
 * Every tool refuses with a sentence while code components are off (codePolicy.mts) and while the
 * app is not saved yet (the code is stored next to the app, by its id). Each change to a file or a
 * schema builds the code at once and pins the outcome in the definition (`code`), so the answer
 * carries the build with its first diagnostics: fix them and change the file again.
 */

import { applySourceEdits, SourceEditFailure, sourceEditsProblem, type SourceEdit } from '../../utils/sourceEdits.mts';
import { codeComponentsRefusal, draftOrgId } from '../codePolicy.mts';
import { adoptCanonical, ops, unknownAction, UNKNOWN_ACTION_HINT } from '../builderTools/blockToolShared.mts';
import { buildAndPin, captureCodePart, codeFileProblem, defaultCodeStore, writeCodeFile, type CodeCtx } from './codeTree.mts';
import { packTree, unpackTree } from './treeArchive.mts';
import { replaceTree } from './treeReplace.mts';
import { canonCodeComponents, componentDecl, COMPONENTS_DIR, isComponentName, isMemberName, isObject } from './codeComponents.mts';
import { renameCodeProp } from '../../shared/appDefinition/codeOps.mjs';
import { codeComponentEnvTypes } from './envTypes.mts';
import { frameModules } from './vendorPackage.mts';
import { buildRefusal } from './buildBudget.mts';
import { upsertCodeScreen } from './codeScreen.mts';
import { readJourney, VIEWPORTS } from '../testJourney.mts';
import { renderCodeComponent } from './codeRender.mts';
import { fitsWidth, type ComponentWidth } from '../../shared/appCode/componentWidth.mts';
import { takeTurnRender } from '../screenRenderer.mts';
import { mockProblems, valueProblems } from './componentValues.mts';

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
async function rebuilt(wrap: CodeToolWrap, extra: Obj = {}, budgetTaken = false): Promise<Obj> {
    const next = structuredClone(wrap.def);
    const over = budgetTaken ? null : await buildRefusal(wrap.userId);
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

/**
 * Create-only shortcut for an AI writing the whole TSX file. The contract still goes through
 * the ordinary canonicalizer and the resulting component has no capabilities until placed.
 * Sending an entry in the same call avoids compiling an intentionally missing file first.
 */
async function newComponent(wrap: CodeToolWrap, next: Obj, name: string, a: Obj): Promise<Obj> {
    const all = isObject(next.codeComponents) ? next.codeComponents : {};
    if (Object.hasOwn(all, name)) return fail(`${name} is already declared.`, 'Use app_code_read and app_code_edit for the existing file. Omit source to edit the schema.');
    if (a.remove || a.renameProp || a.entry || a.public) return fail('Use source only to create a new internal component with its default entry. Make any other change separately.');
    if (typeof a.source !== 'string' || !a.source.trim()) return fail('source is the full TSX entry with a default export.');
    const { decl, hints } = cleanDecl(name, a);
    if (!decl || hints.length) return fail(`Check the schema of ${name}. ${hints.join(' ')}`);
    const path = String(decl.entry);
    const over = await buildRefusal(wrap.userId);
    if (over) return fail(over);
    const written = await writeCodeFile(ctxOf(wrap), path, a.source, { origin: 'ai', expectedVersion: 0 });
    if (!written.ok) return 'error' in written ? fail(written.error)
        : fail(`${path} already exists. Nothing was changed.`, 'Read it first. To keep it, declare the component without source.');
    next.codeComponents = { ...all, [name]: decl };
    wrap.def = next;
    return rebuilt(wrap, { component: name, path, version: written.fileVersion, schema: decl }, true);
}

export const declareComponent = guarded(async (wrap, a) => {
    const name = str(a.name);
    if (!isComponentName(name)) return fail('name is a PascalCase component name, such as OrderTimeline.');
    const renamed = withRenamedProp(wrap.def, name, a.renameProp);
    if ('error' in renamed) return renamed;
    const next = structuredClone(renamed.def);
    if (a.source !== undefined) return newComponent(wrap, next, name, a);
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

// ── app_code_screen ────────────────────────────────────────────────────────────────────────

/** Make a code screen (a whole screen written as one code component) or change one: ./codeScreen.mts. */
export const codeScreen = guarded(async (wrap, a) => {
    const issue = unknownAction(a.events, wrap.def);
    if (issue) return fail(issue, UNKNOWN_ACTION_HINT);
    const made = upsertCodeScreen(wrap.def, a);
    if ('error' in made) return made;
    return adoptCanonical(wrap, made.def, { screenId: made.screenId, nodeId: made.nodeId, created: made.created });
});

// ── app_code_render ────────────────────────────────────────────────────────────────────────

function renderStatus(errors: string[], stopped: boolean): string {
    if (errors.length) return `Errors while drawing (${errors.length}):\n- ${errors.slice(0, 10).join('\n- ')}`;
    return stopped ? 'The interaction check failed.' : 'No errors while drawing.';
}

function widthReport(layout: ComponentWidth | undefined) {
    if (!layout) return [];
    if (fitsWidth(layout)) return [`Content fits the component width of ${layout.available}px.`];
    return [`Horizontal overflow: ${layout.content}px of content in ${layout.available}px. Wrap controls, shrink grid tracks or put wide tables in their own scroll area. Retest the same viewport.`];
}

/** One component drawn on its own with values and mocks (./codeRender.mts), as an image with what it showed and called. */
export const renderComponent = guarded(async (wrap, a) => {
    const name = str(a.component);
    const decl = componentDecl(wrap.def, name);
    if (!decl) return fail(`No code component ${JSON.stringify(name)} is declared.`, 'app_code_list shows the components.');
    const values = isObject(a.values) ? a.values : {};
    const wrong = [...valueProblems(decl, values, wrap.dataModel), ...mockProblems(decl, a.mocks)].map((p) => p.message);
    if (wrong.length) return fail(wrong.join(' '), 'Give each prop a value of its declared type (a binding prop a list of rows); mocks is { queries, events, vars } by declared name.');
    const journey = readJourney(a.journey, 'component');
    if ('error' in journey) return fail(journey.error, 'Name controls by their unique accessible label and fields by their label or placeholder.');
    // The same headless browser as app_screenshot, and the same renders per turn (screenRenderer.mts).
    const spent = takeTurnRender(wrap as CodeToolWrap & { _screenshotsThisTurn?: number });
    if (spent) return { content: spent };
    const app = { id: wrap.appId as string, userId: String(wrap.userId ?? ''), organizationId: wrap.orgId ?? null };
    const shot = await renderCodeComponent({ app, def: wrap.def, component: name, values, mocks: isObject(a.mocks) ? a.mocks : {}, journey, viewport: VIEWPORTS.includes(str(a.viewport)) ? str(a.viewport) : 'desktop' });
    if (!shot.ok) return { content: `Not drawn: ${shot.reason}` };
    const calls = shot.calls.map((c) => `${c.op}:${c.name}`);
    const parts = [
        `${name} drawn on its own (${shot.width}x${shot.height}), with the given values and the fake broker; nothing was read or sent.`,
        ...(shot.interaction ? [`Step ${shot.interaction.index + 1} could not use "${shot.interaction.target}". Check that the label is visible, unique and enabled. The rest of the steps did not run.`] : []),
        `Calls it made: ${calls.length ? calls.slice(0, 20).join(', ') : 'none'}.`,
        ...widthReport(shot.layout),
        renderStatus(shot.errors, !!shot.interaction),
    ];
    return { content: parts.join('\n\n'), ...(shot.interaction ? { failedStep: shot.interaction.index + 1 } : {}), text: shot.text.slice(0, 1000), calls, _screenshotDataUrl: shot.dataUrl, _screenshotCaption: `Code component · ${name}` };
});

// ── app_code_export / app_code_import ────────────────────────────────────────────────────────

/** The code tree the draft pins (else the working tree) as a .tar.gz, base64 (./treeArchive.mts). */
export const exportCode = guarded(async (wrap) => {
    const files = await captureCodePart(wrap.appId as string, defaultCodeStore(), wrap.def);
    if (!files.length) return fail('This app has no code files yet.');
    const archive = packTree(files);
    return { format: 'tar+gzip', encoding: 'base64', files: files.length, bytes: archive.length, archive: archive.toString('base64') };
});

/**
 * An archive becomes the working tree, whole or not at all (./treeArchive.mts checks every file
 * first): a build that may not start now refuses it before anything is written; a write that fails
 * puts the working tree back as it was. Then the code is built again and pinned.
 */
export const importCode = guarded(async (wrap, a) => {
    const encoded = str(a.archive);
    if (!encoded) return fail('archive is the .tar.gz of the code, base64.', 'app_code_export gives one.');
    const unpacked = unpackTree(Buffer.from(encoded, 'base64'));
    if ('error' in unpacked) return fail(unpacked.error);
    const over = await buildRefusal(wrap.userId);
    if (over) return fail(`Nothing was imported. ${over}`);
    const written = await replaceTree(ctxOf(wrap), unpacked.files);
    if (written) return fail(`Nothing was imported: ${written}`, 'Fix the archive and import it again.');
    return rebuilt(wrap, { imported: unpacked.files.length, ...(unpacked.warnings.length ? { warnings: unpacked.warnings } : {}) }, true);
});
