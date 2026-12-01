import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { clearDrafts } from './chat/drafts';
import OverviewTab, { type OverviewTabProps } from './OverviewTab';
import { EDITOR_ID, makeFakeApi, makeMembers, makeProject, OWNER_ID, reply, VIEWER_ID } from './workspaceTestApi';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('@/utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const BASE_ROUTES: Record<string, unknown> = {
    'GET /api/projects/p1/members': makeMembers(),
    'GET /api/projects/p1/chats': { chats: [{ id: 'c1', title: 'Standup', lastMessageAt: ago(1), updatedAt: ago(1), createdAt: ago(60) }], role: 'owner' },
    'GET /api/projects/p1/threads': { threads: [{ id: 't1', type: 'agent', agentId: 'ag1', ownerId: EDITOR_ID, title: 'Pricing research', updatedAt: ago(5) }] },
    'GET /api/projects/p1/resources': {
        documents: [{ id: 'd1', name: 'Launch brief', updatedAt: ago(10) }],
        notebooks: [{ id: 'n1', name: 'Interview notes', updatedAt: ago(20) }],
        meetings: [{ id: 'm1', title: 'Kick-off', createdAt: ago(30) }],
        knowledgeBases: [{ id: 'kb1' }],
    },
    'GET /api/projects/p1/files': { files: [{ id: 'f1', name: 'a.pdf', status: 'ready' }], kbId: 'kb-files' },
    'GET /agents': [{ id: 'ag1', name: 'Research agent' }],
    'POST /api/projects/p1/chats': { chat: { id: 'c-new', title: 'Hello team' }, message: null, ai: { status: 'skipped' } },
    'POST /api/projects/p1/visit': { prevVisitAt: null, visitStartedAt: ago(0) },
    'GET /api/projects/p1/changes': { groups: [], since: 'visit', prevVisitAt: null, visitStartedAt: ago(0) },
};

function renderOverview(role: OverviewTabProps['role'], routes: Record<string, unknown> = {}, projectOverrides: Record<string, unknown> = {}, extra: Partial<OverviewTabProps> = {}) {
    const api = makeFakeApi({ ...BASE_ROUTES, ...routes });
    fetchMock.mockImplementation(api.fetchImpl);
    const project = makeProject({ role, ...projectOverrides });
    const handlers = { onOpenTab: vi.fn(), onStartChat: vi.fn(() => true), onOpenThread: vi.fn(), onNavigate: vi.fn(), onOpenSub: vi.fn() };
    const userId = role === 'owner' ? OWNER_ID : role === 'editor' ? EDITOR_ID : VIEWER_ID;
    const { unmount } = render(withQueryClient(
        <OverviewTab projectId="p1" project={project} role={role} currentUser={{ id: userId }} sub={null} {...handlers} {...extra} />,
    ));
    return { api, project, unmount, user: userEvent.setup(), ...handlers };
}

beforeEach(() => { fetchMock.mockReset(); clearDrafts(); });

