import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateAgentUrl, updateDirectChatUrl } from './hubUrl';
import { hubPlaceOf, restoreHubPlace, type HubHistoryPorts } from './useHubHistory';
import useHubOverlays from './useHubOverlays';
import { navigate } from '../router/history';
import type { AgentLike } from './useAgentHubData.types';

/**
 * Browser Back stays in Bee Flow: opening the Agents overlay and picking an
 * agent or a chat add history entries, Back restores the overlay and the
 * previous chat, and a rewrite of the same screen (a new chat getting its id,
 * an old-style address) does not add one.
 */

const AGENT = 'a1b2c3d4-0000-4000-8000-000000000001';
const CONV = 'c0ffee00-0000-4000-8000-000000000002';

const noop = () => {};
const overlayArgs = {
    pages: { showSettings: false, showAgentDesigner: false, showAgentWizard: false, showStudio: false, showSkillsPanel: false },
    setShowProjectsStore: noop,
    setActiveProjectId: noop,
};

/** Back, and wait until the browser has stepped. */
async function back(): Promise<void> {
    const popped = new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }));
    await act(async () => { window.history.back(); await popped; });
}

beforeEach(() => {
    window.history.replaceState(null, '', '/app');
});

describe('hub addresses', () => {
    it('picking an agent or a chat adds an entry; a new chat getting its id rewrites it', () => {
        const before = window.history.length;
        updateAgentUrl(AGENT, null);
        expect(window.location.pathname).toBe('/app/a/a1b2c3d4');
        expect(window.history.length).toBe(before + 1);

        updateAgentUrl(AGENT, CONV, { replace: true });
        expect(window.location.pathname).toBe(`/app/a/a1b2c3d4/${CONV}`);
        expect(window.history.length).toBe(before + 1);

        updateDirectChatUrl(null);
        expect(window.location.pathname).toBe('/app');
        expect(window.history.length).toBe(before + 2);
    });

    it('an old-style address is rewritten in its /app form, not stacked', () => {
        window.history.replaceState(null, '', '/a/a1b2c3d4');
        const before = window.history.length;
        updateAgentUrl(AGENT, null);
        expect(window.location.pathname).toBe('/app/a/a1b2c3d4');
        expect(window.history.length).toBe(before);
    });

    it('the shell\'s /app (a page closed for the hub) is refined by the first pick, not stacked', () => {
        window.history.pushState({ page: 'agents' }, '', '/app');
        const before = window.history.length;
        updateAgentUrl(AGENT, CONV);
        expect(window.location.pathname).toBe(`/app/a/a1b2c3d4/${CONV}`);
        expect(window.history.length).toBe(before);
    });

    it('names the screen of each hub address, and nothing for the shell\'s pages', () => {
        expect(hubPlaceOf('/app')).toEqual({ kind: 'home', direct: false });
        expect(hubPlaceOf('/app', { hub: true, home: 'direct' })).toEqual({ kind: 'home', direct: true });
        expect(hubPlaceOf('/')).toEqual({ kind: 'home', direct: false });
        expect(hubPlaceOf('/app/agents')).toEqual({ kind: 'agents' });
        expect(hubPlaceOf('/app/a/a1b2c3d4')).toEqual({ kind: 'agent', agent: 'a1b2c3d4', conversation: null });
        expect(hubPlaceOf('/a/a1b2c3d4/c0ffee00')).toEqual({ kind: 'agent', agent: 'a1b2c3d4', conversation: 'c0ffee00' });
        expect(hubPlaceOf('/app/d/c0ffee00')).toEqual({ kind: 'direct', conversation: 'c0ffee00' });
        expect(hubPlaceOf('/app/settings')).toBeNull();
        expect(hubPlaceOf('/app/projects/p1')).toBeNull();
    });
});

