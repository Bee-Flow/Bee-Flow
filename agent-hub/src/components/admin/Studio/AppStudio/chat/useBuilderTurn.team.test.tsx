import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBuilderTurn } from './useBuilderTurn';
import type { EditorChrome } from './builderPaneModel';
import type { AppDefinition } from '../inspector/appDefinition';
import type { AppEditorAction } from '../state/appEditorState';

// What a team's agents land reaches the canvas with the landing: the definition at once, every
// cell of the part visible at once, and nothing left to play when the run has ended. (The steps of
// one assistant are dealt card by card; a landed part was built out of sight and is finished.)

const enc = new TextEncoder();

/** A stream the test holds open: events arrive when the test pushes them, as from a run at work. */
function heldStream() {
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
    return {
        response: new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
        push: (event: string, data: unknown) => controller?.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)),
        close: () => controller?.close(),
    };
}

const cells = (ids: string[]) => ids.map((id) => ({ id, type: 'text', props: { text: id } }));
const screen = (id: string, ids: string[]) => ({ id, name: id, sections: [{ id: `sec_${id}`, children: cells(ids) }] });
const BEFORE = { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: {} } as unknown as AppDefinition;
const ORDERS = { screens: [...(BEFORE.screens as unknown[]), screen('orders', ['o1', 'o2', 'o3'])], actions: {} };
const BOTH = { screens: [...ORDERS.screens, screen('clients', ['c1', 'c2'])], actions: {} };

function setup(stream: ReturnType<typeof heldStream>) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/builder/team/stream') || String(url).includes('/builder/stream')
        ? stream.response
        : new Response(JSON.stringify({ error: 'no session' }), { status: 404, headers: { 'Content-Type': 'application/json' } }))));
    const dispatched: AppEditorAction[] = [];
    const chrome: EditorChrome = { commitTurn: vi.fn(), markSaved: vi.fn() };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useBuilderTurn({
        appId: 'app-1', t: ((_key: string, fallback?: string) => fallback ?? '') as never, dispatch: (action) => { dispatched.push(action); },
        definitionRef: { current: BEFORE }, chromeRef: { current: chrome }, onTurnEnd: null, onAppUpdated: null,
    }), { wrapper });
    const of = <T extends AppEditorAction['type']>(type: T) => dispatched.filter((a): a is Extract<AppEditorAction, { type: T }> => a.type === type);
    return { hook, chrome, of };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('what a team lands, on the canvas', () => {
    it('a draft event during the run is the editor\'s definition at once, whole: no card of it waits its turn, nor behind the part before it', async () => {
        const stream = heldStream();
        const { hook, chrome, of } = setup(stream);
        let sent: Promise<unknown> = Promise.resolve();
        act(() => {
            hook.result.current.beginTurn();
            sent = hook.result.current.stream.send('Build orders and clients', { team: true, workMode: 'build' });
        });
        await waitFor(() => expect(hook.result.current.stream.running).toBe(true));

        // The first agent lands while the run works on.
        await act(async () => { stream.push('team_started', { runId: 'team_1' }); stream.push('draft', { appId: 'app-1', definition: ORDERS, version: 4, landed: 'build_orders' }); });
        await waitFor(() => expect(of('set_definition')).toHaveLength(1));
        expect(of('set_definition')[0].definition).toEqual(ORDERS);
        expect(hook.result.current.stream.running, 'the run is still at work').toBe(true);
        const first = of('set_recent_ids')[0];
        expect([...first.ids]).toEqual(['o1', 'o2', 'o3', 'orders']);
        expect(first.delays ?? null, 'no cell holds its slot invisibly').toBeNull();

        // The next agent lands right behind it: shown at once too, not queued behind the first part.
        await act(async () => { stream.push('draft', { appId: 'app-1', definition: BOTH, version: 5, landed: 'build_clients' }); });
        await waitFor(() => expect(of('set_definition')).toHaveLength(2));
        expect(of('set_definition')[1].definition).toEqual(BOTH);
        expect([...of('set_recent_ids')[1].ids]).toEqual(['c1', 'c2', 'clients']);
        expect(of('set_recent_ids')[1].delays ?? null).toBeNull();
        expect(hook.result.current.reveal?.plan.animate).toBe(false);

        // The run ends: the turn is one history entry on the last landed state, and nothing is left to play.
        await act(async () => { stream.push('done', { appId: 'app-1', finalized: true, team: { runId: 'team_1' }, teamPlan: null }); stream.close(); await sent; });
        expect(chrome.commitTurn).toHaveBeenCalledWith(BOTH);
        expect(chrome.markSaved).toHaveBeenCalledWith(BOTH, 5);
        expect(of('set_stream_lock').at(-1)?.streamLock).toBe(false);
        expect(of('set_definition'), 'the end brings no other definition than the landed ones').toHaveLength(2);
        expect(hook.result.current.reveal?.plan.delays?.size ?? 0).toBe(0);
    });

    it('the steps of the assistant itself are still dealt card by card', async () => {
        const stream = heldStream();
        const { hook, of } = setup(stream);
        let sent: Promise<unknown> = Promise.resolve();
        act(() => {
            hook.result.current.beginTurn();
            sent = hook.result.current.stream.send('Build orders', { workMode: 'build' });
        });
        await waitFor(() => expect(hook.result.current.stream.running).toBe(true));
        await act(async () => { stream.push('draft', { appId: 'app-1', definition: ORDERS, version: 4 }); });
        await waitFor(() => expect(of('set_recent_ids')).toHaveLength(1));
        expect([...(of('set_recent_ids')[0].delays ?? new Map()).entries()]).toEqual([['o1', 0], ['o2', 1200], ['o3', 2400]]);
        await act(async () => { stream.push('done', { appId: 'app-1', finalized: false }); stream.close(); await sent; });
    });
});
