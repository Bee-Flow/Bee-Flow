/**
 * The switch for code in apps that runs in the browser's sealed frame: the react_block today,
 * later code components and code screens. One switch of ./featureSwitch.mts:
 *
 *   STUDIO_APP_CODE_ENABLED   env, per installation; default on (react_block exists today)
 *   "app_code"                the organisation's setting; false turns it off there
 *
 * Off means nothing of that code is drawn and the builder tools that write it refuse:
 *   - every definition this server hands a browser (the editor, the run view, a public page,
 *     a screenshot) goes through definitionForViewer, which takes the compiled code out of
 *     each react_block and puts the reason where the editor shows a compile error;
 *   - app_edit_react_block answers with frameCodeRefusal's sentence and changes nothing, and
 *     every other builder tool call that would write React block code (a new block with a
 *     source, a changed source) is refused the same way (frameCodeWriteGuard, run by
 *     builderTools.applyToolCall). A template applied with app_apply_template keeps its blocks:
 *     they are stored, not drawn, like the blocks an app already has.
 * The source stays stored, so turning the switch back on draws every block again.
 *
 * NOT under this switch: the code step of an action (actionExecutor/steps/code.mts). It runs on
 * the server in an isolate with its own limits (STUDIO_APP_CODE_RPM, STUDIO_APP_CODE_INPUT_KB)
 * and keeps running whatever this switch says.
 */

import { createRequire } from 'node:module';
import { defineSwitch } from './featureSwitch.mts';
import { reactBlockNodes } from './code/reactBlockBuild.mts';
import { codeRuntimeLimits } from './code/runtimeLimits.mts';

const nodeRequire = createRequire(import.meta.url);

export const appCodeSwitch = defineSwitch({
    name: 'app_code',
    env: 'STUDIO_APP_CODE_ENABLED',
    defaultOn: true,
    label: 'Code in apps (React blocks)',
});

/**
 * The switch for code components (and, later, what is built on them: the capability broker,
 * code screens, organisation libraries). Off by default; it works only while code in apps
 * (appCodeSwitch) is on as well. Off means the app_code_* builder tools refuse with its sentence
 * and no code component is drawn (definitionForViewer takes the build pin out), while a
 * react_block keeps following appCodeSwitch alone.
 */
export const codeComponentsSwitch = defineSwitch({
    name: 'app_code_components',
    env: 'STUDIO_APP_CODE_COMPONENTS_ENABLED',
    defaultOn: false,
    label: 'Code components in apps',
    requires: appCodeSwitch,
});

/** The sentence a code tool answers with while code components are off; null when they are on. */
export async function codeComponentsRefusal(orgId?: string | null): Promise<string | null> {
    const state = await codeComponentsSwitch.state(orgId);
    return state.on ? null : codeComponentsSwitch.offSentence(state);
}

/** Whether code in the frame is drawn for apps of this organisation. */
export async function frameCodeOn(orgId?: string | null): Promise<boolean> {
    return appCodeSwitch.isOn(orgId);
}

/** The sentence a tool answers with when the switch is off; null when it is on. */
export async function frameCodeRefusal(orgId?: string | null): Promise<string | null> {
    const state = await appCodeSwitch.state(orgId);
    return state.on ? null : appCodeSwitch.offSentence(state);
}

/** A copy of `def` in which no react_block carries compiled code; `reason` is shown in its place. */
export function withoutFrameCode<T>(def: T, reason: string): T {
    if (!def || typeof def !== 'object') return def;
    const copy = structuredClone(def);
    for (const { block } of reactBlockNodes(copy)) {
        delete block.compiled;
        delete block.compiledFor;
        if (typeof block.source === 'string' && block.source.trim()) block.compileError = reason;
        else delete block.compileError;
    }
    return copy;
}

/** A copy of `def` whose code pin names no build, so no code component draws; `reason` says why. */
export function withoutComponentCode<T>(def: T, reason: string): T {
    if (!def || typeof def !== 'object') return def;
    const copy = structuredClone(def) as Record<string, unknown>;
    const code = copy.code !== null && typeof copy.code === 'object' ? { ...(copy.code as Record<string, unknown>) } : {};
    delete code.build;
    delete code.bundle;
    copy.code = { ...code, off: reason };
    return copy as T;
}

