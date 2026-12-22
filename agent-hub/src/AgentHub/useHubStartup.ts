import { useEffect, useEffectEvent, useRef, type Dispatch, type SetStateAction } from 'react';
import { ncDraftSurface } from '@/utils/ncDraft';
import scopedStorage from '../utils/scopedStorage';
import { MISSING_CHAT_PATH } from '../authedApp/appRoutes';
import { navigate } from '../router/history';
import { AGENTS_OVERLAY_PATH, updateAgentUrl, updateDirectChatUrl, urlNamesAgent } from './hubUrl';
import type { AgentLike } from './useAgentHubData.types';
import type { conversationSelectors } from './useSelectConversation';
import { fetchLastUsedChat, saveLastUsedChat, type LastUsedChat } from '@/api/lastUsedChat';

/** What the stored preferences say the hub should open on, for an address that names nothing. */
export interface StoredStart {
    /** An agent id (or prefix) to select, or null. */
    agentId: string | null;
    /** Open the direct chat. */
    direct: boolean;
    /** False when this browser has nothing stored: the server's copy may know more. */
    known: boolean;
}

/** The composer: what the hub opens on when nothing says otherwise. */
const COMPOSER: StoredStart = { agentId: null, direct: true, known: true };
const agentStart = (agentId: string | null): StoredStart => (agentId ? { agentId, direct: false, known: true } : COMPOSER);

/**
 * The starting chat from the user's stored preferences. These keys are
 * user-specific, so they must not survive an account switch on a shared browser.
 * Nothing stored means the composer (direct chat), never the empty "pick an
 * agent" screen: everyone can chat without choosing an agent first.
 */
export function storedStart(): StoredStart {
    const mode = scopedStorage.getItem('defaultAgentMode') || 'last-used';
    if (mode === 'specific') return agentStart(scopedStorage.getItem('defaultAgentId'));
    if (mode !== 'last-used') return COMPOSER;
    const last = scopedStorage.getItem('lastUsedMode');
    if (last === 'direct-chat') return COMPOSER;
    const agentId = scopedStorage.getItem('lastUsedAgentId');
    if (agentId) return agentStart(agentId);
    return { ...COMPOSER, known: false };
}

/** The start the server's copy of the last chat asks for. */
export function startFromLastUsed(chat: LastUsedChat | null): StoredStart {
    return chat?.mode === 'agent' ? agentStart(chat.agentId) : COMPOSER;
}

/** Keep this browser's copy in step with the server's, so the next load reads it at once. */
function seedLocalStart(chat: LastUsedChat): void {
    scopedStorage.setItem('lastUsedMode', chat.mode);
    if (chat.agentId) scopedStorage.setItem('lastUsedAgentId', chat.agentId);
    scopedStorage.setItem('lastUsedChatSynced', JSON.stringify(chat));
}

/** This browser's start, or the server's when this browser had nothing stored. */
async function settleStart(local: StoredStart, remote: Promise<LastUsedChat | null> | null): Promise<StoredStart> {
    const lastUsed = remote ? await remote : null;
    if (!lastUsed) return local;
    seedLocalStart(lastUsed);
    return startFromLastUsed(lastUsed);
}

/**
 * Remember the chat on screen (the direct chat, or one agent) on the server,
 * so a new browser or device opens there too. Once per change: what this
 * browser last sent is kept beside it and not sent again.
 */
export function useRememberLastChat(selectedAgentId: string | null, directChatMode: boolean): void {
    // The state the hub mounts with is not a choice (a phone starts in the
    // direct chat before the startup has read anything): only what follows is
    // remembered, so it never races the startup's own read of the server copy.
    const mountedWith = useRef<string | null>(null);
    const moved = useRef(false);
    useEffect(() => {
        const chat: LastUsedChat | null = selectedAgentId
            ? { mode: 'agent', agentId: selectedAgentId }
            : directChatMode ? { mode: 'direct-chat', agentId: null } : null;
        const sent = JSON.stringify(chat);
        mountedWith.current ??= sent;
        if (!moved.current && sent === mountedWith.current) return;
        moved.current = true;
        if (!chat || ncDraftSurface()) return;
        if (scopedStorage.getItem('lastUsedChatSynced') === sent) return;
        scopedStorage.setItem('lastUsedChatSynced', sent);
        saveLastUsedChat(chat);
    }, [selectedAgentId, directChatMode]);
}

function localStart(addressNamesChat: boolean) {
    if (addressNamesChat) return null;
    return ncDraftSurface() ? COMPOSER : storedStart();
}

function resolveAgent(agents: AgentLike[], id: string | null | undefined) {
    return id ? agents.find(agent => agent.id === id || agent.id.startsWith(id)) : undefined;
}

