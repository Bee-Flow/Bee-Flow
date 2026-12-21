import { useEffect, useEffectEvent, type Dispatch, type SetStateAction } from 'react';
import { DEFAULT_AGENT_EMOJI, pickAgentAvatar } from '../utils/agentAvatar';
import { generateMessageId } from '../utils/helpers';
import scopedStorage from '../utils/scopedStorage';
import type { conversationSelectors } from './useSelectConversation';
import type { ChatMessage } from '../hooks/useChatEngine/types';
import type { AgentLike, IdRef } from './useAgentHubData';
import { updateAgentUrl } from './hubUrl';
import { RefusedError } from '../api/mutate';
import { apiRequest } from '@/api/typedRequest';

// The "All Chats" aggregation and the window-event listeners that steer the
// hub from outside (Settings' chat-history-mode switch, NotificationCenter's
// "Open in Direct Chat"). Moved verbatim from AgentHub.jsx and called from
// the same position, so hook order is unchanged.
interface UseDirectChatEventsArgs {
    setChatHistoryMode: Dispatch<SetStateAction<string>>;
    isMobile: boolean;
    setSidebarOpen: Dispatch<SetStateAction<boolean>>;
    setDirectChatMode: Dispatch<SetStateAction<boolean>>;
    setSelectedAgent: Dispatch<SetStateAction<AgentLike | null>>;
    setCurrentConversation: Dispatch<SetStateAction<IdRef | null>>;
    setCurrentDirectConversation: Dispatch<SetStateAction<IdRef | null>>;
    setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
    setNotebookContent: Dispatch<SetStateAction<string>>;
    setNotebookSelection: Dispatch<SetStateAction<string>>;
    setShowNotebook: Dispatch<SetStateAction<boolean>>;
    setNotebookLinkedId: Dispatch<SetStateAction<string | null>>;
    updateDirectChatUrl: (convId: string | null) => void;
    loadDirectConversations: () => Promise<void>;
    loadModelTiers: () => Promise<void>;
    selectConversation: ReturnType<typeof conversationSelectors>['selectConversation'];
    /** Leave whatever page or overlay is on screen: the chat that opens must be what the person sees. */
    showChat: () => void;
    beginSelection?: () => { current: () => boolean; finish: () => void };
    resetChatContext: () => void;
}

/** The detail the "Open in Direct Chat" event carries (NotificationCenter). */
interface OpenWithContextDetail {
    title?: string;
    content?: string;
    agentId?: string;
    conversationId?: string;
    surface?: string;
}

/** A finished run's result as the first turn of a chat. */
function resultTurn(noun: string, title: string | undefined, content: string, timestamp: string, avatar: string): ChatMessage[] {
    return [
        { id: generateMessageId(), role: 'user', content: `Show me the result from my ${noun} "${title}"`, timestamp },
        { id: generateMessageId(), role: 'assistant', content, timestamp, respondingAgentAvatar: avatar },
    ];
}

async function lookupAgent(agentId: string, current: () => boolean) {
    try {
        const response = await apiRequest('GET /agents/{id}', { params: { id: agentId } });
        return current() ? await response.json() : null;
    } catch (error) {
        if (error instanceof RefusedError) return null;
        throw error;
    }
}

const useDirectChatEvents = ({
    setChatHistoryMode,
    isMobile, setSidebarOpen,
    setDirectChatMode, setSelectedAgent,
    setCurrentConversation, setCurrentDirectConversation, setMessages,
    setNotebookContent, setNotebookSelection, setShowNotebook, setNotebookLinkedId,
    updateDirectChatUrl, loadDirectConversations, loadModelTiers, selectConversation, showChat, beginSelection, resetChatContext,
}: UseDirectChatEventsArgs) => {
    // Listen for mode changes from Settings panel
    useEffect(() => {
        const handler = (e: Event) => {
            setChatHistoryMode((e as CustomEvent<SetStateAction<string>>).detail);
        };
        window.addEventListener('chatHistoryModeChanged', handler);
        return () => window.removeEventListener('chatHistoryModeChanged', handler);
    }, [setChatHistoryMode]);

    // Listen for "Open in Direct Chat" events from NotificationCenter (AI Task results).
    // An Effect Event: selectConversation and the load helpers are new each render.
    const openWithContext = useEffectEvent(async (detail: OpenWithContextDetail | null | undefined) => {
        const { title, content, agentId, conversationId, surface } = detail || {};
        if (!content) return;
        showChat();
        const selection = beginSelection?.();
        const current = () => selection?.current() ?? true;
        const resetSeed = () => {
            resetChatContext();
            setCurrentConversation(null);
            setCurrentDirectConversation(null);
            setNotebookContent('');
            setNotebookSelection('');
            setShowNotebook(false);
            setNotebookLinkedId(null);
        };
        // What the seeded first message calls the thing — a cowork result
        // announcing itself as "my automation" is the wrong feature's name.
        const noun = surface === 'cowork' ? 'cowork' : 'automation';

        // R2: automation result came from an agent — open the agent's chat
        // (continuing the same conversation the automation ran in when
        // possible) instead of generic direct chat.
        if (agentId) {
            try {
                const agent = await lookupAgent(agentId, current);
                if (!current()) return;
                if (agent) {
                    if (conversationId) {
                        await selectConversation(agentId, conversationId, { agent });
                        return;
                    }
                    resetSeed();
                    setDirectChatMode(false);
                    setSelectedAgent(agent);
                    scopedStorage.setItem('lastUsedMode', 'agent');
                    if (isMobile) setSidebarOpen(false);

                    const now = new Date().toISOString();
                    updateAgentUrl(agent.id, null);
                    setMessages(resultTurn(noun, title, content, now, pickAgentAvatar(agent) || DEFAULT_AGENT_EMOJI));
                    selection?.finish();
                    return;
                }
            } catch (err) {
                console.warn('Failed to open agent for automation result, falling back to direct chat:', err);
            }
        }

        if (!current()) return;
        resetSeed();
        // Default path: direct chat (no agent on the automation, or lookup failed).
        setDirectChatMode(true);
        setSelectedAgent(null);
        setMessages([]);
        scopedStorage.setItem('lastUsedMode', 'direct-chat');
        loadDirectConversations();
        loadModelTiers();
        updateDirectChatUrl(null);
        if (isMobile) setSidebarOpen(false);

        const now = new Date().toISOString();
        setTimeout(() => {
            if (!current()) return;
            setMessages(resultTurn(noun, title, content, now, '🤖'));
            selection?.finish();
        }, 100);
    });
    // The listener is the Effect Event itself (a reference, never called here):
    // the effect only subscribes, the request happens when the event fires.
    const onOpenWithContext = useEffectEvent((e: Event) => { openWithContext((e as CustomEvent<OpenWithContextDetail | null | undefined>).detail); });
    useEffect(() => {
        window.addEventListener('openDirectChatWithContext', onOpenWithContext);
        return () => window.removeEventListener('openDirectChatWithContext', onOpenWithContext);
    }, []);
};

export default useDirectChatEvents;
