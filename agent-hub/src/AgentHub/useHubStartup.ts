import { useEffect, useEffectEvent, useRef, type Dispatch, type SetStateAction } from 'react';
import { RefusedError } from '../api/mutate';
import { ncDraftSurface } from '@/utils/ncDraft';
import { loadWorkspaceNotebook } from '../api/workspaceNotebook';
import type { ChatMessage } from '../hooks/useChatEngine/types';
import { normalizeLoadedMessages, type ShapedMessage } from '../utils/messageShape';
import scopedStorage from '../utils/scopedStorage';
import { MISSING_CHAT_PATH } from '../authedApp/appRoutes';
import { navigate } from '../router/history';
import { AGENTS_OVERLAY_PATH, updateAgentUrl, updateDirectChatUrl, urlNamesAgent } from './hubUrl';
import type { AgentLike, IdRef } from './useAgentHubData.types';
import { apiRequest, apiUrl } from '@/api/typedRequest';
import { fetchLastUsedChat, saveLastUsedChat, type LastUsedChat } from '@/api/lastUsedChat';

// The multi-step flows behind the hub's startup: which chat to open, and how a
// short conversation id from the address becomes a full one. They read inside
// the startup effects on purpose (and so stay on the fetch-in-effect list):
// each step decides the next from the last answer and writes several pieces of
// hub state in order.

type Conversation = { id: string; project_id?: string | null };

/** The id in `convs` that `prefix` names: the full id, or the 8-character form the URL carries. */
function matchByPrefix(convs: Conversation[], prefix: string): Conversation | undefined {
    return convs.find((c): boolean => c.id === prefix || c.id.startsWith(prefix));
}

/** The JSON answer of a checked GET; null when the server refused it. */
async function getJsonOrNull<T>(pending: Promise<Response>): Promise<T | null> {
    const res = await pending.catch((err: unknown) => {
        if (err instanceof RefusedError) return null;
        throw err;
    });
    return res ? res.json() as Promise<T> : null;
}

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

/** The setters the direct-conversation restore writes. */
interface DirectRestorePorts {
    setCurrentDirectConversation: Dispatch<SetStateAction<IdRef | null>>;
    setDirectChatKBIds: Dispatch<SetStateAction<string[]>>;
    setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
    setSelectedTier: Dispatch<SetStateAction<string>>;
    setNotebookContent: Dispatch<SetStateAction<string>>;
    setShowNotebook: Dispatch<SetStateAction<boolean>>;
    setNotebookLinkedId: Dispatch<SetStateAction<string | null>>;
    openAtLatest: () => void;
    /** The chat context is the conversation's own filing: its project, or none. */
    adoptProject?: (projectId: string | null) => void;
}

/** Open the direct conversation /d/:prefix names: its detail, its knowledge bases, its messages, its notebook. */
async function restoreDirectConversation(prefix: string, ports: DirectRestorePorts): Promise<void> {
    try {
        const convs = await getJsonOrNull<Conversation[]>(apiRequest('GET /ai/direct/conversations'));
        if (!convs) return;
        const match = matchByPrefix(convs, prefix);
        // A link to a chat that was deleted: an empty new chat would look like the chat lost its messages.
        if (!match) { navigate(MISSING_CHAT_PATH, { replace: true, state: {} }); return; }
        const detailData = await getJsonOrNull<IdRef & { knowledgeBaseIds?: unknown; messages?: (ChatMessage & ShapedMessage)[]; model_tier?: string }>(
            apiRequest('GET /ai/direct/conversations/{id}', { params: { id: match.id } }),
        );
        if (!detailData) return;
        ports.setCurrentDirectConversation(detailData);
        ports.adoptProject?.(match.project_id ?? null);
        // The knowledge bases this chat is grounded on come from the detail GET
        // and nowhere else: the server re-checks access on every read, so its
        // list is the authorised one and a missing field means none rather than
        // "keep what the previous chat had".
        ports.setDirectChatKBIds(Array.isArray(detailData.knowledgeBaseIds) ? detailData.knowledgeBaseIds : []);
        // normalizeLoadedMessages also marks policy-removed messages as deleted.
        // A restored chat opens at its latest message (BFSF-453).
        ports.openAtLatest();
        ports.setMessages(normalizeLoadedMessages(detailData.messages || []));
        if (detailData.model_tier) ports.setSelectedTier(detailData.model_tier);
        updateDirectChatUrl(match.id, { replace: true });
        await loadWorkspaceNotebook(
            apiUrl('GET /ai/direct/conversations/{id}/workspace', { params: { id: match.id } }),
            { setNotebookLinkedId: ports.setNotebookLinkedId, setNotebookContent: ports.setNotebookContent, setShowNotebook: ports.setShowNotebook },
            { logLabel: 'Failed to fetch direct notebook from URL:' },
        );
    } catch (e) { console.error('Failed to load direct conversation from URL:', e); }
}

/** The full id of the agent conversation /a/:agent/:prefix names, or undefined. */
export async function findAgentConversation(agentId: string, prefix: string): Promise<string | undefined> {
    const convs = await getJsonOrNull<Conversation[]>(apiRequest('GET /agents/{id}/conversations', { params: { id: agentId } }));
    return convs ? matchByPrefix(convs, prefix)?.id : undefined;
}

/** The full id of the direct conversation /d/:prefix names, or undefined. */
export async function findDirectConversation(prefix: string): Promise<string | undefined> {
    const convs = await getJsonOrNull<Conversation[]>(apiRequest('GET /ai/direct/conversations'));
    return convs ? matchByPrefix(convs, prefix)?.id : undefined;
}

