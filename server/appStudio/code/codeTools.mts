/**
 * Studio's code tools manage versioned sources and component declarations,
 * build proposals, create screens and render individual components.
 *
 * Every tool refuses with a sentence while code components are off (codePolicy.mts) and while the
 * app is not saved yet (the code is stored next to the app, by its id). Each change to a file or a
 * schema builds the code at once and pins the outcome in the definition (`code`), so the answer
 * carries the build with its first diagnostics: fix them and change the file again.
 */

import { isDeepStrictEqual } from 'node:util';
import { expiredRepair, REPAIR_HINT, readProjectFile, prepareProjectEdit, refusedEditPath, rememberRejection, repairedBatch, repairDefinition, repairReminder, settleRepair } from './projectRepair.mts';
import { codeComponentsRefusal, draftOrgId } from '../codePolicy.mts';
import { adoptCanonical, ops, unknownAction, UNKNOWN_ACTION_HINT } from '../builderTools/blockToolShared.mts';
import { buildAndPin, captureCodePart, codeFileProblem, defaultCodeStore, writeCodeFile, type WriteResult, type CodeCtx, type BuildReport } from './codeTree.mts';
import { ISOLATION_CODE, ISOLATION_MESSAGE } from './compilerProcess.mts';
import { changePlacement, inspectPlacement } from './visualAssistant.mts';
import { proposeProject, visualDeclarations, type ProjectEdit } from './visualProject.mts';
import { extraFiles, projectMap, versionArg } from './projectModules.mts';
import { STRUCTURE_GUIDE } from './projectStructure.mts';
import { visualDraft } from './visualDraft.mts';
import { OutdatedProject, proposalFiles } from './visualDraftFiles.mts';
import { packTree, unpackTree } from './treeArchive.mts';
import { replaceTree } from './treeReplace.mts';
import { canonCodeComponents, componentDecl, COMPONENTS_DIR, isComponentName, isMemberName, isObject } from './codeComponents.mts';
import { renameCodeProp } from '../../shared/appDefinition/codeOps.mjs';
import { codeComponentEnvTypes } from './envTypes.mts';
import { frameModules, refreshVendorSettings } from './vendorPackage.mts';
import { buildRefusal } from './buildBudget.mts';
import { upsertCodeScreen } from './codeScreen.mts';
import { readJourney, VIEWPORTS } from '../testJourney.mts';
import { renderCodeComponent, renderReport } from './codeRender.mts';
import { takeTurnRender } from '../screenRenderer.mts';
import { mockProblems, valueProblems } from './componentValues.mts';

type Obj = Record<string, unknown>;
export type CodeToolWrap = { def: Obj; appId?: string | null; orgId?: string | null; userId?: string; dataModel?: unknown };
type ToolError = { error: string; _fixHint?: string };

const fail = (error: string, fixHint?: string): ToolError => (fixHint ? { error, _fixHint: fixHint } : { error });
const argsOf = (args: unknown): Obj => (isObject(args) ? args : {});
const declarations = (def: Obj): Obj => isObject(def.codeComponents) ? def.codeComponents : {};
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

function buildHint(build: BuildReport | undefined, fallback: string): string {
    return build?.diagnostics.some(d => d.code === ISOLATION_CODE)
        ? `${ISOLATION_MESSAGE} Keep the current code. Do not retry until the isolated compiler is available.`
        : fallback;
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
    if (report.status !== 'ok') result._fixHint = buildHint(report, 'Fix the first diagnostics (file:line, TypeScript code), change the file again, and repeat until build.status is "ok".');
    return result;
}

type Guarded = (wrap: CodeToolWrap, a: Obj) => Promise<Obj>;
const visualProject = (wrap: CodeToolWrap) => !!visualDraft(wrap) || visualDeclarations(wrap.def).length > 0;
const guarded = (fn: Guarded, scope?: 'repair') => async (wrap: CodeToolWrap, args: unknown): Promise<Obj> => {
    try {
        const a = argsOf(args);
        const off = await refusal(wrap);
        if (off) return off;
        if (a.repairId !== undefined && !scope) return fail('Only app_code_read, app_code_types and app_code_edit accept repairId.');
        return await fn(wrap, a);
    } catch (error) {
        if (error instanceof OutdatedProject) return fail(error.message);
        throw error;
    }
};