function hasComponentCode(def: unknown): boolean {
    const d = def as Record<string, unknown>;
    return (d.code !== null && typeof d.code === 'object') || (d.codeComponents !== null && typeof d.codeComponents === 'object');
}

/** The broker's limits (code/runtimeLimits.mts) in `code.limits` of a copy, for the browser that runs the code. */
function withCodeLimits<T>(def: T): T {
    const d = def as Record<string, unknown>;
    if (d.code === null || typeof d.code !== 'object') return def; // nothing built, nothing runs
    return { ...d, code: { ...(d.code as Record<string, unknown>), limits: codeRuntimeLimits() } } as T;
}

/** The definition as a browser of this organisation may get it: unchanged, or without frame code; with code, the broker's limits added. */
export async function definitionForViewer<T>(def: T, orgId?: string | null): Promise<T> {
    if (!def || typeof def !== 'object') return def;
    let out = def;
    if (reactBlockNodes(def).length > 0) {
        const reason = await frameCodeRefusal(orgId);
        if (reason !== null) out = withoutFrameCode(out, reason);
    }
    if (hasComponentCode(def)) {
        const reason = await codeComponentsRefusal(orgId);
        if (reason !== null) out = withoutComponentCode(out, reason);
        else out = withCodeLimits(out);
    }
    return out;
}

// ── Builder tools while the switch is off ───────────────────────────

export interface BuilderDraftLike {
    def?: unknown;
    orgId?: unknown;
    userId?: unknown;
}

/** The organisation of a builder draft: its own, else its owner's; null when neither is known. */
export async function draftOrgId(wrap: BuilderDraftLike): Promise<string | null> {
    if (typeof wrap.orgId === 'string' && wrap.orgId) return wrap.orgId;
    if (typeof wrap.userId !== 'string' || !wrap.userId) return null;
    try {
        const userStore = nodeRequire('../stores/userStore') as { getUser: (id: string) => Promise<{ organizationId?: string | null } | null> };
        return (await userStore.getUser(wrap.userId))?.organizationId || null;
    } catch {
        return null;
    }
}

/** The non-empty source of each react_block in `def`, by node id. */
export function blockSources(def: unknown): Map<string, string> {
    const out = new Map<string, string>();
    for (const { node, block } of reactBlockNodes(def)) {
        if (typeof node.id === 'string' && typeof block.source === 'string' && block.source.trim()) out.set(node.id, block.source);
    }
    return out;
}

/** Whether `after` holds React block code that `before` (blockSources of the earlier draft) did not. */
export function writesFrameCode(before: Map<string, string>, after: unknown): boolean {
    for (const [id, source] of blockSources(after)) {
        if (before.get(id) !== source) return true;
    }
    return false;
}

export interface FrameCodeGuard {
    /** The tool's result, or the refusal when the call wrote React block code (the draft is put back). */
    settle: (wrap: BuilderDraftLike, result: unknown) => unknown;
}

/**
 * For one builder tool call that may change the definition: null while code in apps is on;
 * while it is off, a guard that puts the draft back as it was and answers with the switch's
 * sentence when the call wrote React block code (a new block with a source, or a changed source),
 * whichever tool wrote it (app_add_components, app_update_component, ...).
 */
export async function frameCodeWriteGuard(wrap: BuilderDraftLike): Promise<FrameCodeGuard | null> {
    const reason = await frameCodeRefusal(await draftOrgId(wrap));
    if (reason === null) return null;
    const snapshot = structuredClone(wrap.def);
    const sources = blockSources(wrap.def);
    return {
        settle(target, result) {
            if (result && typeof result === 'object' && (result as { error?: unknown }).error) return result;
            if (!writesFrameCode(sources, target.def)) return result;
            target.def = snapshot;
            return { error: `${reason} Nothing was changed: the call writes React block code.`, _fixHint: 'Build this part from catalog components instead, or ask the operator to turn code in apps back on.' };
        },
    };
}
