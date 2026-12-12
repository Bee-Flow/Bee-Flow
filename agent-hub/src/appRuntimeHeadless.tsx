import './index.css';
// The self-hosted @font-face rules (Inter, Satoshi, General Sans, Cabinet Grotesk, …): their
// /fonts/… URLs are answered in-process by the render service from agent-hub/public/fonts.
import '@/marketing/self-hosted-fonts.css';
import { flushSync } from 'react-dom';
import { createRoot, type Container } from 'react-dom/client';
import AppRenderer from './components/admin/Studio/AppStudio/runtime/AppRenderer';
import { loadCustomBlock } from './components/admin/Studio/AppStudio/runtime/components/customBlock/CustomBlockLoader';
import { loadReactRuntime } from './marketing/reactBlock/loadRuntime';
import { FRAME_LOG_MAX_LINES, setFrameLogSink, type FrameLogEntry } from './marketing/reactBlock/frameLog';
import { loadAppCodeRuntime } from './components/admin/Studio/AppStudio/runtime/components/codeComponent/appCodeFrame';
import { setHeadlessCode } from './components/admin/Studio/AppStudio/runtime/code/headlessCode';

declare global {
    interface Window { __bfFrameLog?: FrameLogEntry[] }
}
import { mergeRecord, ScreenshotFrame } from './appRuntimeScreenshot';
import { HeadlessGround, headlessVars, type HeadlessScreenProps } from './appRuntimeGround';
export { mountProbe } from './appRuntimeProbe';

/**
 * App Studio headless runtime — the entry the SERVER-SIDE screenshot pipeline
 * bundles (vite.runtime.config.js → dist-runtime/app-runtime.{mjs,css}) and
 * serves into a network-less Playwright page (server/services/appStudioRender.js
 * fulfils it in-process, webpageRender.js-style).
 *
 * It renders the SAME components a real viewer sees — AppRenderer + the full
 * component registry, run mode, themed — with the data layer cut off at the
 * contract seam: AppDataScope (the thing that FETCHES) is bypassed entirely and
 * the caller hands in `dataState` pre-resolved, keyed by dataCacheKey exactly
 * as DataContext would hold it. AppRenderer builds the runtime context
 * (actionState/dataState/scope/runAction/mode) from its props, so passing the
 * props directly IS supplying the context — the same wiring Canvas.jsx's
 * preview branch uses, minus the AppDataScope wrapper around it.
 *
 * ZERO NETWORK by construction, not by luck:
 *   - no data scope app id: every self-fetching component (AppInputRelation's
 *     CandidateLoader, the person picker, documents, dataset lists) needs one,
 *     so nothing ever reaches useAppDataSource's authFetch. The plain mount
 *     also has no QueryClientProvider; screenshot mode (appRuntimeScreenshot.tsx,
 *     the `screenshot` payload the render service sends) adds one with every
 *     query disabled, so input_dataset renders there instead of crashing.
 *   - runAction is a no-op — a screenshot must never fire an action.
 *   - AppFontLoader is deliberately NOT rendered, so the frozen screenshots
 *     keep their look. The self-hosted families are declared by the imported
 *     self-hosted-fonts.css and served in-process by the render service;
 *     Geist, IBM Plex Sans and Poppins (declared by the loader's own
 *     designFonts.css) fall back to their stacks' local entries here.
 */

const noop = () => {};

/**
 * The stand-in for AppShell's root: same theme stamping (themeVars + design +
 * appearance attribute + --bg-primary ground) so app-tokens.css's
 * [data-app-appearance] overrides and the surface/motion/font classes apply,
 * but none of the nav chrome — the screenshot judges the SCREEN the builder
 * just assembled. minHeight pins the ground to the viewport so an
 * almost-empty screen still screenshots as a themed page, not a white strip;
 * the flex column is what lets height:'fill' sections actually fill it.
 */
