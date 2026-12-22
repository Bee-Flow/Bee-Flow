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
import { codeComponentNodes, componentDecl, isObject, schemaHash } from './codeComponents.mts';
import { cleanDesign } from '../../shared/appDefinition/visualDesign.mts';
import { readProjectBundle } from './projectArtifacts.mts';
import { placementOf } from './componentImpact.mts';
import { visibleWords } from './componentValues.mts';
import { isCodeScreen, upsertCodeScreen } from './codeScreen.mts';
import { singleCodeNode } from '../../shared/appDefinition/codeOps.mjs';
import { fitsWidth, widthOf, type ComponentWidth } from '../../shared/appCode/componentWidth.mts';
import { screenRenderer } from '../screenRenderer.mts';
import type { InteractionFailure, ProbeStep } from '../../services/appStudioProbe.mts';
import type { CodeStore } from '../../stores/studioAppCode/codeStore.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type RenderApp = { id: string; userId: string; organizationId?: string | null };
export type CodeRenderInput = { app: RenderApp; def: Obj; component: string; nodeId?: string; values?: Obj; mocks?: Obj; viewport?: string; journey?: ProbeStep[] };
export type CodeCall = { op: string; name: string; args?: unknown };
export type CodeRenderOk = {
    ok: true; png: Buffer; dataUrl: string; width: number; height: number;
    /** The text the component shows in its frame. */
    text: string;
    controls?: string[];
    /** Every call the component made to the fake broker, in order. */
    calls: CodeCall[];
    frameLog: Array<{ level: string; text: string }>;
    /** Errors of the page and the frame: a component that throws while drawing. */
    errors: string[];
    interaction?: InteractionFailure;
    layout?: ComponentWidth;
};
/** `missing`: this server has no renderer that draws a component on its own (not a passing hiccup). */
export type CodeRenderFail = { ok: false; reason: string; code: 'unknown_component' | 'no_build' | 'unavailable'; missing?: true; renderFailed?: true };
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

function renderProblem({ def, component, nodeId }: CodeRenderInput): string | null {
    if (!componentDecl(def, component)) return `No code component ${JSON.stringify(component)} is declared.`;
    if (nodeId !== undefined && !placementOf(def, component, nodeId)) return 'Choose an enabled placement of this component.';
    return null;
}

/**
 * Draw only the selected placement. Copy its design, never bindings or capabilities. The headless
 * page uses CodeComponentHost, which reads CSS and the catalogue from the verified artifact and
 * merges the declaration and placement into __bfStudio exactly as on a live page.
 */
export function renderDefinition(def: Obj, component: string, values: Obj, nodeId?: string): { def: Obj; screenId: string } {
    const base: Obj = { screens: [], actions: {} };
    for (const key of ['schemaVersion', 'meta', 'theme', 'design', 'codeComponents', 'code']) if (def[key] !== undefined) base[key] = def[key];
    const fixed = Object.fromEntries(Object.entries(values).filter(([key]) => key !== '__bfStudio').map(([k, v]) => [k, { kind: 'static', value: v }]));
    const made = upsertCodeScreen(base, { name: component, component, values: fixed });
    if ('error' in made) throw new Error(made.error);
    const placement = placementOf(def, component, nodeId);
    const [target] = codeComponentNodes(made.def);
    if (placement && target && componentDecl(def, component)?.visual === true) {
        const design = cleanDesign(placement.props.design, () => {}, '');
        if (design) target.props.design = design;
        if (typeof placement.node.id === 'string') target.node.id = placement.node.id;
    }
    return { def: { ...made.def, homeScreenId: made.screenId }, screenId: made.screenId };
}