describe('OverviewTab — the shared project composer', () => {
    it('starts one shared project chat with Enter, with no chat-type choices', async () => {
        const { user, api, onOpenTab, onStartChat } = renderOverview('editor');
        expect(screen.queryByRole('radiogroup', { name: 'Chat type' })).not.toBeInTheDocument();
        await user.type(screen.getByTestId('composer-input'), 'Draft the agenda{Enter}');
        await waitFor(() => expect(onOpenTab).toHaveBeenCalledWith('chats', 'c-new'));
        expect(api.callsTo('POST', '/api/projects/p1/chats')[0].body).toEqual({ message: 'Draft the agenda' });
        expect(onStartChat).not.toHaveBeenCalled();
        expect(screen.getByTestId('composer-input')).toHaveValue('');
    });
    it('alone in the project it says that Bee answers, and asks Bee without a mention', async () => {
        const { user, api } = renderOverview('owner', { 'GET /api/projects/p1/members': makeMembers({ members: [] }) });
        expect(await screen.findByText(/Only you are in this project. Bee answers/)).toBeInTheDocument();
        expect(screen.queryByText(/Everyone in this project can read along/)).toBeNull();
        await user.type(screen.getByTestId('composer-input'), 'What are the risks?{Enter}');
        await waitFor(() => expect(api.callsTo('POST', '/api/projects/p1/chats')[0]?.body).toEqual({ message: 'What are the risks?', askAi: true }));
    });

    it('keeps what was typed while another tab is open', async () => {
        const { user, unmount } = renderOverview('editor');
        await user.type(screen.getByTestId('composer-input'), 'Half an update');
        unmount();
        renderOverview('editor');
        expect(screen.getByTestId('composer-input')).toHaveValue('Half an update');
    });

    it('asks Bee privately with the same words: a private chat that uses the project, no team chat', async () => {
        const { user, api, onStartChat } = renderOverview('editor');
        await user.type(screen.getByTestId('composer-input'), 'Summarise the risks');
        await user.click(screen.getByTestId('composer-private'));
        expect(onStartChat).toHaveBeenCalledWith(expect.objectContaining({ message: 'Summarise the risks', share: false }));
        expect(api.callsTo('POST', '/api/projects/p1/chats')).toHaveLength(0);
        expect(screen.getByTestId('composer-input')).toHaveValue('');
    });

    it('tells an editor with nothing pinned where pinning lives now: the ⋯ menu of an item', async () => {
        renderOverview('editor', { 'GET /api/projects/p1/pins': { items: [] } });
        expect(await within(screen.getByTestId('overview-pins')).findByText(/from its ⋯ menu/)).toBeInTheDocument();
    });

    it('keeps the draft if creating the shared chat fails', async () => {
        const { user, onOpenTab } = renderOverview('editor', { 'POST /api/projects/p1/chats': reply(403, { error: 'You need editor access to start a chat' }) });
        await user.type(screen.getByTestId('composer-input'), 'Hello team');
        await user.click(screen.getByTestId('composer-send'));
        expect(await screen.findByTestId('composer-error')).toHaveTextContent('You need editor access to start a chat');
        expect(screen.getByTestId('composer-input')).toHaveValue('Hello team');
        expect(onOpenTab).not.toHaveBeenCalled();
    });
    it('translates a known server refusal', async () => {
        const { user } = renderOverview('editor', { 'POST /api/projects/p1/chats': reply(409, { error: 'English from server', code: 'SOLUTION_HOLDS_NO_CHATS' }) });
        await user.type(screen.getByTestId('composer-input'), 'Hello team{Enter}');
        expect(await screen.findByTestId('composer-error')).toHaveTextContent(/a Solution holds no chats/);
    });
    it('does not offer a composer to viewers', () => {
        renderOverview('viewer');
        expect(screen.getByTestId('composer-readonly')).toBeInTheDocument();
        expect(screen.queryByTestId('composer-input')).not.toBeInTheDocument();
    });
    it('does not offer a composer in a Studio Solution', () => {
        renderOverview('owner', {}, { kind: 'solution' });
        expect(screen.getByTestId('composer-solution')).toBeInTheDocument();
        expect(screen.queryByTestId('composer-input')).not.toBeInTheDocument();
    });
});