interface HubStartupArgs {
    initialAgentId: string | null;
    initialConversationId: string | null;
    initialDirectConvId: string | null;
    selectedAgent: AgentLike | null;
    setSelectedAgent: Dispatch<SetStateAction<AgentLike | null>>;
    setDirectChatMode: Dispatch<SetStateAction<boolean>>;
    selectionVersion: () => number;
    canWriteConversation: () => boolean;
    cancelSelection: () => void;
    refreshAgents: () => Promise<AgentLike[] | null>;
    loadConversations: (agentId: string) => Promise<void>;
    loadDirectConversations: () => Promise<void>;
    loadLabels: () => Promise<void>;
    loadModelTiers: () => Promise<void>;
    selectConversation: ReturnType<typeof conversationSelectors>['selectConversation'];
    selectDirectConversation: ReturnType<typeof conversationSelectors>['selectDirectConversation'];
}

function initialAddress(agent?: AgentLike) {
    const target = window.location.pathname;
    return {
        initial: true, replace: true, agent,
        missing: () => navigate(MISSING_CHAT_PATH, { replace: true, state: {} }),
        unavailable: () => {
            if (window.location.pathname !== target) return;
            if (agent) updateAgentUrl(agent.id, null, { replace: true });
            else updateDirectChatUrl(null, { replace: true });
        },
    };
}

/**
 * What the hub does when it opens, and when an agent is picked: choose the
 * starting chat from the URL or the stored defaults, and resolve a short
 * conversation id from the address (/a/:agent/:conv, /d/:conv) to the full one.
 * These are ordered, multi-step flows (list, match by prefix, open the detail,
 * then its notebook) that write several pieces of hub state in sequence, so
 * they stay as flows rather than becoming independent reads.
 */
export default function useHubStartup({
    initialAgentId, initialConversationId, initialDirectConvId,
    selectedAgent, setSelectedAgent, setDirectChatMode,
    selectionVersion, canWriteConversation, cancelSelection, refreshAgents, loadConversations, loadDirectConversations, loadLabels, loadModelTiers,
    selectConversation, selectDirectConversation,
}: HubStartupArgs) {
    const openDirectChat = useEffectEvent(() => {
        setDirectChatMode(true);
        loadDirectConversations();
        loadLabels();
        loadModelTiers();
    });

    // Load the agents, then open the starting chat. The URL takes priority over
    // the stored preferences; a browser with nothing stored asks the server
    // (in parallel with the agents) where this person left off.
    const selectInitialAgent = useEffectEvent((agents: AgentLike[], targetId: string) => {
        const agent = resolveAgent(agents, targetId);
        if (!agent) {
            // Replace the stale address before enabling the empty composer.
            if (targetId === initialAgentId) updateDirectChatUrl(null, { replace: true });
            openDirectChat();
            if (initialAgentId) cancelSelection();
            return;
        }
        setSelectedAgent(agent);
        setDirectChatMode(false);
        if (initialConversationId) void selectConversation(agent.id, initialConversationId, initialAddress(agent));
        else if (initialAgentId) cancelSelection();
    });
    const runStartup = useEffectEvent(async () => {
        const version = selectionVersion();
        const addressNamesChat = !!(initialAgentId || initialDirectConvId);
        // A Nextcloud action opens its own empty chat, leaving the person's
        // preferred agent and previously open conversation out of the draft.
        const local = localStart(addressNamesChat);
        const remote = local && !local.known ? fetchLastUsedChat() : null;
        const data = await refreshAgents();
        if (version !== selectionVersion()) return;
        if (!data && !addressNamesChat) return;
        loadLabels(); // Always load labels on init

        let targetId = initialAgentId;
        if (local) {
            const start = await settleStart(local, remote);
            if (version !== selectionVersion()) return;
            if (start.direct) openDirectChat();
            else targetId = start.agentId;
        }

        // Auto-load direct chat conversation from URL /d/:convId
        if (initialDirectConvId) {
            openDirectChat();
            void selectDirectConversation(initialDirectConvId, initialAddress());
            scopedStorage.setItem('lastUsedMode', 'direct-chat');
            return;
        }
        if (targetId) selectInitialAgent(data ?? [], targetId);
    });
    useEffect(() => { runStartup(); }, []);

    const writeAgentAddress = useEffectEvent((agentId: string, version: number) => {
        if (selectedAgent?.id !== agentId || version !== selectionVersion() || !canWriteConversation()
            || /^\/app\/(?:documents|projects|tasks)(?:\/|$)/.test(window.location.pathname)
            || window.location.pathname === AGENTS_OVERLAY_PATH || urlNamesAgent(window.location.pathname, agentId)) return;
        updateAgentUrl(agentId, null, { replace: true });
    });
    const loadAgentChats = useEffectEvent(async (agent: AgentLike) => {
        const version = selectionVersion();
        await loadConversations(agent.id);
        writeAgentAddress(agent.id, version);
    });
    useEffect(() => {
        if (selectedAgent) void loadAgentChats(selectedAgent);
    }, [selectedAgent]);
}
