/**
 * App Studio screen tests: one screen drawn in the headless browser as a person of one role sees
 * it, then clicked and filled the way a journey says, and read back. Next to appStudioRender.js
 * (the builder's screenshot) and built the same way: the runtime bundle is handed to the shared
 * browser in process (page.route against a fake origin), and nothing else is reachable.
 *
 * The page does no network request. Its data is read here, through the same read paths a screenshot
 * uses (appStudioRender.js buildDataState: the viewer's role, the access filters), against the
 * app handed in (a test run hands in the app's test copy); an action a click starts goes to
 * `onAction`, which runs it on the server against that copy. A request that leaves the page anyway
 * is refused at the browser's edge and counted in the outcome (`net`): the test fails on it.
 *
 *   probeScreen(input) -> { ok: true, text, snapshot, nodes, ... }
 *                       | { ok: false, code: 'no_renderer' | 'infra', reason: '<one plain sentence>' }
 *
 * "Drawn" is the page's own signal (agent-hub appRuntimeProbe.tsx `__bfProbe.drawn()`): the screen
 * is committed, no action is running and nothing shows a loading state. Every wait is on that
 * signal or on the thing a step names, with a time-out; nothing sleeps for a fixed time. A page
 * that never reports drawn is `infra` and says what was still loading.
 */

/* global window, document */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { playFileStep, type FileStep, type FilePage } from './appStudioProbeFiles.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

declare global {
    interface Window {
        __bfMounted?: boolean; __bfMountError?: string;
        __bfProbe?: { drawn(): boolean; loading(): string; snapshot(): string; text(): string; nodes(): ProbeNode[]; net: string[]; failed: string | null };
    }
}

export type ProbeStep = FileStep | { click: string } | { fill: string; value: string } | { waitFor: { node?: string; text?: string } };
/** Report only the declared test label. Browser diagnostics can contain content from the page. */
export type InteractionFailure = { index: number; target: string };
export type ProbeNode = { id: string; type: string; text: string };
export type ProbeRequest = { slot: unknown; formValues?: Obj; forms: Record<string, Obj>; vars: Obj; item?: unknown };
export type ProbeReply = { ok: boolean; vars: Obj; error?: string };

export type ProbeInput = {
    app: { id: string; userId: string };
    def: Obj;
    model: Obj;
    screenId: string;
    /** Who looks: the viewer's id and role (`owner` for the app's own owner), and the name the page greets. */
    viewer: { id: string; role: string; name: string };
    viewport?: string;
    journey?: readonly ProbeStep[];
    onAction: (request: ProbeRequest) => Promise<ProbeReply>;
    /** Told before each step of the journey is taken, so an action a click starts can be named by the step and the part. */
    onStep?: (index: number, step: ProbeStep) => void;
};

export type StepFailure = { index: number; step: ProbeStep; reason: string; key: string; values: Record<string, string | number> };
export type ProbeDrawn = {
    ok: true;
    text: string; snapshot: string; nodes: ProbeNode[];
    /** The nodes as the screen first drew them, before any step of the journey. */
    firstNodes: ProbeNode[];
    /** Requests the page tried to make, and anything else that left it: each one fails the test. */
    net: string[];
    /** The first action a click started that did not run to its end. */
    actionFailed: string | null;
    stepFailure: StepFailure | null;
    /** What the renderer was when this was drawn (its bundle): a baseline remembers it. */
    stamp: string;
};
export type ProbeUnavailable = { ok: false; code: 'no_renderer' | 'infra'; reason: string };
export type ProbeOutcome = ProbeDrawn | ProbeUnavailable;

const STEP_WAIT_MS = 8000;
const FIRST_DRAW_MS = 12000;
const NAV_TIMEOUT_MS = 15000;
const HARD_TIMEOUT_MS = 60000;
const MAX_STEPS = 50;

export type ProbeSupport = {
    buildDataState: (i: never) => Promise<Record<string, unknown>>;
    readRuntimeBundle: () => Promise<{ js: string; css: string } | null>;
    resolveViewport: (v: unknown) => { width: number; height: number };
    resolveScreen: (def: unknown, id: unknown) => { id: string; name?: string } | null;
    withHardTimeout: <T>(p: Promise<T>, ms: number) => Promise<T>;
    defaultDeps: () => Obj;
    PREVIEW_ORIGIN: string;
    BUNDLE_JS: string;
    BUNDLE_CSS: string;
};

