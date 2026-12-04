import { normalizeLoadedMessages } from '../utils/messageShape';
import scopedStorage from '../utils/scopedStorage';
import { loadWorkspaceNotebook } from '../api/workspaceNotebook';
import type { SetStateAction } from 'react';
import type { ConversationRow } from './useConversationMeta';
import type { AgentLike } from './useAgentHubData';
import type { UseAgentHubActionsArgs } from './useAgentHubActions.types';
import { ApiError, RefusedError } from '../api/mutate';
import { apiFetch, apiRequest, apiUrl } from '@/api/typedRequest';
import useHubHistory from './useHubHistory';
import { spokenInOnServer } from './directChatSpokenIn';

// Navigation-level handlers of the hub: selecting agents and conversations,
// entering direct chat, new chat / delete, search-result routing, favourites,
// unpublish and the notebook save/open-in-notebook paths. Plain closures
// moved verbatim from AgentHub.jsx; they are recreated per render exactly as
// before. The one hook here, useHubHistory, opens the screen of an address the
// browser's Back or Forward steps to with these same handlers.
// `closeAllOverlays` stays in AgentHub.jsx (it is pinned by
// AgentHub.overlayOrder.test.js) and is passed in.
const useAgentHubActions = ({
    agents, conversations, favorites, setFavorites,
    selectedAgent, setSelectedAgent, directChatMode, setDirectChatMode,
    currentConversation, setCurrentConversation,
    currentDirectConversation, setCurrentDirectConversation,
    setConversations, setDirectConversations, setAllAgentConversations,
    setMessages, setDirectSessionSkills, setDirectActivatedSessionSkillIds, setDirectCompletedSessionSkillIds,
    setDirectChatKBIds,
    setNotebookContent, setNotebookSelection, setShowNotebook,
    notebookLinkedId, setNotebookLinkedId,
    setSelectedTier, setDesignMode,
    setShowMarketplace,
    setShowProjectsStore, setActiveProjectId, setShowSearch,
    isMobile, setSidebarOpen, closeAllOverlays,
    updateAgentUrl, updateDirectChatUrl,
    refreshAgents, selectConversation, loadDirectConversations, loadModelTiers,
    onNavigate,
    confirm,
    openAtLatest,
    clearActiveProject,
}: UseAgentHubActionsArgs) => {
    // --- Actions ---

    // `writeUrl: false` is Back or Forward to a conversation of this agent: that address is already there.
    const selectAgentScreen = (agent: AgentLike | null, writeUrl: boolean) => {
        closeAllOverlays();
        setSelectedAgent(agent);
        setDesignMode(false);
        setDirectChatMode(false);
        // A fresh chat with an agent is not in a project unless the caller
        // sets one AFTER this call (the state updates are applied in order).
        clearActiveProject();

        // Auto-start new chat — reset notebook only when switching agents
        setCurrentConversation({ id: null, title: 'New Chat', messages: [] });
        setMessages([]);
        setNotebookContent('');
        setNotebookSelection('');
        setShowNotebook(false);
        setNotebookLinkedId(null);

        // Auto-close sidebar on mobile
        if (isMobile) setSidebarOpen(false);

        // Persist last used & update URL
        if (agent) {
            scopedStorage.setItem('lastUsedAgentId', agent.id);
            scopedStorage.setItem('lastUsedMode', 'agent');
            if (writeUrl) updateAgentUrl(agent.id, null);
        } else if (writeUrl) {
            updateAgentUrl(null, null);
        }
    };
    const handleSelectAgent = (agent: AgentLike | null) => selectAgentScreen(agent, true);

    // `writeUrl: false` is Back or Forward to a direct conversation: that address is already there.
    const openDirectChatScreen = (writeUrl: boolean) => {
        setDirectChatMode(true);
        setSelectedAgent(null);
        setCurrentConversation(null);
        setMessages([]);
        setCurrentDirectConversation(null);
        setDirectSessionSkills([]);
        setDirectActivatedSessionSkillIds([]);
        setDirectCompletedSessionSkillIds([]);
        // A new chat is grounded on nothing until this one says otherwise —
        // carrying the previous conversation's bases over would attach them
        // silently on the first turn.
        setDirectChatKBIds([]);
        setNotebookContent('');
        setNotebookSelection('');
        setShowNotebook(false);
        setNotebookLinkedId(null);
        setSelectedTier('auto');
        setShowMarketplace(false);
        setShowProjectsStore(false);
        setActiveProjectId(null);
        // A new chat is private until the person files it: the project that was
        // the chat context a moment ago must not ride along. Callers that mean
        // "new chat IN a project" set it after this call.
        clearActiveProject();
        closeAllOverlays();
        scopedStorage.setItem('lastUsedMode', 'direct-chat');
        loadDirectConversations();
        loadModelTiers();
        if (writeUrl) updateDirectChatUrl(null);
    };
    const handleDirectChat = () => openDirectChatScreen(true);

    const handleSelectDirectConversation = async (conv: { id: string }) => {
        try {
            const res = await apiRequest('GET /ai/direct/conversations/{id}', { params: { id: conv.id } }).catch((err: unknown) => {
                if (err instanceof RefusedError) return null;
                throw err;
            });
            if (res) {
                const data = await res.json();
                setCurrentDirectConversation(data);
                setDirectSessionSkills(Array.isArray(data.sessionSkills) ? data.sessionSkills : []);
                setDirectActivatedSessionSkillIds(Array.isArray(data.activatedSessionSkillIds) ? data.activatedSessionSkillIds : []);
                setDirectCompletedSessionSkillIds(Array.isArray(data.completedSessionSkillIds) ? data.completedSessionSkillIds : []);
                // What this chat is grounded on is the SERVER's answer, re-authorised
                // on this read — never what the previous conversation left in state. A
                // missing field means none: the composer then shows an empty pill, which
                // is only honest because the list itself came back.
                setDirectChatKBIds(Array.isArray(data.knowledgeBaseIds) ? data.knowledgeBaseIds : []);
                // normalizeLoadedMessages handles both the deleted-placeholder
                // marking AND lifting legacy string thinking into the canonical
                // thinkingParts shape the UI expects. A picked chat opens at
                // its latest message (BFSF-453). A chat without messages has no
                // latest one: scrolling there hid the notice that says so
                // behind the bar above it.
                if ((data.messages || []).length > 0) openAtLatest();
                setMessages(normalizeLoadedMessages(data.messages || []));
                if (data.model_tier) setSelectedTier(data.model_tier);
                updateDirectChatUrl(conv.id);

                // Fetch notebook content — always swap to match the selected conversation
                await loadWorkspaceNotebook(
                    apiUrl('GET /ai/direct/conversations/{id}/workspace', { params: { id: conv.id } }),
                    { setNotebookLinkedId, setNotebookContent, setShowNotebook },
                    { logLabel: 'Failed to fetch direct notebook' },
                );
            }
        } catch (e) { console.error('Failed to load direct conversation:', e); }
    };

    // A direct chat that no longer exists (deleted here, or gone with its untouched new file): it leaves the chat
    // lists, and when it is the chat on screen, the screen shows a new chat instead.
    const handleDirectConversationGone = (convId: string) => {
        setDirectConversations(prev => prev.filter(c => c.id !== convId));
        setAllAgentConversations(prev => prev.filter(c => c.id !== convId));
        if (currentDirectConversation?.id === convId) {
            setCurrentDirectConversation(null);
            setMessages([]);
            setDirectSessionSkills([]);
            setDirectActivatedSessionSkillIds([]);
            setDirectChatKBIds([]);
        }
    };

    const handleDeleteDirectConversation = async (convId: string) => {
        try {
            const res = await apiFetch('DELETE /ai/direct/conversations/{id}', { params: { id: convId } });
            if (res && res.ok === false) return false;
            handleDirectConversationGone(convId);
            return true;
        } catch (e) { console.error('Failed to delete direct conversation:', e); return false; }
    };

    // A chat made for a file and left without a word (untouchedFileChats.ts): deleted unless spoken in from another tab.
    const handleDropUntouchedDirectConversation = async (convId: string) => !(await spokenInOnServer(convId)) && handleDeleteDirectConversation(convId);

    const handleNewChat = () => {
        closeAllOverlays();
        clearActiveProject();
        if (directChatMode) {
            setCurrentDirectConversation(null);
            setMessages([]);
            setDirectSessionSkills([]);
            setDirectActivatedSessionSkillIds([]);
            setDirectChatKBIds([]);
            setNotebookContent('');
            setNotebookSelection('');
            setShowNotebook(false);
            setNotebookLinkedId(null);
            setSelectedTier('auto');
            updateDirectChatUrl(null);
            return;
        }
        if (!selectedAgent) {
            // No agent selected — fall back to direct chat mode
            setDirectChatMode(true);
            setSelectedAgent(null);
            setCurrentDirectConversation(null);
            setMessages([]);
            setDirectSessionSkills([]);
            setDirectActivatedSessionSkillIds([]);
            setNotebookContent('');
            setNotebookSelection('');
            setShowNotebook(false);
            setNotebookLinkedId(null);
            setSelectedTier('auto');
            scopedStorage.setItem('lastUsedMode', 'direct-chat');
            loadDirectConversations();
            loadModelTiers();
            updateDirectChatUrl(null);
            return;
        }
        setCurrentConversation({ id: null, title: 'New Chat', messages: [] });
        setMessages([]);
        setSelectedTier('auto');
        setNotebookContent('');
        setNotebookSelection('');
        setShowNotebook(false);
        setNotebookLinkedId(null);
        updateAgentUrl(selectedAgent.id, null);
    };
    const handleDeleteConversation = async (convId: string, agentId?: string | null) => {
        try {
            agentId = agentId || selectedAgent?.id;
            if (!agentId) {
                console.error('Delete failed: no agentId available');
                return false;
            }
            try {
                await apiRequest('DELETE /agents/{id}/conversations/{convId}', { params: { id: agentId, convId } });
            } catch (err) {
                if (!(err instanceof ApiError)) throw err;
                console.error('Delete failed with status:', err.status);
                return false;
            }
            setConversations(prev => prev.filter(c => c.id !== convId));
            setAllAgentConversations(prev => prev.filter(c => c.id !== convId));
            if (currentConversation?.id === convId) {
                handleNewChat();
            }
            return true;
        } catch (err) {
            console.error("Delete failed", err);
            return false;
        }
    };

    const handleSearchResultSelect = (result: { kind?: string; id: string; agent_id: string }) => {
        setShowSearch(false);
        if (result.kind === 'direct') {
            setDirectChatMode(true);
            handleSelectDirectConversation({ id: result.id });
            return;
        }
        // Switch agent if needed
        if (!selectedAgent || selectedAgent.id !== result.agent_id) {
            const agent = agents.find(a => a.id === result.agent_id);
            if (agent) {
                handleSelectAgent(agent);
            }
        }
        // Open conversation
        selectConversation(result.agent_id, result.id);
    };

    const getGroupedConversations = () => {
        const groups: Record<'Today' | 'Yesterday' | 'Last 30 Days' | 'Older', ConversationRow[]> = { Today: [], Yesterday: [], 'Last 30 Days': [], Older: [] };

        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

        conversations.forEach(c => {
            const date = new Date(c.updated_at as string);
            const msgStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());

            // Rounded: both ends are local midnights, and a day on which the
            // clocks go forward is 23 hours long (see sidebarConversations).
            const diffDays = Math.round((todayStart.getTime() - msgStart.getTime()) / (1000 * 60 * 60 * 24));

            if (diffDays <= 0) groups.Today.push(c);
            else if (diffDays === 1) groups.Yesterday.push(c);
            else if (diffDays <= 30) groups['Last 30 Days'].push(c);
            else groups.Older.push(c);
        });
        return Object.entries(groups).filter(([_, list]) => list.length > 0);
    };

    const handleToggleFavorite = async (id: string) => {
        const wasFav = favorites.includes(id);
        const newFavs = wasFav ? favorites.filter(f => f !== id) : [...favorites, id];
        setFavorites(newFavs);
        try {
            try {
                await apiRequest(wasFav ? 'DELETE /agents/{id}/favorite' : 'PUT /agents/{id}/favorite', { params: { id } });
            } catch (err) {
                if (!(err instanceof ApiError)) throw err;
                throw new Error(`HTTP ${err.status}`);
            }
        } catch (e) {
            console.error('[AgentHub] Failed to toggle agent favorite:', e);
            setFavorites(favorites);
        }
    };

    const handleUnpublishAgent = async (agentId: string) => {
        if (!(await confirm({ title: 'Unpublish this agent?', description: 'It will no longer be visible in the Agent Store, but its configuration will be preserved.', confirmLabel: 'Unpublish', destructive: true }))) return;
        try {
            const res = await apiRequest('PATCH /agents/{id}/publish', { params: { id: agentId }, body: { isPublished: false } }).catch((err: unknown) => {
                if (err instanceof ApiError) return null;
                throw err;
            });
            if (res) {
                // If this was the currently selected agent, deselect it
                if (selectedAgent?.id === agentId) {
                    setSelectedAgent(null);
                }
                refreshAgents();
            }
        } catch (err) {
            console.error('Failed to unpublish agent:', err);
        }
    };

    const saveNotebook = async (content: SetStateAction<string>, nbId?: string | null) => {
        setNotebookContent(content); // Optimistic update

        // If a new notebook ID was provided, persist it
        const notebookIdToSave = nbId !== undefined ? nbId : notebookLinkedId;

        try {
            if (directChatMode && currentDirectConversation?.id) {
                // Direct chat notebook save
                await apiFetch('PUT /ai/direct/conversations/{id}/workspace', {
                    params: { id: currentDirectConversation.id },
                    body: { content: content as string, notebookId: notebookIdToSave },
                });
            } else if (selectedAgent && currentConversation?.id) {
                // Agent chat notebook save
                await apiFetch('PUT /agents/{id}/conversations/{convId}/workspace', {
                    params: { id: selectedAgent.id, convId: currentConversation.id },
                    body: { content: content as string, notebookId: notebookIdToSave },
                });
            }
        } catch (err) {
            console.error('Failed to save notebook', err);
        }
    };

    const handleOpenInNotebook = async (markdownContent: string, existingNotebookId?: string | null) => {
        try {
            let nbId = existingNotebookId;

            // If no existing notebook, create one
            if (!nbId) {
                let createRes: Response;
                try {
                    createRes = await apiRequest('POST /api/notebooks', { body: { name: `Chat Notebook – ${new Date().toLocaleDateString()}` } });
                } catch (err) {
                    if (!(err instanceof ApiError)) throw err;
                    throw new Error('Failed to create notebook');
                }
                const { notebook } = await createRes.json();
                nbId = notebook.id;
            }

            // Sync markdown content to the notebook's document field
            await apiFetch('PUT /api/notebooks/{id}', { params: { id: String(nbId) }, body: { documentContent: markdownContent } });

            // Navigate to the notebook
            if (onNavigate) onNavigate(`notebooks/${nbId}`);
        } catch (err) {
            console.error('[AgentHub] Failed to open in notebook:', err);
        }
    };

    useHubHistory({
        agents,
        selectedAgentId: selectedAgent?.id ?? null,
        directChatMode: !!directChatMode,
        currentConversationId: currentConversation?.id ?? null,
        currentDirectConversationId: currentDirectConversation?.id ?? null,
        selectAgentKeepingUrl: (agent) => selectAgentScreen(agent, false),
        selectAgent: handleSelectAgent,
        clearChat: () => handleSelectAgent(null),
        newAgentChat: handleNewChat,
        selectConversation,
        openDirectChatKeepingUrl: () => openDirectChatScreen(false),
        openDirectChat: handleDirectChat,
        selectDirectConversation: handleSelectDirectConversation,
    });

    return {
        handleSelectAgent, handleDirectChat,
        handleSelectDirectConversation, handleDeleteDirectConversation, handleDirectConversationGone,
        handleDropUntouchedDirectConversation, handleNewChat, handleDeleteConversation, handleSearchResultSelect,
        getGroupedConversations, handleToggleFavorite, handleUnpublishAgent,
        saveNotebook, handleOpenInNotebook,
    };
};

export default useAgentHubActions;
