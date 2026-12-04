import { useEffect, useEffectEvent, useRef } from 'react';
import { useLocation } from '../router/history';
import { AGENTS_OVERLAY_PATH, canonicalHubPath, HUB_HOME_PATH, isDirectHomeEntry } from './hubUrl';
import { findAgentConversation, findDirectConversation } from './useHubStartup';
import type { AgentLike } from './useAgentHubData.types';

/**
 * Back and Forward inside the hub, and a chat another page opens. Every move to another chat screen is a
 * history entry (./hubUrl); when the browser steps to one, the hub opens the screen that entry names. An
 * address that names one conversation is also opened when another page moves there (navigate(): "Ask Bee"
 * in Documents), since the hub is already on screen behind that page and reads the address only at startup
 * otherwise. The Agents overlay follows its own address (./useHubOverlays); an address outside the hub's
 * chats (Settings, a project, Studio) belongs to the shell and is left alone here.
 */

/** What a hub address names. */
export type HubPlace =
    | { kind: 'home'; direct: boolean }
    | { kind: 'agents' }
    | { kind: 'agent'; agent: string; conversation: string | null }
    | { kind: 'direct'; conversation: string };

/**
 * The hub screen an address names, or null for an address that is not one of the hub's chats.
 * /app is the composer of a new direct chat when the hub wrote it so, else the hub with nothing chosen.
 */
export function hubPlaceOf(pathname: string, state: unknown = null): HubPlace | null {
    const path = canonicalHubPath(pathname);
    if (path === HUB_HOME_PATH) return { kind: 'home', direct: isDirectHomeEntry(state) };
    if (path === AGENTS_OVERLAY_PATH) return { kind: 'agents' };
    const parts = path.split('/').filter(Boolean);
    if (parts[0] !== 'app' || !parts[2]) return null;
    if (parts[1] === 'd') return { kind: 'direct', conversation: parts[2] };
    if (parts[1] === 'a') return { kind: 'agent', agent: parts[2], conversation: parts[3] || null };
    return null;
}

/** The hub as it is now, and the moves that open a screen. Each move writes the address it opens, which is the one already there. */
export interface HubHistoryPorts {
    agents: AgentLike[];
    selectedAgentId: string | null;
    directChatMode: boolean;
    currentConversationId: string | null;
    currentDirectConversationId: string | null;
    /** Select an agent with a new chat, leaving the address as it is (a conversation of it follows). */
    selectAgentKeepingUrl: (agent: AgentLike) => void;
    selectAgent: (agent: AgentLike) => void;
    /** No agent and no chat chosen. */
    clearChat: () => void;
    newAgentChat: () => void;
    selectConversation: (agentId: string, convId: string) => Promise<void>;
    /** Open the direct chat with nothing chosen, leaving the address as it is. */
    openDirectChatKeepingUrl: () => void;
    openDirectChat: () => void;
    selectDirectConversation: (conv: { id: string }) => Promise<void>;
}

async function restoreAgentChat(place: { agent: string; conversation: string | null }, ports: HubHistoryPorts): Promise<void> {
    const agent = ports.agents.find((a) => a.id.startsWith(place.agent));
    if (!agent) return;
    const sameAgent = !ports.directChatMode && ports.selectedAgentId === agent.id;
    if (!place.conversation) {
        if (!sameAgent) ports.selectAgent(agent);
        else if (ports.currentConversationId) ports.newAgentChat();
        return;
    }
    if (sameAgent && ports.currentConversationId?.startsWith(place.conversation)) return;
    if (!sameAgent) ports.selectAgentKeepingUrl(agent);
    const convId = await findAgentConversation(agent.id, place.conversation);
    if (convId) await ports.selectConversation(agent.id, convId);
}

async function restoreDirectChat(conversation: string, ports: HubHistoryPorts): Promise<void> {
    if (ports.directChatMode && ports.currentDirectConversationId?.startsWith(conversation)) return;
    if (!ports.directChatMode) ports.openDirectChatKeepingUrl();
    const convId = await findDirectConversation(conversation);
    if (convId) await ports.selectDirectConversation({ id: convId });
}

/** Open the screen `place` names; nothing when it is already on screen. */
export async function restoreHubPlace(place: HubPlace, ports: HubHistoryPorts): Promise<void> {
    if (place.kind === 'agents') return;
    if (place.kind === 'home') {
        if (place.direct) {
            if (ports.directChatMode && !ports.currentDirectConversationId) return;
            ports.openDirectChat();
        } else if (ports.selectedAgentId || ports.currentDirectConversationId) {
            ports.clearChat();
        }
        return;
    }
    if (place.kind === 'agent') return restoreAgentChat(place, ports);
    return restoreDirectChat(place.conversation, ports);
}

/** Does this place name one conversation? */
const namesConversation = (place: HubPlace): boolean => place.kind === 'direct' || (place.kind === 'agent' && !!place.conversation);

/** Restore the hub screen on Back and Forward, and open the conversation an address another page moved to names. */
export default function useHubHistory(ports: HubHistoryPorts): void {
    const open = useEffectEvent((place: HubPlace) => {
        restoreHubPlace(place, ports).catch((err: unknown) => console.error('[AgentHub] Failed to open the screen of this address:', err));
    });
    // A conversation's address: every published move (navigate() or Back/Forward) after the one the hub started on.
    const location = useLocation();
    const startedOn = useRef(location);
    useEffect(() => {
        if (location === startedOn.current) return;
        const place = hubPlaceOf(location.pathname, location.state);
        if (place && namesConversation(place)) open(place);
    }, [location]);
    // Every other place of the hub, on Back and Forward.
    const onPop = useEffectEvent(() => {
        const place = hubPlaceOf(window.location.pathname, window.history.state);
        if (place && !namesConversation(place)) open(place);
    });
    useEffect(() => {
        const listener = () => onPop();
        window.addEventListener('popstate', listener);
        return () => window.removeEventListener('popstate', listener);
    }, []);
}