describe('OverviewTab — the Add menu and the right column', () => {
    it('adds through one menu: the five things a tab makes, and inviting people', async () => {
        const { user, onOpenTab } = renderOverview('owner');
        await user.click(screen.getByRole('button', { name: 'Add' }));
        expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['New chat', 'Private chat with Bee', 'New task', 'New meeting', 'New document', 'Add a reference file', 'Invite people']);
        await user.click(screen.getByRole('menuitem', { name: 'Private chat with Bee' }));
        expect(onOpenTab).toHaveBeenCalledWith('chats', null, 'private');
        await user.click(screen.getByRole('button', { name: 'Add' }));
        await user.click(screen.getByRole('menuitem', { name: 'Add a reference file' }));
        expect(onOpenTab).toHaveBeenCalledWith('knowledge', null, 'upload');
        await user.click(screen.getByRole('button', { name: 'Add' }));
        await user.click(screen.getByRole('menuitem', { name: 'Invite people' }));
        expect(onOpenTab).toHaveBeenCalledWith('members');
    });

    it('offers a viewer no Add menu', () => {
        renderOverview('viewer');
        expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    });

    it('says how Bee works here and what it reads, in one line each, and opens the Library', async () => {
        const { user, onOpenTab } = renderOverview('owner');
        const knows = screen.getByTestId('overview-knowledge');
        expect(within(knows).getByRole('heading', { name: 'Bee in this project' })).toBeInTheDocument();
        expect(within(knows).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
        expect(await within(knows).findByText('Bee can read 1 document and 1 meeting')).toBeInTheDocument();
        expect(await within(knows).findByText('1 reference file')).toBeInTheDocument();
        expect(within(knows).getByRole('switch', { name: 'Remember facts' })).toBeInTheDocument();
        await user.click(within(knows).getByRole('button', { name: 'Open Library' }));
        expect(onOpenTab).toHaveBeenCalledWith('library');
    });

    it('switches the memory here, and opens the facts Bee keeps beside the page', async () => {
        const { user, api } = renderOverview('owner', { 'PUT /api/projects/p1': (call: { body: unknown }) => ({ id: 'p1', ...(call.body as object) }) });
        const memory = within(screen.getByTestId('knows-memory'));
        await user.click(memory.getByRole('switch', { name: 'Remember facts' }));
        await waitFor(() => expect(api.callsTo('PUT', '/api/projects/p1').at(-1)?.body).toEqual(expect.objectContaining({ extractMemories: true })));
        await user.click(memory.getByTestId('project-memory-manage'));
        expect(await screen.findByRole('dialog', { name: 'Manage memories' })).toBeInTheDocument();
    });

    it('changes the instructions and adds files from the overview card', async () => {
        const { user, onOpenTab } = renderOverview('owner');
        const knows = screen.getByTestId('overview-knowledge');
        await user.click(await within(knows).findByTestId('knows-files-add'));
        expect(onOpenTab).toHaveBeenCalledWith('knowledge', null, 'upload');
        await user.click(within(knows).getByTestId('knows-instructions-edit'));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });

    it('gives a viewer the status lines without the change buttons', () => {
        renderOverview('viewer');
        const knows = screen.getByTestId('overview-knowledge');
        expect(within(knows).queryByTestId('knows-instructions-edit')).toBeNull();
        expect(within(knows).queryByTestId('knows-files-add')).toBeNull();
    });

    it('lists my open tasks with a readable due date, overdue ones marked, and ticks one off', async () => {
        const task = (id: string, title: string, dueDate: string | null, status = 'todo') => ({ id, title, dueDate, status, assigneeIds: [EDITOR_ID] });
        const { user, onOpenTab, api } = renderOverview('editor', {
            'GET /api/projects/p1/tasks': { tasks: [task('t1', 'Later', '2999-10-30'), task('t2', 'Late', '2000-01-02'), task('t3', 'Finished', '2000-01-01', 'done')] },
            'PATCH /api/projects/p1/tasks/t2': { task: task('t2', 'Late', '2000-01-02', 'done') },
        });
        const card = screen.getByTestId('overview-my-tasks');
        await within(card).findByText('Late');
        expect(within(card).getByText('My open tasks (2)')).toBeInTheDocument();
        expect(within(card).queryByText('Finished')).toBeNull();
        expect(within(card).queryByText(/2999-10-30/)).toBeNull();
        expect(screen.getByTestId('my-task-t2')).toHaveTextContent(/Overdue/);
        expect(screen.getByTestId('my-task-t1')).toHaveTextContent(/Due /);
        await user.click(within(screen.getByTestId('my-task-t1')).getByText('Later'));
        expect(onOpenTab).toHaveBeenCalledWith('tasks', 't1');
        await user.click(screen.getByRole('checkbox', { name: 'Mark "Late" as done' }));
        await waitFor(() => expect(api.callsTo('PATCH', '/api/projects/p1/tasks/t2')[0]?.body).toEqual({ status: 'done' }));
    });

    it('does not tell a viewer to pin, which only editors can', async () => {
        renderOverview('viewer', { 'GET /api/projects/p1/pins': { items: [] } });
        expect(await within(screen.getByTestId('overview-pins')).findByText('Nothing is pinned yet.')).toBeInTheDocument();
    });

    it('opens the Activity drawer from "See all activity"', async () => {
        const { user, onOpenTab } = renderOverview('viewer');
        await user.click(screen.getByTestId('overview-all-activity'));
        expect(onOpenTab).toHaveBeenCalledWith('activity');
    });
});

describe('OverviewTab — starting a new project', () => {
    const noChats = {
        'GET /api/projects/p1/chats': { chats: [] },
        'GET /api/projects/p1/threads': { threads: [] },
        'GET /api/projects/p1/my-chats': { chats: [] },
    };

    it('offers one starting action that puts a planning question in the message box, ready to send', async () => {
        const { user, onOpenTab } = renderOverview('owner', noChats, { createdAt: ago(5) });
        await user.click(await screen.findByRole('button', { name: 'Discuss your approach with Bee' }));
        const box = screen.getByTestId('composer-input');
        expect(box).toHaveFocus();
        expect((box as HTMLTextAreaElement).value).toMatch(/^@Bee Help us plan this project/);
        expect(onOpenTab).not.toHaveBeenCalled();
    });

    it('hides the action once the project has a private chat', async () => {
        const { api } = renderOverview('owner', { ...noChats, 'GET /api/projects/p1/my-chats': { chats: [{ id: 'my-chat', type: 'direct' }] } }, { createdAt: ago(5) });
        await waitFor(() => expect(api.callsTo('GET', '/api/projects/p1/my-chats')).toHaveLength(1));
        expect(screen.queryByRole('button', { name: 'Discuss your approach with Bee' })).toBeNull();
    });
});