export const listCode = guarded(async (wrap, a) => {
    if (a.nodeId) return inspectPlacement(wrap, a);
    const store = proposalFiles(wrap);
    const files = await store.listFiles(wrap.appId as string);
    const pin = isObject(wrap.def.code) ? wrap.def.code : {};
    const build = typeof pin.build === 'string' ? await store.getBuild(wrap.appId as string, pin.build) : null;
    return {
        ...repairReminder(wrap),
        ...projectMap(files, wrap.def, a),
        build: build ? { buildId: build.buildId, status: build.status, diagnostics: build.diagnostics.slice(0, 20) } : null,
    };
});

export const readCode = guarded(readProjectFile, 'repair');

const splitModule = (error: string) => ({ ...fail(error, STRUCTURE_GUIDE), reason: 'structure' });

/** One proposal, one compiler pass, one change in the editor's undo history. */
async function propose(wrap: CodeToolWrap, def: Obj, edits: ProjectEdit[], extra: Obj, origin: 'ai' | 'import' = 'ai'): Promise<Obj> {
    const over = await buildRefusal(wrap.userId);
    if (over) return fail(over);
    const out = await proposeProject({ ...ctxOf(wrap), def, store: proposalFiles(wrap) }, edits, origin);
    if (!out.ok) {
        const rejectedPath = refusedEditPath(extra, out);
        if (out.structure) return { ...splitModule(out.error), rejectedPath };
        const repair = rememberRejection(wrap, extra, out.build, out.rejected);
        const hint = repair ? REPAIR_HINT : 'No changes were applied. Check the diagnostics and the current files, correct the proposal and submit it as a whole.';
        return { ...fail(out.error, buildHint(out.build, hint)), ...repair, rejectedPath, build: out.build };
    }
    const file = out.files.find(f => f.path === extra.path);
    const result = adoptCanonical(wrap, { ...def, code: out.pin }, { ...extra, build: out.build, version: file?.fileVersion });
    const draft = visualDraft(wrap);
    if (draft && !result.error) {
        draft.files = out.files;
        if (out.writtenFiles.length) result.writtenFiles = out.writtenFiles;
        settleRepair(wrap);
    }
    return result;
}

async function writeAndBuild(wrap: CodeToolWrap, path: string, text: string, expectedVersion?: number, files: ProjectEdit[] = []): Promise<Obj> {
    if (files.length && !visualProject(wrap)) return fail('Create a component with app_code_component and its files together.');
    if (visualProject(wrap)) {
        return propose(wrap, wrap.def, [{ path, text, version: expectedVersion ?? 0 }, ...files], { path });
    }
    const out = await writeCodeFile(ctxOf(wrap), path, text, { expectedVersion, origin: 'ai' });
    if (!out.ok) {
        if ('error' in out) return out.reason === 'structure' ? splitModule(out.error) : fail(out.error);
        return fail(`The file changed since you read it (version ${out.current ?? 'none'} is there now); nothing was written.`, 'Read it again with app_code_read and repeat the change.');
    }
    return rebuilt(wrap, { path, version: out.fileVersion });
}

export const writeCode = guarded(async (wrap, a) => {
    const problem = codeFileProblem(a.path, a.text);
    if (problem) return fail(problem);
    const expected = versionArg(a.version);
    if (a.version !== undefined && expected === undefined) {
        return fail('Supply the active file version or 0 to create a file.', 'Read the active file without repairId. Rejected versions require app_code_edit with repairId.');
    }
    const files = extraFiles(a.files, str(a.path));
    if (!files) return fail('Supply at most 64 additional files, each with a path, text and optional version.');
    return writeAndBuild(wrap, str(a.path), str(a.text), expected, files);
});

export const editCode = guarded(async (wrap, a) => {
    const path = str(a.path);
    const edit = await prepareProjectEdit(wrap, path, a);
    if ('error' in edit) return edit;
    if (a.repairId !== undefined) {
        if (a.files !== undefined && (!Array.isArray(a.files) || a.files.length)) return fail('Edit one rejected file at a time with repairId. The original related files are already included.');
        const batch = await repairedBatch(wrap, a.repairId, path, edit.text);
        if (!batch) return expiredRepair();
        const result = await propose(wrap, batch.def, batch.edits, batch.target);
        return { ...result, repairTarget: { path: batch.target.path, component: batch.target.component } };
    }
    const files = extraFiles(a.files, path);
    if (!files) return fail('Supply at most 64 related modules with path, text and optional version.');
    return writeAndBuild(wrap, path, edit.text, edit.fileVersion, files);
}, 'repair');