describe('the Agents overlay', () => {
    it('has its own address; Back from an agent picked there opens it again, and Back once more closes it', async () => {
        const { result } = renderHook(() => useHubOverlays(overlayArgs));
        act(() => result.current.setShowMarketplace(true));
        expect(window.location.pathname).toBe('/app/agents');

        // Pick an agent: the overlay closes and the agent's chat is a new entry.
        act(() => {
            result.current.setShowMarketplace(false);
            updateAgentUrl(AGENT, null);
        });
        expect(window.location.pathname).toBe('/app/a/a1b2c3d4');

        await back();
        expect(window.location.pathname).toBe('/app/agents');
        await waitFor(() => expect(result.current.showMarketplace).toBe(true));

        await back();
        expect(window.location.pathname).toBe('/app');
        await waitFor(() => expect(result.current.showMarketplace).toBe(false));
    });

    it('closes when the menu moves to another place', () => {
        const { result } = renderHook(() => useHubOverlays(overlayArgs));
        act(() => result.current.setShowMarketplace(true));
        expect(window.location.pathname).toBe('/app/agents');
        act(() => navigate('/app/projects'));
        expect(result.current.showMarketplace).toBe(false);
        expect(window.location.pathname).toBe('/app/projects');
    });

    it('opens when the address moves to it', () => {
        const { result } = renderHook(() => useHubOverlays(overlayArgs));
        act(() => navigate('/app/agents'));
        expect(result.current.showMarketplace).toBe(true);
    });

    it('stays open when it is opened together with a move', () => {
        const { result } = renderHook(() => useHubOverlays(overlayArgs));
        act(() => { navigate('/app'); result.current.setShowMarketplace(true); });
        expect(result.current.showMarketplace).toBe(true);
        expect(window.location.pathname).toBe('/app/agents');
    });

    it('closed with its close button, it steps back over its own entry', async () => {
        const { result } = renderHook(() => useHubOverlays(overlayArgs));
        act(() => result.current.setShowMarketplace(true));
        expect(window.location.pathname).toBe('/app/agents');
        const popped = new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true }));
        act(() => result.current.setShowMarketplace(false));
        await popped;
        expect(window.location.pathname).toBe('/app');
    });
});

describe('restoring the screen of an entry', () => {
    const agent: AgentLike = { id: AGENT, name: 'Contract reviewer' } as AgentLike;
    const ports = (over: Partial<HubHistoryPorts> = {}): HubHistoryPorts => ({
        agents: [agent],
        selectedAgentId: null,
        directChatMode: true,
        currentConversationId: null,
        currentDirectConversationId: null,
        selectAgent: vi.fn(),
        clearChat: vi.fn(),
        newAgentChat: vi.fn(),
        selectConversation: vi.fn(async () => {}),
        openDirectChat: vi.fn(),
        selectDirectConversation: vi.fn(async () => {}),
        ...over,
    });

    it('an agent\'s address selects that agent', async () => {
        const p = ports();
        await restoreHubPlace({ kind: 'agent', agent: 'a1b2c3d4', conversation: null }, p);
        expect(p.selectAgent).toHaveBeenCalledWith(agent);
    });

    it('the composer\'s /app opens the composer, unless it is already on screen', async () => {
        const away = ports({ directChatMode: false, selectedAgentId: AGENT });
        await restoreHubPlace({ kind: 'home', direct: true }, away);
        expect(away.openDirectChat).toHaveBeenCalled();

        const there = ports();
        await restoreHubPlace({ kind: 'home', direct: true }, there);
        expect(there.openDirectChat).not.toHaveBeenCalled();
    });

    it('any other /app clears the chosen agent or chat, and leaves the hub alone when nothing is chosen', async () => {
        const away = ports({ directChatMode: false, selectedAgentId: AGENT });
        await restoreHubPlace({ kind: 'home', direct: false }, away);
        expect(away.clearChat).toHaveBeenCalled();

        const nothing = ports({ directChatMode: false });
        await restoreHubPlace({ kind: 'home', direct: false }, nothing);
        expect(nothing.clearChat).not.toHaveBeenCalled();
        expect(nothing.openDirectChat).not.toHaveBeenCalled();
    });

    it('the chat already on screen is left as it is', async () => {
        const p = ports({ directChatMode: false, selectedAgentId: AGENT, currentConversationId: CONV });
        await restoreHubPlace({ kind: 'agent', agent: 'a1b2c3d4', conversation: CONV }, p);
        expect(p.selectConversation).not.toHaveBeenCalled();
    });

    it('resolves a legacy direct link through the checked detail selector', async () => {
        const p = ports();
        await restoreHubPlace({ kind: 'direct', conversation: 'c0ffee00' }, p);
        expect(p.selectDirectConversation).toHaveBeenCalledWith({ id: 'c0ffee00' }, expect.objectContaining({ replace: true }));
    });

    it('a pending load is superseded by Back to the conversation that is still displayed', async () => {
        const p = ports({ currentDirectConversationId: CONV, canWriteConversation: () => false });
        await restoreHubPlace({ kind: 'direct', conversation: CONV }, p);
        expect(p.selectDirectConversation).toHaveBeenCalledWith({ id: CONV }, expect.anything());
    });

    it('the overlay\'s address changes no chat', async () => {
        const p = ports({ directChatMode: false, selectedAgentId: AGENT });
        await restoreHubPlace({ kind: 'agents' }, p);
        expect(p.selectAgent).not.toHaveBeenCalled();
        expect(p.openDirectChat).not.toHaveBeenCalled();
    });
});