let stampCache: { key: string; stamp: string } | null = null;

/** The renderer as a short stamp: the hash of its bundle (a new renderer or house style is a new stamp). */
function stampOf(bundle: { js: string; css: string }): string {
    const key = `${bundle.js.length}:${bundle.css.length}`;
    if (stampCache?.key === key) return stampCache.stamp;
    const stamp = createHash('sha256').update(bundle.js).update('\0').update(bundle.css).digest('hex').slice(0, 16);
    stampCache = { key, stamp };
    return stamp;
}

/** The page: the probe entry of the bundle mounts the payload; the script flags when it is up. */
function composeDocument(payload: Obj, r: ProbeSupport): string {
    const json = JSON.stringify(payload).replace(/</g, '\\u003c');
    const { RENDER_FRAME_CSP } = nodeRequire('./appStudioRenderView.mts') as { RENDER_FRAME_CSP: string };
    const { STILL_CSS } = nodeRequire('./appStudioRenderShot.mts') as { STILL_CSS: string };
    const { BUNDLE_JS, BUNDLE_CSS } = r;
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${RENDER_FRAME_CSP}; connect-src 'none'; img-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/${BUNDLE_CSS}">
<style>html,body{margin:0;padding:0;background:#fff}#root{min-height:100vh}${STILL_CSS}</style>
</head>
<body>
<div id="root"></div>
<script type="application/json" id="bf-payload">${json}</script>
<script type="module">
import { mountProbe } from '/${BUNDLE_JS}';
const payload = JSON.parse(document.getElementById('bf-payload').textContent);
try {
    await mountProbe(document.getElementById('root'), payload);
    window.__bfMounted = true;
} catch (err) {
    window.__bfMountError = String((err && err.message) || err);
}
</script>
</body>
</html>`;
}

type Page = {
    exposeFunction(name: string, fn: (...a: never[]) => unknown): Promise<void>;
    route(match: (u: URL) => boolean, h: (route: { request(): { url(): string }; fulfill(o: Obj): Promise<void> }) => unknown): Promise<void>;
    on(event: string, fn: (arg: never) => void): void;
    goto(url: string, o: Obj): Promise<unknown>;
    waitForFunction(fn: string | ((arg: never) => unknown), arg?: unknown, o?: Obj): Promise<unknown>;
    evaluate<T>(fn: (arg: never) => T, arg?: unknown): Promise<T>;
    locator(selector: string): { first(): { count(): Promise<number>; click(o?: Obj): Promise<void>; fill(v: string, o?: Obj): Promise<void>; selectOption(v: string, o?: Obj): Promise<unknown>; evaluate<T>(fn: (el: Element) => T): Promise<T>; waitFor(o: Obj): Promise<void> } };
    setDefaultTimeout(ms: number): void;
} & FilePage;

const failure = (index: number, step: ProbeStep, key: string, values: Record<string, string | number>, reason: string): StepFailure => ({ index, step, key, values, reason });

const tidy = (e: unknown): string => String((e as { message?: string })?.message ?? e).split('\n')[0].slice(0, 200);

async function awaitDrawn(page: Page, ms: number): Promise<string | null> {
    try {
        await page.waitForFunction(() => window.__bfProbe?.drawn() === true, undefined, { timeout: ms, polling: 50 });
        return null;
    } catch {
        const loading = await page.evaluate(() => window.__bfProbe?.loading() ?? 'the page did not start').catch(() => 'the page did not answer');
        return loading || 'the page did not report that it was drawn';
    }
}

async function tryFiles(page: Page, step: FileStep, index: number): Promise<StepFailure | null> {
    const node = 'pickFiles' in step ? step.pickFiles : step.download;
    try {
        await playFileStep(page, step, STEP_WAIT_MS);
        return null;
    } catch {
        const why = 'Check the file picker, queue, accepted types and expected ZIP name.';
        return failure(index, step, 'studio_tests.screen_step_failed', { n: index + 1, node, why }, why);
    }
}

/** One step of the journey; null when it ran, else why it did not. */
async function runStep(page: Page, step: ProbeStep, index: number): Promise<StepFailure | null> {
    if ('waitFor' in step) {
        const { node, text } = step.waitFor;
        try {
            if (node) await page.locator(`[data-node-id="${node}"]`).first().waitFor({ state: 'attached', timeout: STEP_WAIT_MS });
            if (text) await page.waitForFunction((t: string) => (document.body.innerText || '').toLowerCase().includes(t.toLowerCase()), text, { timeout: STEP_WAIT_MS, polling: 50 });
        } catch {
            return node
                ? failure(index, step, 'studio_tests.screen_step_no_node', { n: index + 1, node }, `Step ${index + 1} waited for "${node}", which did not show.`)
                : failure(index, step, 'studio_tests.screen_step_no_text', { n: index + 1, text: String(text) }, `Step ${index + 1} waited for the text "${String(text)}", which did not show.`);
        }
        return null;
    }
    if ('pickFiles' in step || 'download' in step) return tryFiles(page, step, index);
    const id = 'click' in step ? step.click : step.fill;
    const target = page.locator(`[data-node-id="${id}"]`).first();
    try {
        await target.waitFor({ state: 'visible', timeout: STEP_WAIT_MS });
    } catch {
        return failure(index, step, 'studio_tests.screen_step_no_node', { n: index + 1, node: id }, `Step ${index + 1}: "${id}" is not on the screen.`);
    }
    try {
        if ('click' in step) {
            // A part that is a control of its own (a button, a link) is clicked on the control, not in the middle of the
            // box around it; a part that is clickable as a whole (a card) is clicked as a whole.
            const whole = await target.evaluate((el) => el.classList.contains('cursor-pointer'));
            const control = page.locator(`[data-node-id="${id}"] :is(button, a[href], [role="button"])`).first();
            await ((!whole && (await control.count()) > 0) ? control : target).click({ timeout: STEP_WAIT_MS });
        } else {
            const field = page.locator(`[data-node-id="${id}"] input, [data-node-id="${id}"] textarea, [data-node-id="${id}"] select`).first();
            const tag = await field.evaluate((el) => el.tagName.toLowerCase()).catch(() => '');
            if (tag === 'select') await field.selectOption(step.value, { timeout: STEP_WAIT_MS });
            else await field.fill(step.value, { timeout: STEP_WAIT_MS });
        }
    } catch (e) {
        return failure(index, step, 'studio_tests.screen_step_failed', { n: index + 1, node: id, why: tidy(e) }, `Step ${index + 1} on "${id}" could not be done: ${tidy(e)}`);
    }
    return null;
}

async function drive(page: Page, input: ProbeInput, net: string[]): Promise<ProbeDrawn | ProbeUnavailable> {
    await page.waitForFunction(() => window.__bfMounted === true || !!window.__bfMountError, undefined, { timeout: FIRST_DRAW_MS, polling: 50 }).catch(() => undefined);
    const mountError = await page.evaluate(() => window.__bfMountError || null).catch(() => null);
    if (mountError) return { ok: false, code: 'infra', reason: `the screen failed to mount: ${mountError}` };
    const loading = await awaitDrawn(page, FIRST_DRAW_MS);
    if (loading) return { ok: false, code: 'infra', reason: `the screen did not finish drawing: ${loading}` };
    const read = () => page.evaluate(() => ({ nodes: window.__bfProbe!.nodes(), text: window.__bfProbe!.text(), snapshot: window.__bfProbe!.snapshot() }));
    const first = await read();
    let stepFailure: StepFailure | null = null;
    for (const [i, step] of (input.journey ?? []).slice(0, MAX_STEPS).entries()) {
        input.onStep?.(i, step);
        stepFailure = await runStep(page, step, i);
        if (stepFailure) break;
        const stuck = await awaitDrawn(page, STEP_WAIT_MS);
        if (stuck) return { ok: false, code: 'infra', reason: `the screen did not finish drawing after step ${i + 1}: ${stuck}` };
    }
    const last = await read();
    const inPage = await page.evaluate(() => ({ net: window.__bfProbe!.net.slice(), failed: window.__bfProbe!.failed }));
    return {
        ok: true, text: last.text, snapshot: last.snapshot, nodes: last.nodes, firstNodes: first.nodes,
        net: [...inPage.net, ...net], actionFailed: inPage.failed, stepFailure, stamp: '',
    };
}

/** Draw the screen as `viewer`, run the journey, and read what is on the page. Never throws. */
export async function probeScreen(input: ProbeInput, r: ProbeSupport): Promise<ProbeOutcome> {
    try {
        const screen = r.resolveScreen(input.def, input.screenId);
        if (!screen || screen.id !== input.screenId) return { ok: false, code: 'infra', reason: `screen "${input.screenId}" is not in the app definition` };
        const bundle = await r.readRuntimeBundle();
        if (!bundle?.js || !bundle.css) return { ok: false, code: 'no_renderer', reason: 'the app runtime bundle is not in this build' };
        const deps = r.defaultDeps();
        const currentUser = { id: input.viewer.id, name: input.viewer.name, email: '', roleKey: input.viewer.role };
        const viewer = { id: input.viewer.id, role: input.viewer.role };
        const dataFor = (view: Obj) => r.buildDataState({ definition: input.def, model: input.model, app: input.app, screen, roleArg: input.viewer.role, viewer, currentUser, deps, view } as never);
        const dataState = await dataFor({});
        const doc = composeDocument({ definition: input.def, screenId: screen.id, dataState, currentUser, previewRole: input.viewer.role === 'owner' ? null : input.viewer.role }, r);
        const vp = r.resolveViewport(input.viewport ?? 'desktop');
        const net: string[] = [];
        const { withScreenSlot } = nodeRequire('./screenSlots.mts') as typeof import('./screenSlots.mts');
        const { makeFileFulfil } = nodeRequire('./appStudioRenderFiles.mts') as { makeFileFulfil: (app: unknown, deps: Obj) => (rel: string) => Promise<{ contentType: string; body: Buffer } | null> };
        const fulfil = makeFileFulfil(input.app, {});
        const provider = nodeRequire('./browserProvider') as { withContext: <T>(o: Obj, fn: (context: { newPage(): Promise<Page>; } & Obj) => Promise<T>) => Promise<T> };
        const guard = nodeRequire('../core/http/browserRouteGuard') as { blockContextNetwork: (c: unknown) => Promise<void> };
        const drawn = await withScreenSlot(() => r.withHardTimeout(provider.withContext({ viewport: vp, deviceScaleFactor: 1, javaScriptEnabled: true }, async (context) => {
            // Nothing leaves the context; the page's own route for the fake origin answers first.
            await guard.blockContextNetwork(context);
            const page = await context.newPage();
            page.setDefaultTimeout(NAV_TIMEOUT_MS);
            // Everything under the fake origin is answered here; anything else was refused by the context and is counted.
            page.on('request', ((req: { url(): string }) => { const u = req.url(); if (!u.startsWith(r.PREVIEW_ORIGIN) && !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith('about:')) net.push(`request ${u.slice(0, 160)}`); }) as never);
            const assets: Record<string, { contentType: string; body: string }> = {
                [r.BUNDLE_JS]: { contentType: 'text/javascript; charset=utf-8', body: bundle.js },
                [r.BUNDLE_CSS]: { contentType: 'text/css; charset=utf-8', body: bundle.css },
            };
            await page.route((u) => u.href.startsWith(r.PREVIEW_ORIGIN), async (route) => {
                const url = route.request().url();
                if (url === r.PREVIEW_ORIGIN) return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: doc });
                const rel = url.slice(r.PREVIEW_ORIGIN.length).split('?')[0];
                if (Object.hasOwn(assets, rel)) return route.fulfill({ status: 200, contentType: assets[rel].contentType, body: assets[rel].body });
                const file = await fulfil(rel).catch(() => null);
                if (!file) net.push(`request ${rel.slice(0, 160)}`);
                return route.fulfill(file ? { status: 200, contentType: file.contentType, body: file.body } : { status: 204, body: '' });
            });
            await page.exposeFunction('__bfProbeHost', (async (req: ProbeRequest) => {
                const reply = await input.onAction(req);
                const vars = reply.vars;
                return { ok: reply.ok, vars, dataState: await dataFor({ vars, forms: req.forms }), ...(reply.error ? { error: reply.error } : {}) };
            }) as never);
            await page.goto(r.PREVIEW_ORIGIN, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
            return drive(page, input, net);
        }), HARD_TIMEOUT_MS));
        return drawn.ok ? { ...drawn, stamp: stampOf(bundle) } : drawn;
    } catch (e) {
        return { ok: false, code: 'infra', reason: `the screen could not be drawn: ${tidy(e)}` };
    }
}

export const _test = { composeDocument, stampOf };