interface HubStartupArgs {
    initialAgentId: string | null;
    initialConversationId: string | null;
    initialDirectConvId: string | null;
    selectedAgent: AgentLike | null;
    setSelectedAgent: Dispatch<SetStateAction<AgentLike | null>>;
    setDirectChatMode: Dispatch<SetStateAction<boolean>>;
    setCurrentConversation: Dispatch<SetStateAction<IdRef | null>>;
    setCurrentDirectConversation: Dispatch<SetStateAction<IdRef | null>>;
    setSelectedTier: Dispatch<SetStateAction<string>>;
    setDirectChatKBIds: Dispatch<SetStateAction<string[]>>;
    setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
    setNotebookContent: Dispatch<SetStateAction<string>>;
    setNotebookSelection: Dispatch<SetStateAction<string>>;
    setShowNotebook: Dispatch<SetStateAction<boolean>>;
    setNotebookLinkedId: Dispatch<SetStateAction<string | null>>;
    openAtLatest: () => void;
    adoptProject?: (projectId: string | null) => void;
    refreshAgents: () => Promise<AgentLike[] | null>;
    loadConversations: (agentId: string) => Promise<void>;
    loadDirectConversations: () => Promise<void>;
    loadLabels: () => Promise<void>;
    loadModelTiers: () => Promise<void>;
    selectConversation: (agentId: string, convId: string) => Promise<void>;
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
    setCurrentConversation, setCurrentDirectConversation, setSelectedTier, setDirectChatKBIds,
    setMessages, setNotebookContent, setNotebookSelection, setShowNotebook, setNotebookLinkedId,
    openAtLatest, adoptProject, refreshAgents, loadConversations, loadDirectConversations, loadLabels, loadModelTiers, selectConversation,
}: HubStartupArgs) {
    const pendingConversationId = useRef(initialConversationId);

    const openDirectChat = useEffectEvent(() => {
        setDirectChatMode(true);
        loadDirectConversations();
        loadLabels();
        loadModelTiers();
    });

    // Load the agents, then open the starting chat. The URL takes priority over
    // the stored preferences; a browser with nothing stored asks the server
    // (in parallel with the agents) where this person left off.
    const runStartup = useEffectEvent(async () => {
        const addressNamesChat = !!(initialAgentId || initialDirectConvId);
        // A Nextcloud action opens its own empty chat, leaving the person's
        // preferred agent and previously open conversation out of the draft.
        const local = addressNamesChat ? null : ncDraftSurface() ? COMPOSER : storedStart();
        const remote = local && !local.known ? fetchLastUsedChat() : null;
        const data = await refreshAgents();
        if (!data) return;
        loadLabels(); // Always load labels on init

        let targetId = initialAgentId;
        if (local) {
            const start = await settleStart(local, remote);
            if (start.direct) openDirectChat();
            else targetId = start.agentId;
        }

        // Auto-load direct chat conversation from URL /d/:convId
        if (initialDirectConvId) {
            setDirectChatMode(true);
            loadModelTiers();
            loadLabels();
            loadDirectConversations().then(() => restoreDirectConversation(initialDirectConvId, {
                setCurrentDirectConversation, setDirectChatKBIds, setMessages, setSelectedTier,
                setNotebookContent, setShowNotebook, setNotebookLinkedId, openAtLatest, adoptProject,
            }));
            scopedStorage.setItem('lastUsedMode', 'direct-chat');
        }
        const targetAgent = targetId ? data.find(a => a.id === targetId || a.id.startsWith(targetId)) : undefined;
        if (targetAgent) setSelectedAgent(targetAgent);
        // An agent that is gone (or no longer shared) is no reason for an
        // empty screen: the composer instead.
        else if (targetId && !initialDirectConvId) {
            // An address that named the gone agent must not keep saying so over the composer.
            if (targetId === initialAgentId) updateDirectChatUrl(null, { replace: true });
            openDirectChat();
        }
    });
    useEffect(() => { runStartup(); }, []);

    // An agent picked (or none): load its conversations, then either open the
    // conversation the address names (once) or put the agent in the address.
    const openAgentConversationFromUrl = useEffectEvent(async (agent: AgentLike) => {
        await loadConversations(agent.id);
        const prefix = pendingConversationId.current;
        if (prefix) {
            pendingConversationId.current = null; // only once
            const convId = await findAgentConversation(agent.id, prefix);
            if (convId) selectConversation(agent.id, convId);
        } else if (!/^\/app\/(?:documents|projects|tasks)(?:\/|$)/.test(window.location.pathname)
            && window.location.pathname !== AGENTS_OVERLAY_PATH
            && !urlNamesAgent(window.location.pathname, agent.id)) {
            // A stored default agent initializes behind the member library, the
            // projects, Tasks and the Agents overlay too: keep those addresses intact. An address
            // that already names this agent (Back to one of its chats) stays.
            updateAgentUrl(agent.id, null, { replace: true });
        }
    });
    const clearConversation = useEffectEvent(() => {
        setMessages([]);
        setCurrentConversation(null);
        setNotebookContent('');
        setNotebookSelection('');
        setShowNotebook(false);
        setNotebookLinkedId(null);
    });
    useEffect(() => {
        if (selectedAgent) openAgentConversationFromUrl(selectedAgent);
        else clearConversation();
    }, [selectedAgent]);
}
