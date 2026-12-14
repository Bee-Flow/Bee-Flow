import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Container } from 'react-dom/client';
import AppRenderer from './components/admin/Studio/AppStudio/runtime/AppRenderer';
import { mergeFormValues } from './components/admin/Studio/AppStudio/runtime/formValues';
import { describeDom } from './components/admin/Studio/AppStudio/runtime/probe/domSnapshot';
import type { ActionEntry, ActionSlot, RunOpts } from './components/admin/Studio/AppStudio/runtime/actionRunner/core';
import type { DataState } from './components/admin/Studio/AppStudio/runtime/DataContext';
import { loadCustomBlock } from './components/admin/Studio/AppStudio/runtime/components/customBlock/CustomBlockLoader';
import { HeadlessGround, headlessVars, type HeadlessDefinition } from './appRuntimeGround';
import { ScreenshotFrame } from './appRuntimeScreenshot';

/**
 * The probe entry of the App Studio runtime (the third next to the plain and the screenshot mode
 * of appRuntimeHeadless.tsx): a screen drawn for a SCREEN TEST. The server (services/appStudioProbe.mts)
 * hands in the definition, the viewer and the data the viewer's role may read, then clicks, fills
 * and reads the page the way a person would.
 *
 * The page does no network request of its own. Whatever it would fetch goes through one function,
 * `host`, that the server answers in process: an action a click starts runs on the server against
 * the app's test copy, as the viewer, and the answer brings back the rows and variables the page
 * draws again. A fetch, an XMLHttpRequest, a beacon or a socket the page opens anyway is recorded
 * in `window.__bfProbe.net` and refused (the server also refuses it at the browser's edge).
 *
 * "Drawn" is the page's own signal (`window.__bfProbe.drawn()`): the screen is committed, no action
 * is running, and nothing on it still shows a loading state. The server waits for it; it never sleeps.
 */

export type ProbeAction = { slot: ActionSlot; formValues?: Record<string, unknown>; forms: Record<string, Record<string, unknown>>; vars: Record<string, unknown>; item?: unknown };
export type ProbeReply = { ok: boolean; dataState: DataState; vars: Record<string, unknown>; error?: string };
type ProbeHost = (request: ProbeAction) => Promise<ProbeReply>;

export interface ProbePayload {
    definition?: HeadlessDefinition;
    screenId?: string;
    dataState?: DataState | null;
    currentUser?: { id: string; name: string; email: string; roleKey: string };
    previewRole?: string | null;
}

type ProbeApi = {
    /** True once the screen is committed, no action is running and nothing still shows a loading state. */
    drawn(): boolean;
    /** What is still loading, in a sentence; empty when nothing is. */
    loading(): string;
    /** The page as text (describeDom), for a baseline. */
    snapshot(): string;
    /** What a person reads on the page. */
    text(): string;
    /** The nodes of the screen by id: their type and the text they show. */
    nodes(): Array<{ id: string; type: string; text: string }>;
    /** Requests the page tried to make. */
    net: string[];
    /** The first action that did not run to its end. */
    failed: string | null;
};

declare global {
    interface Window { __bfProbe?: ProbeApi; __bfProbeHost?: ProbeHost }
}

function fenceNetwork(net: string[]): void {
    const refuse = (what: string) => { net.push(what.slice(0, 200)); };
    window.fetch = (input: RequestInfo | URL) => {
        refuse(`fetch ${typeof input === 'string' ? input : input instanceof URL ? input.href : input.url}`);
        return Promise.reject(new TypeError('The screen test page makes no network request.'));
    };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
        refuse(`xhr ${String(url)}`);
        return (open as (...a: unknown[]) => void).call(this, method, 'about:blank', ...rest);
    } as typeof XMLHttpRequest.prototype.open;
    navigator.sendBeacon = (url: string | URL) => { refuse(`beacon ${String(url)}`); return false; };
    const closed = (what: string) => ({ configurable: true, writable: true, value: function refused(url: string | URL) { refuse(`${what} ${String(url)}`); throw new Error(`The screen test page opens no ${what}.`); } });
    Object.defineProperty(window, 'WebSocket', closed('socket'));
    Object.defineProperty(window, 'EventSource', closed('stream'));
}