describe('OverviewTab — recent in this project', () => {
    it('merges chats and content newest first, and opens each where it lives', async () => {
        const { user, onOpenTab, onOpenThread } = renderOverview('editor');
        const recent = screen.getByTestId('overview-recent');
        await waitFor(() => expect(within(recent).getAllByTestId(/^recent-[a-z_]+-/)).toHaveLength(5));
        expect(within(recent).getAllByTestId(/^recent-[a-z_]+-/).map((b) => b.dataset.testid)).toEqual([
            'recent-team_chat-c1', 'recent-ai_chat-t1', 'recent-document-d1', 'recent-notebook-n1', 'recent-meeting-m1',
        ]);
        const open = (id: string) => user.click(within(screen.getByTestId(id)).getByRole('button'));
        await open('recent-team_chat-c1');
        expect(onOpenTab).toHaveBeenCalledWith('chats', 'c1');
        await open('recent-ai_chat-t1');
        expect(onOpenThread).toHaveBeenCalledWith({ id: 't1', type: 'agent', agentId: 'ag1' });
        await open('recent-notebook-n1');
        expect(onOpenTab).toHaveBeenCalledWith('notebooks', 'n1');
        await open('recent-meeting-m1');
        expect(onOpenTab).toHaveBeenCalledWith('meetings', 'm1');
    });

    it('without notebooks: a notebook is listed but not a way in', async () => {
        // Plan, role or operator switch: the notebook editor would refuse it,
        // so the overview never sends the reader there.
        const { user, onOpenTab } = renderOverview('editor', {}, {}, { notebooksEnabled: false });
        const recent = screen.getByTestId('overview-recent');
        const notebook = await within(recent).findByTestId('recent-notebook-n1');
        expect(notebook).toHaveTextContent('Interview notes');
        await user.click(within(notebook).getByRole('button'));
        expect(onOpenTab).not.toHaveBeenCalled();
    });

    it('says the list may be incomplete when a source failed', async () => {
        renderOverview('editor', { 'GET /api/projects/p1/threads': reply(403, { error: 'Forbidden' }) });
        expect(await screen.findByTestId('recent-partial')).toBeInTheDocument();
        expect(await screen.findByTestId('recent-document-d1')).toBeInTheDocument();
    });
});

describe('OverviewTab — since your last visit', () => {
    it('shows what others changed since the last visit, and opens the item where it lives', async () => {
        const { user, onOpenTab } = renderOverview('editor', {
            'POST /api/projects/p1/visit': { prevVisitAt: ago(600), visitStartedAt: ago(1) },
            'GET /api/projects/p1/changes': {
                groups: [{
                    item: { type: 'document', id: 'd1', title: 'Launch brief', available: true },
                    lastChangedAt: ago(30), changeCount: 3, contributors: [{ userId: OWNER_ID, kind: 'user' }],
                    stats: { wordsAdded: 20, wordsRemoved: 0, blocksChanged: 2 }, latestVersionId: 'v9', seenVersionId: 'v7',
                    kinds: ['edited'], aiAssisted: false, minor: false, unread: true,
                }],
                since: 'visit', prevVisitAt: ago(600), visitStartedAt: ago(1),
            },
        });
        const row = await screen.findByTestId('since-document-d1');
        expect(row).toHaveTextContent('Olivia Owner');
        expect(within(row).getByTestId('since-show-changes')).toBeInTheDocument();
        await user.click(within(row).getByTestId('since-open'));
        expect(onOpenTab).toHaveBeenCalledWith('documents', 'd1');
    });

    it('without notebooks: a changed notebook has no Open and no Show changes', async () => {
        renderOverview('editor', {
            'POST /api/projects/p1/visit': { prevVisitAt: ago(600), visitStartedAt: ago(1) },
            'GET /api/projects/p1/changes': {
                groups: [{
                    item: { type: 'notebook', id: 'n1', title: 'Interview notes', available: true },
                    lastChangedAt: ago(30), changeCount: 2, contributors: [{ userId: OWNER_ID, kind: 'user' }],
                    stats: { wordsAdded: 5, wordsRemoved: 0, blocksChanged: 1 }, latestVersionId: 'v2', seenVersionId: 'v1',
                    kinds: ['edited'], aiAssisted: false, minor: false, unread: true,
                }],
                since: 'visit', prevVisitAt: ago(600), visitStartedAt: ago(1),
            },
        }, {}, { notebooksEnabled: false });
        const row = await screen.findByTestId('since-notebook-n1');
        expect(row).toHaveTextContent('Interview notes');
        expect(within(row).queryByTestId('since-open')).toBeNull();
        expect(within(row).queryByTestId('since-show-changes')).toBeNull();
    });

    it('stays out of the way on a first visit', async () => {
        renderOverview('viewer');
        await screen.findByTestId('overview-recent');
        await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
        expect(screen.queryByTestId('overview-since')).toBeNull();
    });
});
