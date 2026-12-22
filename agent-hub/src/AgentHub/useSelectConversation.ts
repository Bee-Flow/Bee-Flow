import { fetchAgentConversation } from '../api/queries/hubDataFetches';
import { loadWorkspaceNotebook, type NotebookSetters } from '../api/workspaceNotebook';
import { RefusedError } from '../api/mutate';
import { apiRequest, apiUrl } from '@/api/typedRequest';
import { type ChatMessage } from '../hooks/useChatEngine/types';
import { hasRenderableContent, normalizeLoadedMessages, type ShapedMessage } from '../utils/messageShape';
import type { SessionSkill } from '../components/skills/sessionSkillState';
import { updateAgentUrl, updateDirectChatUrl, type HubUrlOptions } from './hubUrl';
import type { AgentLike, IdRef } from './useAgentHubData.types';

interface ConversationDetail extends IdRef {
    id: string;
    project_id?: string | null;
    model_tier?: string;
    messages?: (ChatMessage & ShapedMessage)[] | string;
    knowledgeBaseIds?: string[];
    sessionSkills?: SessionSkill[];
    activatedSessionSkillIds?: string[];
    completedSessionSkillIds?: string[];
}

interface Selection {
    current: () => boolean;
    finish: () => void;
}

interface SelectionOptions extends HubUrlOptions {
    onSelected?: () => void;
    missing?: () => void;
    unavailable?: () => void;
    initial?: boolean;
    agent?: AgentLike;
}

interface SelectionPorts extends NotebookSetters {
    beginSelection: () => Selection;
    restoreAddress: () => void;
    setConversationMode: (agent: AgentLike | null, id: string, initial?: boolean) => void;
    findAgent: (id: string) => AgentLike | undefined;
    setCurrentConversation: (detail: IdRef) => void;
    setCurrentDirectConversation: (detail: IdRef) => void;
    setDirectChatKBIds: (ids: string[]) => void;
    setDirectSessionSkills: (skills: SessionSkill[]) => void;
    setDirectActivatedSessionSkillIds: (ids: string[]) => void;
    setDirectCompletedSessionSkillIds: (ids: string[]) => void;
    setSelectedTier: (tier: string) => void;
    setMessages: (messages: ChatMessage[]) => void;
    setNotebookSelection: (content: string) => void;
    adoptProject?: (id: string | null) => void;
    openAtLatest: () => void;
}

function conversationMessages(raw: ConversationDetail['messages'], agentId: string | undefined) {
    const rows = typeof raw === 'string' ? JSON.parse(raw) : raw || [];
    const messages = normalizeLoadedMessages<ChatMessage & ShapedMessage>(rows);
    if (!agentId) return messages;
    return messages.filter(m => m.role !== 'tool' && m.role !== 'system' && hasRenderableContent(m))
        .map(({ toolCall, isStreaming, ...clean }) => {
            if (clean.role === 'assistant' && typeof clean.content === 'string') {
                clean.content = clean.content.replace(/\{\s*"action":\s*"[^"]*"\s*,\s*"action_input":\s*"[^"]*"(?:\s*\}\s*,\s*"thought":\s*"[^"]*"\s*\}|\s*\})/g, '').trim();
            }
            return clean;
        })
        .filter(m => m.role === 'user' || hasRenderableContent(m));
}

async function readNotebook(id: string, agentId?: string) {
    const workspaceUrl = agentId
        ? apiUrl('GET /agents/{id}/conversations/{convId}/workspace', { params: { id: agentId, convId: id } })
        : apiUrl('GET /ai/direct/conversations/{id}/workspace', { params: { id: id } });
    const notebook = { id: null as string | null, content: '', show: false };
    await loadWorkspaceNotebook(workspaceUrl, {
        setNotebookLinkedId: id => { notebook.id = id; },
        setNotebookContent: content => { notebook.content = content; },
        setShowNotebook: show => { notebook.show = show; },
    });
    return notebook;
}

function publishSelection(ports: SelectionPorts, data: ConversationDetail,
    context: { agentId?: string; agent?: AgentLike | null; url?: SelectionOptions; messages: ChatMessage[];
        notebook: Awaited<ReturnType<typeof readNotebook>> }) {
    const { agent, agentId, url, messages, notebook } = context;
    ports.setConversationMode(agent ?? null, data.id, url?.initial);
    if (agentId) {
        ports.setCurrentConversation(data);
        updateAgentUrl(agentId, data.id, url);
    } else {
        ports.setCurrentDirectConversation(data);
        ports.setDirectChatKBIds(data.knowledgeBaseIds ?? []);
        ports.setDirectSessionSkills(data.sessionSkills ?? []);
        ports.setDirectActivatedSessionSkillIds(data.activatedSessionSkillIds ?? []);
        ports.setDirectCompletedSessionSkillIds(data.completedSessionSkillIds ?? []);
        ports.setSelectedTier(data.model_tier || 'auto');
        updateDirectChatUrl(data.id, url);
    }
    ports.adoptProject?.(data.project_id ?? null);
    if (messages.length) ports.openAtLatest();
    ports.setMessages(messages);
    ports.setNotebookSelection('');
    ports.setNotebookLinkedId(notebook.id);
    ports.setNotebookContent(notebook.content);
    ports.setShowNotebook(notebook.show);
    url?.onSelected?.();
}

function unavailable(status: number | undefined, url?: SelectionOptions) {
    if (status === 404 && url?.missing) url.missing();
    else url?.unavailable?.();
}

function selectionFailure(error: unknown, url?: SelectionOptions) {
    if (!(error instanceof RefusedError)) console.error('Failed to load conversation', error);
    unavailable(error instanceof RefusedError ? error.status : undefined, url);
}

function targetAgent(ports: SelectionPorts, agentId?: string, url?: SelectionOptions) {
    return agentId ? url?.agent ?? ports.findAgent(agentId) : null;
}

/** Read the detail and workspace, then publish the whole selection together. */
export function conversationSelectors(ports: SelectionPorts) {
    const select = async (id: string, agentId?: string, options?: SelectionOptions) => {
        const path = window.location.pathname;
        const url = {
            unavailable: () => { if (window.location.pathname === path) ports.restoreAddress(); },
            ...options,
        };
        const { current, finish } = ports.beginSelection();
        try {
            const agent = targetAgent(ports, agentId, url);
            if (agentId && !agent) return unavailable(undefined, url);
            const response = agentId
                ? await fetchAgentConversation(agentId, id)
                : await apiRequest('GET /ai/direct/conversations/{id}', { params: { id } });
            if (!current()) return;
            if (!response.ok) return unavailable(response.status, url);
            const data: ConversationDetail = await response.json();
            if (!current()) return;
            const messages = conversationMessages(data.messages, agentId);
            const notebook = await readNotebook(data.id, agentId);
            if (current()) publishSelection(ports, data, { agentId, agent, url, messages, notebook });
        } catch (error) {
            if (current()) selectionFailure(error, url);
        } finally {
            finish();
        }
    };
    return {
        cancelSelection: () => ports.beginSelection().finish(),
        selectConversation: (agentId: string, id: string, url?: SelectionOptions) => select(id, agentId, url),
        selectDirectConversation: (id: string, url?: SelectionOptions) => select(id, undefined, url),
    };
}
