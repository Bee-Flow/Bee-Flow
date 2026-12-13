/**
 * Draw one code component on its own, headless, with given values and a fake broker: what
 * app_code_render shows the builder and what a component test (appTests/kinds/component.mts) runs.
 *
 *   await renderCodeComponent({ app, def, component, values, mocks, viewport })
 *     -> { ok: true, png, dataUrl, width, height, text, calls, frameLog, errors }
 *      | { ok: false, reason, code }      (no such component, no green build, no renderer)
 *
 * The component is drawn from the build the definition pins, on a code screen of its own
 * (./codeScreen.mts) in the headless renderer (services/appStudioRender.js). Nothing of the app's
 * data is read and nothing leaves the page: the values are literals (a binding prop takes rows),
 * and every call the component makes is answered by the fake broker of the frame
 * (agent-hub runtime/code/fakeBroker.ts) from `mocks` ({ queries, events, vars }) and recorded.
 * The page itself has no network (the render service answers every request in-process).
 */

import { createRequire } from 'node:module';
import { componentDecl, isObject, schemaHash } from './codeComponents.mts';
import { upsertCodeScreen } from './codeScreen.mts';
import { widthOf, type ComponentWidth } from '../../shared/appCode/componentWidth.mts';
import { screenRenderer } from '../screenRenderer.mts';
import type { ProbeStep } from '../../services/appStudioProbe.mts';
import type { InteractionFailure } from '../../services/appStudioRenderJourney.mts';
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type RenderApp = { id: string; userId: string; organizationId?: string | null };
export type CodeRenderInput = { app: RenderApp; def: Obj; component: string; values?: Obj; mocks?: Obj; viewport?: string; journey?: ProbeStep[] };
export type CodeCall = { op: string; name: string; args?: unknown };
export type CodeRenderOk = {
    ok: true; png: Buffer; dataUrl: string; width: number; height: number;
    /** The text the component shows in its frame. */
    text: string;
    /** Every call the component made to the fake broker, in order. */
    calls: CodeCall[];
    frameLog: Array<{ level: string; text: string }>;
    /** Errors of the page and the frame: a component that throws while drawing. */
    errors: string[];
    interaction?: InteractionFailure;
    layout?: ComponentWidth;
};
/** `missing`: this server has no renderer that draws a component on its own (not a passing hiccup). */
export type CodeRenderFail = { ok: false; reason: string; code: 'unknown_component' | 'no_build' | 'unavailable'; missing?: true };
export type CodeRenderOutcome = CodeRenderOk | CodeRenderFail;

type RenderFn = (input: Obj) => Promise<Obj>;
export const NO_RENDERER = 'This server cannot draw a component: the headless screen renderer (the app runtime bundle and the shared browser) is not available here.';
const defaultRenderer: RenderFn = async (input) => {
    const render = screenRenderer();
    return render ? render(input) : { ok: false, reason: NO_RENDERER, missing: true };
};
let renderer: RenderFn = defaultRenderer;

/** For tests: draw with `fn` instead of the headless browser; no argument restores it. */
export function _setRenderer(fn?: RenderFn): void {
    renderer = fn || defaultRenderer;
}

function defaultStore(): CodeStore {
    return (nodeRequire('../../stores/studioAppCode/index.mts') as { codeStore: () => CodeStore }).codeStore();
}

/** The app's look and code with one code screen that shows `component` with `values` (each as a fixed value). */
export function renderDefinition(def: Obj, component: string, values: Obj): { def: Obj; screenId: string } {
    const base: Obj = { screens: [], actions: {} };
    for (const key of ['schemaVersion', 'meta', 'theme', 'design', 'codeComponents', 'code']) if (def[key] !== undefined) base[key] = def[key];
    const fixed = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { kind: 'static', value: v }]));
    const made = upsertCodeScreen(base, { name: component, component, values: fixed });
    if ('error' in made) throw new Error(made.error);
    return { def: { ...made.def, homeScreenId: made.screenId }, screenId: made.screenId };
}