/** The bundle of the pinned build as text, or why there is none. */
async function bundleOf(app: Pick<RenderApp, 'id'>, def: Obj, store: CodeStore): Promise<{ ref: string; text: string } | CodeRenderFail> {
    const pin = isObject(def.code) ? def.code : {};
    const noBuild = (reason: string): CodeRenderFail => ({ ok: false, code: 'no_build', reason });
    if (typeof pin.build !== 'string' || typeof pin.bundle !== 'string') return noBuild('The code of this app has no green build yet: build it with app_code_build first.');
    if (pin.schema !== schemaHash(def.codeComponents)) return noBuild('The component schemas changed after the last build: build the code again first.');
    const build = await store.getBuild(app.id, pin.build);
    if (!build || build.status !== 'ok') return noBuild('The pinned build of this app is not green: fix the code and build it again.');
    const bytes = await readProjectBundle(store, app.id, build, pin.bundle);
    if (!bytes) return noBuild('The bundle is missing or does not match the pinned build. Build the project again.');
    return { ref: pin.bundle, text: bytes.toString('utf8') };
}

/** Full-screen previews run offline too. Only use the viewer-filtered definition
 * and the verified build of the app the builder opened, never a tool argument. */
export async function screenCodePayload(appId: string | undefined, def: Obj, screenId: string | null, store?: CodeStore) {
    const screens = Array.isArray(def.screens) ? def.screens.filter(isObject) : [];
    const screen = screens.find(s => s.id === (screenId || def.homeScreenId)) ?? (screenId ? null : screens[0]);
    // A single draw signal covers one full-page component, never a mixed screen.
    const node = singleCodeNode(screen);
    if (!node && !isCodeScreen(screen)) return null;
    if (!node || !isObject(node.props) || node.props.enabled === false) return { reason: 'The screen has no active component.' };
    if (isObject(def.code) && def.code.off) return { reason: 'Code components are disabled for this app.' };
    if (!appId) return { reason: 'The app is unavailable for preview.' };
    const bundle = await bundleOf({ id: appId }, def, store ?? defaultStore());
    if ('ok' in bundle) return { reason: bundle.reason };
    return { code: { appId, artifacts: { [bundle.ref]: bundle.text } } };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function earlyFailure(shot: Obj, code: Obj | null) {
    if (isObject(code?.drawn)) return null;
    return shot.mountError || strings(shot.pageErrors)[0] || null;
}


/**
 * What the render service answered, as the outcome of a drawn component. A page that says nothing
 * of the component (no outcome), or whose frame never said it drew, is not a drawing: unavailable,
 * so a test is infra, never a pass on empty text.
 */
function outcomeOf(shot: Obj): CodeRenderOutcome {
    const code = isObject(shot.code) ? shot.code : null;
    const earlyError = earlyFailure(shot, code);
    if (earlyError) {
        return { ok: false, code: 'unavailable', renderFailed: true, reason: String(earlyError) };
    }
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
        ...controlHints(code.controls),
        layout: widthOf(code.layout),
        frameLog,
        errors: [...failedDraw, ...strings(shot.pageErrors), ...(shot.mountError ? [String(shot.mountError)] : []), ...frameLog.filter((l) => l.level === 'error').map((l) => l.text)],
    };
}

function unavailable(shot: Obj | null): CodeRenderFail {
    return {
        ok: false, code: 'unavailable', reason: String(shot?.reason || 'The component could not be drawn.'),
        ...(shot?.missing === true || shot?.code === 'no_renderer' ? { missing: true } : {}),
        ...(shot?.code === 'mount_failed' ? { renderFailed: true } : {}),
    };
}

export async function renderCodeComponent(input: CodeRenderInput, store: CodeStore = defaultStore()): Promise<CodeRenderOutcome> {
    const { app, def, component } = input;
    const reason = renderProblem(input);
    if (reason) return { ok: false, code: 'unknown_component', reason };
    const bundle = await bundleOf(app, def, store);
    if ('ok' in bundle) return bundle;
    const view = renderDefinition(def, component, isObject(input.values) ? input.values : {}, input.nodeId);
    const shot = await renderer({
        app: null, definition: view.def, model: null, screenId: view.screenId, viewport: input.viewport || 'desktop',
        view: {}, journey: input.journey,
        code: { appId: app.id, artifacts: { [bundle.ref]: bundle.text }, component, mocks: isObject(input.mocks) ? input.mocks : {} },
    });
    if (!shot || shot.ok !== true) return unavailable(shot);
    return outcomeOf(shot);
}

