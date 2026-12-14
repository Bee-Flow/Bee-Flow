import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountProbe, type ProbeAction, type ProbeReply } from './appRuntimeProbe';

/**
 * The probe page of the screen tests: it draws the screen it is given, reports "drawn" by itself,
 * hands what a click starts to the server function it is given, draws again with the answer, and
 * does no network request: an attempt is recorded and refused.
 */

const DEFINITION = {
    homeScreenId: 'scr_home',
    theme: { appearance: 'light' },
    screens: [{
        id: 'scr_home', name: 'Home',
        sections: [{ id: 'sec', children: [
            { id: 'nd_title', type: 'heading', props: { text: 'Orders overview', level: 2 } },
            { id: 'nd_go', type: 'button', props: { label: 'New order' }, onClick: 'act_new' },
        ] }],
    }],
};
const USER = { id: 'u1', name: 'Rep', email: '', roleKey: 'sales' };

const originalFetch = window.fetch;
afterEach(() => {
    window.fetch = originalFetch;
    delete window.__bfProbe;
    delete window.__bfProbeHost;
    document.body.innerHTML = '';
});

async function mounted(host?: (req: ProbeAction) => Promise<ProbeReply>) {
    if (host) window.__bfProbeHost = host;
    const container = document.createElement('div');
    document.body.appendChild(container);
    let handle: { unmount: () => void } | undefined;
    await act(async () => { handle = await mountProbe(container, { definition: DEFINITION as never, screenId: 'scr_home', dataState: {}, currentUser: USER, previewRole: 'sales' }); });
    return { container, unmount: () => act(() => handle?.unmount()) };
}

describe('the probe page of a screen test', () => {
    it('draws the screen and says by itself that it is drawn, with its parts and its text', async () => {
        const { unmount } = await mounted();
        const probe = window.__bfProbe!;
        expect(probe.drawn()).toBe(true);
        expect(probe.nodes().map((n) => n.id)).toEqual(['nd_title', 'nd_go']);
        expect(probe.text()).toContain('Orders overview');
        expect(probe.snapshot()).toContain('"New order"');
        expect(probe.loading()).toBe('');
        await unmount();
    });

    it('hands what a click starts to the host, and draws again with the answer', async () => {
        const host = vi.fn(async (_req: ProbeAction): Promise<ProbeReply> => ({ ok: true, dataState: {}, vars: { seen: true } }));
        const { container, unmount } = await mounted(host);
        await act(async () => { (container.querySelector('[data-node-id="nd_go"] button') as HTMLButtonElement).click(); });
        expect(host).toHaveBeenCalledTimes(1);
        expect(host.mock.calls[0][0]).toMatchObject({ slot: 'act_new', forms: {}, vars: expect.any(Object) });
        expect(window.__bfProbe!.drawn()).toBe(true);
        expect(window.__bfProbe!.failed).toBeNull();
        await unmount();
    });

    it('remembers the first action that did not run to its end', async () => {
        const { container, unmount } = await mounted(async () => ({ ok: false, dataState: {}, vars: {}, error: 'steps[0]: Nope' }));
        await act(async () => { (container.querySelector('[data-node-id="nd_go"] button') as HTMLButtonElement).click(); });
        expect(window.__bfProbe!.failed).toBe('act_new: steps[0]: Nope');
        await unmount();
    });

    it('makes no network request: a fetch is refused and recorded', async () => {
        const { unmount } = await mounted();
        await expect(window.fetch('/api/studio-apps/x/data')).rejects.toThrow(/no network request/);
        expect(() => new WebSocket('wss://example.test/socket')).toThrow(/opens no socket/);
        expect(navigator.sendBeacon('/beacon')).toBe(false);
        expect(window.__bfProbe!.net).toEqual(['fetch /api/studio-apps/x/data', 'socket wss://example.test/socket', 'beacon /beacon']);
        await unmount();
    });

    it('draws a screen with a filter bar and a chart, with no part crashed and nothing fetched', async () => {
        const def = {
            homeScreenId: 's', theme: { appearance: 'light' },
            screens: [{ id: 's', name: 'Reports', sections: [{ id: 'sec', children: [
                { id: 'nd_f', type: 'filter_bar', props: { filters: [{ key: 'region', label: 'Region', type: 'text' }] } },
                { id: 'nd_c', type: 'chart', props: { kind: 'bar', source: { kind: 'records', tableId: 't' }, xField: 'region', yField: 'n' } },
            ] }] }],
        };
        const container = document.createElement('div');
        document.body.appendChild(container);
        await act(async () => { await mountProbe(container, { definition: def as never, screenId: 's', dataState: {}, currentUser: USER, previewRole: 'sales' }); });
        expect(container.querySelectorAll('[data-app-node-error]')).toHaveLength(0);
        expect(window.__bfProbe!.nodes().map((n) => n.id)).toEqual(['nd_f', 'nd_c']);
        expect(window.__bfProbe!.net).toEqual([]);
    });
});