function HeadlessScreen({ definition, screenId, dataState, currentUser, previewRole, screenshot }: HeadlessScreenProps) {
    // Seed vars exactly like a live run (useActionRunner) does — the render
    // service computes its dataState keys against seeded defaults, so a filter
    // formula reading `vars.x` must see the same value here or the key misses
    // and the component shows a skeleton instead of its rows. A screenshot's
    // `state.vars` lands on top, and the service keys its data the same way.
    const vars = headlessVars({ definition, screenId, currentUser, screenshot });
    if (!screenshot) {
        return <HeadlessGround definition={definition} screenId={screenId} dataState={dataState} currentUser={currentUser} previewRole={previewRole} vars={vars} />;
    }
    const viewer = currentUser ? { name: currentUser.name, email: currentUser.email || undefined, roleKey: currentUser.roleKey, isOwner: currentUser.roleKey === 'owner' } : null;
    const renderer = (
        <AppRenderer
            definition={definition}
            screenId={screenId}
            mode="run"
            actionState={{}}
            dataState={dataState || {}}
            runAction={noop}
            currentUser={currentUser || null}
            previewRole={previewRole || null}
            vars={vars}
            forms={mergeRecord({}, screenshot.forms)}
            screenParams={mergeRecord({}, screenshot.screenParams)}
            initialUi={screenshot.initialUi || null}
        />
    );
    return (
        <ScreenshotFrame view={screenshot} definition={definition} screenId={screenId} viewer={viewer} previewRole={previewRole || null}>
            {screenshot.chrome ? renderer : <HeadlessGround definition={definition}>{renderer}</HeadlessGround>}
        </ScreenshotFrame>
    );
}

/** One turn of the paint loop; jsdom has no rAF unless pretending-to-be-visual. */
function nextFrame() {
    return new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
    });
}

/**
 * mount(container, { definition, screenId, dataState, currentUser, previewRole })
 * → resolves once the screen is committed AND painted (flushSync commits the
 * tree synchronously; the two frames after it let passive effects run — charts
 * measure their box in one — and the browser produce a frame, so a screenshot
 * taken on resolve sees the settled layout).
 *
 * Returns { unmount } for hosts that re-render into the same page.
 */
export async function mount(container: Container, {
    definition,
    screenId,
    dataState,
    currentUser,
    previewRole,
    screenshot,
    code,
}: Partial<HeadlessScreenProps> = {}) {
    // The custom block's renderer is its own chunk in the app (CustomBlockLoader.tsx); loaded
    // first, the block draws on this one synchronous render like every other component.
    // The same for the text of the React runtime a react_block's frame runs (loadRuntime.ts),
    // fetched only for a definition that has one.
    const hasReactBlock = JSON.stringify(definition ?? null).includes('"type":"react_block"');
    const [, , codeRuntime] = await Promise.all([loadCustomBlock(), hasReactBlock ? loadReactRuntime() : null, code ? loadAppCodeRuntime() : null]);
    // A code component drawn on its own: its build and the fake broker's answers, before the first render.
    const drawsCode = !!setHeadlessCode(code, codeRuntime ?? null);
    // The console of each React block's frame, for the builder's screenshot (render service reads
    // window.__bfFrameLog). Set before the first render, so every frame is built listening.
    if (hasReactBlock || drawsCode) {
        const lines: FrameLogEntry[] = [];
        window.__bfFrameLog = lines;
        setFrameLogSink((entry) => { if (lines.length < FRAME_LOG_MAX_LINES) lines.push(entry); });
    }
    const root = createRoot(container);
    flushSync(() => {
        root.render(
            <HeadlessScreen
                definition={definition}
                screenId={screenId}
                dataState={dataState}
                currentUser={currentUser}
                previewRole={previewRole}
                screenshot={screenshot && typeof screenshot === 'object' ? screenshot : null}
            />,
        );
    });
    await nextFrame();
    await nextFrame();
    return { unmount: () => root.unmount() };
}

// Helpers the render service needs to BUILD dataState with the exact keys the
// runtime reads: collectDataBindings lists every data binding on a screen,
// dataCacheKey is the keying function DataContext entries live under. Exported
// from the bundle so server and client can never drift on the key format.
export { collectDataBindings } from './components/admin/Studio/AppStudio/runtime/AppDataScope';
export { dataCacheKey } from './components/admin/Studio/AppStudio/runtime/resolveBinding';