const LOADING = '[data-app-loading], [data-custom-block-loading]';

function ProbeScreen({ boot, host, api }: { boot: ProbePayload; host: ProbeHost; api: { running: number; mounted: boolean } }) {
    const { definition, screenId, currentUser, previewRole } = boot;
    const [dataState, setDataState] = useState<DataState>(boot.dataState || {});
    const [vars, setVars] = useState<Record<string, unknown>>(() => headlessVars({ definition, screenId, currentUser }));
    const [forms, setForms] = useState<Record<string, Record<string, unknown>>>({});
    const [actionState, setActionState] = useState<Record<string, ActionEntry>>({});
    const live = useRef({ vars, forms });
    live.current = { vars, forms };
    const registerFormValue = useCallback((name: string, values: Record<string, unknown>) => setForms((prev) => mergeFormValues(prev, name, values)), []);
    const setVar = useCallback((name: string, value: unknown) => setVars((prev) => ({ ...prev, [name]: value })), []);
    useEffect(() => { api.mounted = true; }, [api]);
    const runAction = useCallback(async (slot: ActionSlot, opts: RunOpts = {}) => {
        const id = Array.isArray(slot) ? String(slot[0]) : String(slot);
        api.running += 1;
        setActionState((prev) => ({ ...prev, [id]: { status: 'running', result: undefined, error: null } as ActionEntry }));
        try {
            const reply = await host({ slot, ...(opts.formValues ? { formValues: opts.formValues } : {}), forms: live.current.forms, vars: live.current.vars, ...(opts.item !== undefined ? { item: opts.item } : {}) });
            setDataState(reply.dataState);
            setVars(reply.vars);
            setActionState((prev) => ({ ...prev, [id]: { status: reply.ok ? 'success' : 'error', result: undefined, error: reply.ok ? null : (reply.error ?? 'The action did not run to its end.') } as ActionEntry }));
            if (!reply.ok) window.__bfProbe!.failed ??= `${id}: ${reply.error ?? 'did not run to its end'}`;
        } finally {
            api.running -= 1;
        }
    }, [host, api]);
    return (
        <ScreenshotFrame view={{}} definition={definition} screenId={screenId} viewer={null} previewRole={previewRole || null}>
            <HeadlessGround definition={definition}>
                <AppRenderer
                    definition={definition} screenId={screenId} mode="run" actionState={actionState} dataState={dataState}
                    runAction={runAction} currentUser={currentUser || null} previewRole={previewRole || null}
                    vars={vars} setVar={setVar} forms={forms} registerFormValue={registerFormValue}
                />
            </HeadlessGround>
        </ScreenshotFrame>
    );
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * mountProbe(container, payload) → resolves once the screen is committed and painted. The server
 * answers `window.__bfProbeHost` (an exposed function) for every action the page starts.
 */
export async function mountProbe(container: Container, payload: ProbePayload = {}): Promise<{ unmount: () => void }> {
    const net: string[] = [];
    fenceNetwork(net);
    await loadCustomBlock();
    const state = { running: 0, mounted: false };
    const host: ProbeHost = (request) => {
        if (typeof window.__bfProbeHost !== 'function') return Promise.reject(new Error('The test host is not there.'));
        return window.__bfProbeHost(request);
    };
    const el = container as Element;
    const api: ProbeApi = {
        net,
        failed: null,
        loading: () => {
            const n = el.querySelectorAll(LOADING).length;
            return n ? `${n} part${n === 1 ? '' : 's'} of the screen still show a loading state` : '';
        },
        drawn: () => state.mounted && state.running === 0 && el.querySelector(LOADING) === null,
        snapshot: () => describeDom(el),
        text: () => (el as HTMLElement).innerText || el.textContent || '',
        nodes: () => Array.from(el.querySelectorAll('[data-node-id]')).map((n) => ({
            id: n.getAttribute('data-node-id') || '', type: n.getAttribute('data-app-type') || '', text: ((n as HTMLElement).innerText || n.textContent || '').trim(),
        })),
    };
    window.__bfProbe = api;
    const root = createRoot(container);
    flushSync(() => { root.render(<ProbeScreen boot={payload} host={host} api={state} />); });
    await nextFrame();
    await nextFrame();
    return { unmount: () => root.unmount() };
}
