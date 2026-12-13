import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import SurfaceUi from './components/admin/Studio/AppStudio/runtime/SurfaceUi';
import AppShell from './components/admin/Studio/AppStudio/runtime/AppShell';
import { AssetTransportProvider } from './components/admin/Studio/AppStudio/runtime/assets/assetTransport';
import type { InitialUi } from './components/admin/Studio/AppStudio/runtime/RuntimeContext';
import type { AppDefinition } from './components/admin/Studio/AppStudio/inspector/appDefinition';
import type { UserMenuViewer } from './components/admin/Studio/AppStudio/runtime/shell/UserMenu';
import { headlessCode } from './components/admin/Studio/AppStudio/runtime/code/headlessCode';

/**
 * Screenshot mode of the headless runtime (appRuntimeHeadless.tsx): what the server-side
 * render (server/services/appStudioRender.js, the builder's app_screenshot) adds around the
 * screen when it sends a `screenshot` object in the mount payload. Both rendering modes
 * share the inert query providers, including the compatibility tests.
 *
 *   - a QueryClient, so a component that reads one (input_dataset's existing-datasets list)
 *     renders instead of crashing. Every component that fetches also needs the data scope's
 *     app id, which this page never has, so nothing is fetched; the client also starts with
 *     every query disabled and no retries. The page has no network either way: the render
 *     service answers every request in-process.
 *   - the asset transport: `asset:<id>` resolves to a URL under the page origin that the
 *     render service answers from the app's own asset store (SCREENSHOT_ASSET_TOKEN).
 *   - a code component drawn on its own (the payload's `code`): its bundle and the frame's runtime
 *     sit in that client from the start, so nothing is fetched for them either.
 *   - `chrome`: the real AppShell (navigation, brand and logo, user menu) around the screen.
 *     Navigation does nothing: a screenshot never fires an action.
 */

/** The public-page token the asset URLs carry here; the render service answers it in-process. */
export const SCREENSHOT_ASSET_TOKEN = 'screenshot';

export interface ScreenshotView {
    chrome?: boolean;
    initialUi?: InitialUi | null;
    vars?: Record<string, unknown> | null;
    forms?: Record<string, unknown> | null;
    screenParams?: Record<string, unknown> | null;
}

interface FrameProps {
    view: ScreenshotView;
    definition?: AppDefinition;
    screenId?: string;
    viewer: UserMenuViewer | null;
    /** The role the screenshot runs as (asRole): the shell's nav leaves out what it may not open. */
    previewRole?: string | null;
    children: ReactNode;
}

const noop = () => {};

function stillQueryClient() {
    const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false, staleTime: Infinity } } });
    // A code component drawn on its own: the frame's runtime and the build's bundle are handed in
    // with the payload (runtime/code/headlessCode.ts), under the keys the component reads them by.
    const code = headlessCode();
    if (code) {
        if (code.runtime !== null) client.setQueryData(['app-code-runtime'], code.runtime);
        for (const [ref, text] of Object.entries(code.artifacts)) client.setQueryData(['app-code-artifact', code.appId, ref], text);
    }
    return client;
}

export function FrozenReads({ children }: { children: ReactNode }) {
    const [client] = useState(stillQueryClient);
    return <SurfaceUi><QueryClientProvider client={client}>{children}</QueryClientProvider></SurfaceUi>;
}

/** The providers of screenshot mode, and the shell when `chrome` is asked for. */
export function ScreenshotFrame({ view, definition, screenId, viewer, previewRole = null, children }: FrameProps) {
    const body = view.chrome ? (
        // A grid row stretches to the viewport and still grows with a tall screen, so the
        // shell's full-height layout has a definite box without clipping the capture.
        <div className="grid min-h-screen">
            <AppShell definition={definition as never} screenId={screenId} onNavigate={noop} viewer={viewer} previewRole={previewRole}>
                {children}
            </AppShell>
        </div>
    ) : children;
    return (
        <FrozenReads>
            <AssetTransportProvider publicToken={SCREENSHOT_ASSET_TOKEN}>{body}</AssetTransportProvider>
        </FrozenReads>
    );
}

/** Seeded defaults with the view's overrides on top (only plain objects count). */
export function mergeRecord(base: Record<string, unknown>, over: unknown): Record<string, unknown> {
    return over && typeof over === 'object' && !Array.isArray(over) ? { ...base, ...over as Record<string, unknown> } : base;
}