function controlHints(raw: unknown) {
    if (!Array.isArray(raw)) return {};
    const controls = raw.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 96).slice(0, 24);
    return controls.length ? { controls } : {};
}

function renderStatus(errors: string[], stopped: boolean): string {
    if (errors.length) return `Errors while drawing (${errors.length}):\n- ${errors.slice(0, 10).join('\n- ')}`;
    return stopped ? 'The interaction check failed.' : 'No errors while drawing.';
}

function widthReport(layout: ComponentWidth | undefined) {
    if (!layout) return [];
    if (fitsWidth(layout)) return [`Content fits the component width of ${layout.available}px.`];
    return [`Horizontal overflow: ${layout.content}px of content in ${layout.available}px. Wrap controls, shrink grid tracks or put wide tables in their own scroll area. Retest the same viewport.`];
}

function interactionReport(failed: InteractionFailure | undefined, journey: ProbeStep[], calls: string[]) {
    if (!failed) return [];
    const step = journey[failed.index];
    const label = `Step ${failed.index + 1}`;
    if (step && 'waitFor' in step) {
        const nav = calls.find(c => c.startsWith('navigate:'));
        if (nav) return [`${label} did not see "${failed.target}". This isolated check recorded ${nav} without opening the destination. Check the source menu's visible state here. For a navigation test assert the exact call in calls, then verify the destination separately with app_code_render.`];
        if (step.waitFor.node === failed.target) return [`${label} did not find the visible control "${failed.target}". Use its unique accessible name. For a heading or message use waitFor.text. Retry the whole interaction.`];
        return [`${label} did not see "${failed.target}". Earlier steps ran. Check the visible text before any reset. Props stay fixed after an event in this preview. For immediate feedback update local state. Retry the whole interaction.`];
    }
    return [`${label} could not use "${failed.target}". Check that the label is visible, unique and enabled. The rest of the steps did not run.`];
}

/** A successful wait verifies that moment in the interaction. Assertions on
 * text always use the final screen, even after a later edit or reset. */
function journeyReport(shot: CodeRenderOk, journey: ProbeStep[]) {
    if (shot.interaction || shot.errors.length || !journey.length) return [];
    const final = visibleWords(shot.text);
    const notes = ['A text expectation checks only the screen after the last step. Calls cover the whole interaction.'];
    for (const [index, step] of journey.entries()) {
        if (!('waitFor' in step) || !step.waitFor.text || visibleWords(step.waitFor.text) === '') continue;
        if (final.includes(visibleWords(step.waitFor.text))) continue;
        notes.push(`Step ${index + 1} already verified the intermediate text. It is now gone. Keep that wait and check the new final state, or test each state separately.`);
    }
    return notes;
}

/** Summarise the isolated draw without emitting application values to the editor. */
export function renderReport(name: string, shot: CodeRenderOk, journey: ProbeStep[] = []) {
    const calls = shot.calls.map((c) => `${c.op}:${c.name}`);
    const parts = [
        `${name} drawn on its own (${shot.width}x${shot.height}), with the given values and the fake broker; nothing was read or sent.`,
        ...interactionReport(shot.interaction, journey, calls),
        ...journeyReport(shot, journey),
        `Calls it made: ${calls.length ? calls.slice(0, 20).join(', ') : 'none'}.`,
        ...(shot.controls ? [`Control labels in this state (use exact names): ${JSON.stringify(shot.controls)}`] : []),
        ...widthReport(shot.layout),
        renderStatus(shot.errors, !!shot.interaction),
    ];
    return { content: parts.join('\n\n'), ...(shot.interaction ? { failedStep: shot.interaction.index + 1 } : {}), text: shot.text.slice(0, 1000), calls, _screenshotDataUrl: shot.dataUrl, _screenshotCaption: `Code component · ${name}` };
}