/** The bundle of the pinned build as text, or why there is none. */
async function bundleOf(app: RenderApp, def: Obj, store: CodeStore): Promise<{ ref: string; text: string } | CodeRenderFail> {
    const pin = isObject(def.code) ? def.code : {};
    const noBuild = (reason: string): CodeRenderFail => ({ ok: false, code: 'no_build', reason });
    if (typeof pin.build !== 'string' || typeof pin.bundle !== 'string') return noBuild('The code of this app has no green build yet: build it with app_code_build first.');
    if (pin.schema !== schemaHash(def.codeComponents)) return noBuild('The component schemas changed after the last build: build the code again first.');
    const build = await store.getBuild(app.id, pin.build);
    if (!build || build.status !== 'ok') return noBuild('The pinned build of this app is not green: fix the code and build it again.');
    const bytes = await store.getBlob(app.id, pin.bundle);
    if (!bytes) return noBuild('The bundle of the pinned build is gone: build the code again.');
    return { ref: pin.bundle, text: bytes.toString('utf8') };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

/**
 * What the render service answered, as the outcome of a drawn component. A page that says nothing
 * of the component (no outcome), or whose frame never said it drew, is not a drawing: unavailable,
 * so a test is infra, never a pass on empty text.
 */
function outcomeOf(shot: Obj): CodeRenderOutcome {
    const code = isObject(shot.code) ? shot.code : null;
    if (!code) return { ok: false, code: 'unavailable', missing: true, reason: 'The page said nothing about the component: the app runtime bundle of this server does not draw code components on their own.' };
    if (!isObject(code.drawn)) return { ok: false, code: 'unavailable', reason: 'The component did not finish drawing in time.' };
    const frameLog = Array.isArray(shot.frameLog) ? shot.frameLog.filter(isObject).map((l) => ({ level: String(l.level), text: String(l.text) })) : [];
    const interaction = isObject(code.interaction) && typeof code.interaction.index === 'number' && typeof code.interaction.target === 'string'
        ? { index: code.interaction.index, target: code.interaction.target } : null;
    const failedDraw = code.drawn.ok === true ? [] : [`It could not be drawn: ${String(code.drawn.message ?? 'no message')}`];
    return {
        ok: true, png: shot.png as Buffer, dataUrl: String(shot.dataUrl), width: Number(shot.width), height: Number(shot.height),
        text: typeof code.text === 'string' ? code.text : '',
        calls: Array.isArray(code.calls) ? code.calls.filter(isObject).map((c) => ({ op: String(c.op), name: String(c.name), ...(c.args !== undefined ? { args: c.args } : {}) })) : [],
        ...(interaction ? { interaction } : {}),
        layout: widthOf(code.layout),
        frameLog,
        errors: [...failedDraw, ...strings(shot.pageErrors), ...(shot.mountError ? [String(shot.mountError)] : []), ...frameLog.filter((l) => l.level === 'error').map((l) => l.text)],
    };
}

export async function renderCodeComponent(input: CodeRenderInput, store: CodeStore = defaultStore()): Promise<CodeRenderOutcome> {
    const { app, def, component } = input;
    if (!componentDecl(def, component)) return { ok: false, code: 'unknown_component', reason: `No code component ${JSON.stringify(component)} is declared.` };
    const bundle = await bundleOf(app, def, store);
    if ('ok' in bundle) return bundle;
    const view = renderDefinition(def, component, isObject(input.values) ? input.values : {});
    const shot = await renderer({
        app: null, definition: view.def, model: null, screenId: view.screenId, viewport: input.viewport || 'desktop',
        view: {}, journey: input.journey,
        code: { appId: app.id, artifacts: { [bundle.ref]: bundle.text }, component, mocks: isObject(input.mocks) ? input.mocks : {} },
    });
    if (!shot || shot.ok !== true) return { ok: false, code: 'unavailable', reason: String(shot?.reason || 'The component could not be drawn.'), ...(shot?.missing === true || shot?.code === 'no_renderer' ? { missing: true as const } : {}) };
    return outcomeOf(shot);
}
