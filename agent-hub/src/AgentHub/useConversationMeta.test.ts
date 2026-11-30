import { beforeEach, describe, expect, it, vi } from 'vitest';
import useConversationMeta from './useConversationMeta';
import { toast } from '../components/shared/Toast';
import { authFetch } from '../utils/helpers';

vi.mock('../utils/helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../utils/helpers')>();
    return { ...actual, API_BASE: '', authFetch: vi.fn() };
});
vi.mock('../components/shared/Toast', () => ({
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));

/**
 * Filing a chat under a project from its sidebar menu.
 *
 * The conversation's own shape decides whether it is a direct or an agent
 * chat: in the all-chats view an agent conversation is listed while the hub
 * is in direct mode, and the mode used to decide — filing the wrong table's
 * row, which the server then could not find.
 */

const t = (key: string, fallback?: string) => fallback ?? key;

function meta(directChatMode: boolean) {
    const deps = {
        t,
        directChatMode,
        selectedAgent: directChatMode ? null : { id: 'agent-1' },
        loadDirectConversations: vi.fn(),
        loadConversations: vi.fn(),
        setDirectConversations: vi.fn(),
        setConversations: vi.fn(),
        setConversationLabels: vi.fn(),
        setAllAgentConversations: vi.fn(),
        confirm: vi.fn(),
    };
    return { deps, ...useConversationMeta(deps) };
}

const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

beforeEach(() => {
    vi.mocked(authFetch).mockReset();
    vi.mocked(toast.error).mockClear();
});

describe('handleMoveToProject', () => {
    it('files an agent conversation as an agent chat, even while the hub is in direct mode', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handleMoveToProject, deps } = meta(true);
        await handleMoveToProject({ id: 'c1', agent_id: 'agent-1' }, { id: 'p1' });
        const [url, init] = vi.mocked(authFetch).mock.calls[0] as [string, RequestInit];
        expect(url).toBe('/api/projects/p1/conversations');
        expect(JSON.parse(String(init.body))).toEqual({ assign: [{ id: 'c1', type: 'agent' }] });
        expect(deps.loadDirectConversations).toHaveBeenCalled();
    });

    it('files a direct conversation as a direct chat, even while an agent is open', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handleMoveToProject, deps } = meta(false);
        await handleMoveToProject({ id: 'c2' }, { id: 'p1' });
        const [, init] = vi.mocked(authFetch).mock.calls[0] as [string, RequestInit];
        expect(JSON.parse(String(init.body))).toEqual({ assign: [{ id: 'c2', type: 'direct' }] });
        expect(deps.loadConversations).toHaveBeenCalledWith('agent-1');
    });

    it('takes a conversation out of the project it is filed under', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handleMoveToProject } = meta(true);
        await handleMoveToProject({ id: 'c3', project_id: 'p9' }, null);
        const [url, init] = vi.mocked(authFetch).mock.calls[0] as [string, RequestInit];
        expect(url).toBe('/api/projects/p9/conversations');
        expect(JSON.parse(String(init.body))).toEqual({ unassign: [{ id: 'c3', type: 'direct' }] });
    });

    it('does nothing for a conversation that is in no project and is not being moved into one', async () => {
        const { handleMoveToProject } = meta(true);
        await handleMoveToProject({ id: 'c4' }, null);
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('says so when the server refuses, and does not refresh as if it worked', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(409, { error: 'A Solution holds no chats.' }) as never);
        const { handleMoveToProject, deps } = meta(true);
        await handleMoveToProject({ id: 'c5' }, { id: 'sol-1' });
        expect(toast.error).toHaveBeenCalledWith('A Solution holds no chats.');
        expect(deps.loadDirectConversations).not.toHaveBeenCalled();
    });

    it('says so when the request fails outright', async () => {
        vi.mocked(authFetch).mockRejectedValue(new Error('offline') as never);
        const { handleMoveToProject } = meta(true);
        await handleMoveToProject({ id: 'c6' }, { id: 'p1' });
        expect(toast.error).toHaveBeenCalledWith('Could not move this chat. It is still where it was.');
    });
});

/** What a cache writer was handed, applied to `rows`. */
function applied(setter: ReturnType<typeof vi.fn>, rows: Array<Record<string, unknown>>) {
    const update = setter.mock.calls.at(-1)?.[0] as (prev: typeof rows) => typeof rows;
    return update(rows);
}

describe('rename, pin and label from the all-chats timeline (the Chats place, LOSS-AUDIT 2.2)', () => {
    it('renames a chat with Bee on the direct route while an agent is open, and the timeline shows it', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handleRenameConversation, deps } = meta(false);
        await handleRenameConversation({ id: 'd1', _source: 'direct', title: 'Old' }, 'New');
        const [url, init] = vi.mocked(authFetch).mock.calls[0] as [string, RequestInit];
        expect(url).toBe('/ai/direct/conversations/d1');
        expect(JSON.parse(String(init.body))).toEqual({ title: 'New' });
        expect(applied(deps.setAllAgentConversations, [{ id: 'd1', title: 'Old' }])).toEqual([{ id: 'd1', title: 'New' }]);
        expect(deps.setDirectConversations).toHaveBeenCalled();
    });

    it('labels an agent chat on that agent\'s route while the hub is in direct mode', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handleLabelConversation, deps } = meta(true);
        await handleLabelConversation({ id: 'a1', _source: 'agent', agent_id: 'agent-7', labels_json: '["l1"]' }, 'l2');
        const [url, init] = vi.mocked(authFetch).mock.calls[0] as [string, RequestInit];
        expect(url).toBe('/agents/agent-7/conversations/a1');
        expect(JSON.parse(String(init.body))).toEqual({ labels: ['l1', 'l2'] });
        expect(applied(deps.setAllAgentConversations, [{ id: 'a1' }])).toEqual([{ id: 'a1', labels_json: '["l1","l2"]' }]);
    });

    it('pins a chat and the timeline shows it pinned', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handlePinConversation, deps } = meta(true);
        await handlePinConversation({ id: 'd2', _source: 'direct' });
        expect(applied(deps.setAllAgentConversations, [{ id: 'd2' }])).toEqual([{ id: 'd2', pinned: true }]);
    });

    it('moving into a project shows the new home in the timeline', async () => {
        vi.mocked(authFetch).mockResolvedValue(res(200) as never);
        const { handleMoveToProject, deps } = meta(true);
        await handleMoveToProject({ id: 'd3', _source: 'direct' }, { id: 'p1' });
        expect(applied(deps.setAllAgentConversations, [{ id: 'd3' }])).toEqual([{ id: 'd3', project_id: 'p1' }]);
    });
});