export const deleteCode = guarded(async (wrap, a) => {
    const path = str(a.path);
    if (visualProject(wrap)) return propose(wrap, wrap.def, [{ path, text: null }], { deleted: path });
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

const DECL_KEYS = ['label', 'category', 'icon', 'description', 'entry', 'props', 'events', 'queries', 'vars', 'targets', 'routeParams', 'public', 'phone'];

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
    const all = declarations(next);
    if (Object.hasOwn(all, name)) {
        return { ...fail(`${name} is already declared.`, 'Use app_code_read and app_code_edit for the existing file. Omit source to edit the schema.'), reason: 'already_declared' };
    }
    if (a.remove || a.renameProp || a.entry || a.public) return fail('Use source only to create a new internal component with its default entry. Make any other change separately.');
    if (typeof a.source !== 'string' || !a.source.trim()) return fail('source is the full TSX entry with a default export.');
    const { decl, hints } = cleanDecl(name, { ...a, visual: true });
    if (!decl || hints.length) return fail(`Check the schema of ${name}. ${hints.join(' ')}`);
    const path = String(decl.entry);
    const files = extraFiles(a.files, path);
    if (!files || files.some(f => f.version !== 0)) return fail('Provide up to 64 new files with path and text. Existing files are unchanged.');
    next.codeComponents = { ...all, [name]: decl };
    return propose(wrap, next, [{ path, text: a.source, version: 0 }, ...files], { component: name, path, schema: decl });
}

async function proposeSchema(wrap: CodeToolWrap, next: Obj, name: string, rawFiles: unknown) {
    const before = componentDecl(wrap.def, name);
    const schema = componentDecl(next, name);
    const files = extraFiles(rawFiles, str(schema?.entry));
    if (!files) return fail('Check the additional files and their versions.');
    const result = await propose(wrap, next, files, { component: name, schema });
    if (before && !result.error && !isDeepStrictEqual(before, componentDecl(wrap.def, name))) result.schemaChanged = true;
    return result;
}

export const declareComponent = guarded(async (wrap, a) => {
    const name = str(a.name);
    if (!isComponentName(name)) return fail('name is a PascalCase component name, such as OrderTimeline.');
    if (a.editPart !== undefined) return changePlacement(wrap, name, a.editPart);
    const renamed = withRenamedProp(wrap.def, name, a.renameProp);
    if ('error' in renamed) return renamed;
    const next = structuredClone(renamed.def);
    if (a.source !== undefined) return newComponent(wrap, next, name, a);
    const all: Obj = declarations(next);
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
    if (visualProject(wrap)) return proposeSchema(wrap, next, name, a.files);
    wrap.def = next;
    return rebuilt(wrap, { component: name, schema: all[name] ?? null });
});

export const buildCode = guarded(async (wrap) => visualProject(wrap)
    ? propose(wrap, wrap.def, [], repairReminder(wrap)) : rebuilt(wrap));

export const componentTypes = guarded(async (wrap, a) => {
    const definition = a.repairId === undefined ? wrap.def : repairDefinition(wrap, a.repairId);
    if (!definition) return expiredRepair();
    const all = declarations(definition);
    const name = str(a.component);
    if (name && !isObject(all[name])) return fail(`No component ${JSON.stringify(name)} is declared.`, 'Declare it first with app_code_component.');
    const components = name ? { [name]: all[name] } : all;
    await refreshVendorSettings(true);
    return { types: codeComponentEnvTypes({ components, dataModel: wrap.dataModel, definition }), modules: frameModules() };
}, 'repair');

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

function promotionFailure(write: Exclude<WriteResult, { ok: true }>, path: string) {
    if ('error' in write && write.reason === 'structure') return splitModule(write.error);
    return fail('error' in write ? write.error : `${path} exists already; nothing was changed.`, 'Pick another name.');
}

export const promoteBlock = guarded(async (wrap, a) => {
    const name = str(a.name);
    const nodeId = str(a.nodeId);
    if (!isComponentName(name)) return fail('name is a PascalCase component name, such as OrderTimeline.');
    const next = structuredClone(wrap.def);
    const found = ops.findNode(next, nodeId);
    if (!found || found.node.type !== 'react_block') return fail(`No react_block with id ${JSON.stringify(nodeId)}.`, 'app_find_nodes { type: "react_block" } lists them.');
    const all: Obj = declarations(next);
    if (all[name]) return fail(`A component ${name} is declared already.`, 'Pick another name.');
    const block = isObject(found.node.props) && isObject(found.node.props.block) ? found.node.props.block : {};
    const { decl, instance } = promoted(name, block);
    all[name] = cleanDecl(name, decl).decl ?? decl;
    next.codeComponents = all;
    found.node.type = 'code_component';
    found.node.props = instance;
    const notes = typeof block.css === 'string' && block.css ? ['The block\'s stylesheet was not carried over: style the component inside its code.'] : [];
    const path = String(decl.entry), text = str(block.source);
    const extra = { component: name, nodeId, entry: decl.entry, notes };
    if (visualProject(wrap)) return propose(wrap, next, [{ path, text, version: 0 }], extra);
    const write = await writeCodeFile(ctxOf(wrap), path, text, { expectedVersion: 0, origin: 'ai' });
    if (!write.ok) return promotionFailure(write, path);
    wrap.def = next;
    return rebuilt(wrap, extra);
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

const unavailable = (wrap: CodeToolWrap) => visualDraft(wrap) ? { drawn: false, unavailable: true } : {};
function drawn(wrap: CodeToolWrap, shot: import('./codeRender.mts').CodeRenderOutcome) {
    if (!visualDraft(wrap)) return {};
    if (!shot.ok && shot.code === 'unavailable' && !shot.renderFailed) return unavailable(wrap);
    return { drawn: shot.ok && !shot.errors.length && !shot.interaction };
}

/** One component drawn on its own with values and mocks (./codeRender.mts), as an image with what it showed and called. */
export const renderComponent = guarded(async (wrap, a) => {
    const name = str(a.component);
    const decl = componentDecl(wrap.def, name);
    if (!decl) return fail(`No code component ${JSON.stringify(name)} is declared.`, 'app_code_list shows the components.');
    if (a.values !== undefined && !isObject(a.values)) {
        return fail('values must be an object.', 'Send values, mocks, journey and viewport as separate fields. Omit values if the component needs none. No preview was run.');
    }
    const values = isObject(a.values) ? a.values : {};
    const wrong = [...valueProblems(decl, values, wrap.dataModel), ...mockProblems(decl, a.mocks)].map((p) => p.message);
    if (wrong.length) return fail(wrong.join(' '), 'Give each prop a value of its declared type (a binding prop a list of rows); mocks is { queries, events, vars } by declared name.');
    const journey = readJourney(a.journey, 'component');
    if ('error' in journey) return fail(journey.error, 'Name controls by their unique accessible label and fields by their label or placeholder.');
    // The same headless browser as app_screenshot, and the same renders per turn (screenRenderer.mts).
    const spent = takeTurnRender(wrap as CodeToolWrap & { _screenshotsThisTurn?: number });
    if (spent) return { content: spent, ...unavailable(wrap) };
    const app = { id: wrap.appId as string, userId: String(wrap.userId ?? ''), organizationId: wrap.orgId ?? null };
    const shot = await renderCodeComponent({ app, def: wrap.def, component: name, nodeId: str(a.nodeId) || undefined, values, mocks: isObject(a.mocks) ? a.mocks : {}, journey, viewport: VIEWPORTS.includes(str(a.viewport)) ? str(a.viewport) : 'desktop' });
    if (!shot.ok) return { content: `Not drawn: ${shot.reason}`, ...drawn(wrap, shot) };
    return { ...renderReport(name, shot, journey), ...drawn(wrap, shot) };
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
    if (visualProject(wrap)) {
        const paths = new Set(unpacked.files.map(f => f.path));
        const before = await proposalFiles(wrap).listFiles(wrap.appId as string);
        const remove = before.filter(f => !paths.has(f.path)).map(f => ({ path: f.path, text: null }));
        return propose(wrap, wrap.def, [...remove, ...unpacked.files], { imported: unpacked.files.length, warnings: unpacked.warnings }, 'import');
    }
    const over = await buildRefusal(wrap.userId);
    if (over) return fail(`Nothing was imported. ${over}`);
    const written = await replaceTree(ctxOf(wrap), unpacked.files);
    if (written) return fail(`Nothing was imported: ${written}`, 'Fix the archive and import it again.');
    return rebuilt(wrap, { imported: unpacked.files.length, ...(unpacked.warnings.length ? { warnings: unpacked.warnings } : {}) }, true);
});
