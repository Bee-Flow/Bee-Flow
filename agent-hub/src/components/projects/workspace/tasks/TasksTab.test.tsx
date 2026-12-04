import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { EDITOR_ID, getRouter, MEMBERS, OWNER_ID, tabProps } from '../content/contentTestKit';
import type { ProjectTask } from '@/api/queries/projectTasks';
import type { Project } from '@/api/queries/projects';

const { client } = vi.hoisted(() => ({ client: {} as Record<'get' | 'post' | 'put' | 'patch' | 'delete', ReturnType<typeof vi.fn>> }));
vi.mock('@/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/api/client')>()),
    apiClient: client,
    default: client,
}));
vi.mock('@/api/queries/modelTiers', () => ({ useModelTiersQuery: () => ({ data: {} }) }));

import { toast } from '@/components/shared/Toast';
import { clearDrafts } from '../chat/drafts';
import TasksTab from './TasksTab';
import { useUndoCapture } from '../undoTestKit';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';

const task = (id: string, extra: Partial<ProjectTask> = {}): ProjectTask => ({
    id, title: `Task ${id}`, description: '', status: 'todo', priority: 'normal', labels: [], checklist: [], sortOrder: 1000, source: null,
    assigneeIds: [], links: [], dueDate: null, createdBy: OWNER_ID, completedAt: null, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...extra,
});

/** The words only advanced planning may show. */
const PLANNING_WORDS = /\b(story|stories|epic|epics|story points|work item|parent|hierarchy|sprint|sprints|poker|backlog)\b/i;

let tasks: ProjectTask[];

function renderTab(role: 'owner' | 'editor' | 'viewer' = 'editor', project: Partial<Project> = {}, extra: Record<string, unknown> = {}) {
    const handlers = { onOpenSub: vi.fn(), onNavigate: vi.fn(), onOpenTab: vi.fn() };
    const props = tabProps(role, handlers, extra);
    // The shell keeps the address: opening a task names it there, and the tab reads it back.
    function Shell() {
        const [sub, setSub] = useState<string | null>(props.sub);
        return <TasksTab {...props} project={{ ...props.project, ...project }} sub={sub} onOpenSub={(next) => { handlers.onOpenSub(next); setSub(next); }} />;
    }
    const { unmount } = render(withQueryClient(<Shell />));
    return { ...handlers, unmount };
}

const useList = () => scopedStorage.setItem('projectTasksView', 'list');

beforeEach(() => {
    setCurrentUser(EDITOR_ID);
    clearDrafts();
    try { localStorage.clear(); } catch { /* none */ }
    tasks = [
        task('1', { assigneeIds: [EDITOR_ID], priority: 'urgent', labels: ['launch'], dueDate: '2026-12-05', checklist: [{ id: 'c1', text: 'a', done: true }, { id: 'c2', text: 'b', done: false }] }),
        task('2', { status: 'doing', sortOrder: 1000 }),
        task('3', { status: 'done', sortOrder: 1000 }),
    ];
    for (const m of ['get', 'post', 'put', 'patch', 'delete'] as const) client[m] = vi.fn();
    client.get.mockImplementation(getRouter({
        '/api/projects/p1/board': { columns: ['todo', 'doing', 'done'].map(id => ({ id, title: '', status: id, wipLimit: null })), assignments: {}, version: 0 },
        '/api/projects/p1/tasks': () => ({ tasks, role: 'editor' }),
        '/api/projects/p1/members': MEMBERS,
        '/api/projects/p1/resources': { role: 'editor', documents: [], notebooks: [], meetings: [{ id: 'mt-1', title: 'Weekly', actionItemCount: 2 }, { id: 'mt-2', title: 'Kick-off', actionItemCount: 1 }] },
        '/api/projects/p1/chats': { chats: [], role: 'editor' },
        '/api/projects/p1/comments': { threads: [], role: 'editor' },
    }));
    client.patch.mockImplementation(async (path: string, body: Partial<ProjectTask>) => {
        const id = path.split('/').pop() as string;
        tasks = tasks.map(item => (item.id === id ? { ...item, ...body } : item));
        return { task: tasks.find(item => item.id === id) };
    });
});

describe('TasksTab: board and list', () => {
    it('opens on the board, with a List / Board / Planning switch and the board columns as a button beside it', async () => {
        const user = userEvent.setup();
        renderTab();
        expect(await screen.findByTestId('board-task-1')).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getAllByRole('radio').map(option => option.textContent)).toEqual(['List', 'Board', 'Planning']);
        expect(screen.getByRole('button', { name: 'Board columns…' })).toBeInTheDocument();
        // Without advanced planning there is nothing for a View menu.
        expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('radio', { name: 'Planning' }));
        expect(await screen.findByTestId('task-planning')).toBeInTheDocument();
        // The columns are the board's: away from it, the button is gone.
        expect(screen.queryByRole('button', { name: 'Board columns…' })).not.toBeInTheDocument();
    });

    it('adds a task by typing a title under a column and pressing Enter', async () => {
        const user = userEvent.setup();
        client.post.mockImplementation(async () => ({ id: 'new' }));
        renderTab();
        const lane = within(await screen.findByTestId('board-column-todo'));
        await user.click(lane.getByRole('button', { name: 'Add task' }));
        await user.type(lane.getByLabelText('What needs to be done?'), 'Order the keys{Enter}');
        await waitFor(() => expect(client.post).toHaveBeenCalledWith('/api/projects/p1/board/tasks', { columnId: 'todo', title: 'Order the keys' }));
    });

    it('shows who has a card and when it is due, and strikes a finished one through', async () => {
        renderTab();
        const card = within(await screen.findByTestId('board-task-1'));
        expect(card.getByTestId('task-assignees')).toHaveTextContent('Eddie Editor');
        expect(card.getByTitle('Due date')).toHaveTextContent(/5/);
        expect(within(screen.getByTestId('board-task-3')).getByText('Task 3').className).toContain('line-through');
    });

    it('lists the tasks as a table that sorts by a column, and ticks one done from it', async () => {
        const user = userEvent.setup();
        useList();
        renderTab();
        const table = within(await screen.findByTestId('project-task-table'));
        expect(table.getAllByRole('columnheader').map(th => th.textContent)).toEqual(['Done', 'Title', 'Assignee', 'Due', 'Status']);
        // Due first by default: the dated task leads.
        expect(table.getAllByRole('row')[1]).toHaveAttribute('data-testid', 'project-task-1');
        await user.click(table.getByRole('button', { name: 'Title' }));
        await user.click(table.getByRole('button', { name: 'Title' }));
        expect(table.getByRole('columnheader', { name: 'Title' })).toHaveAttribute('aria-sort', 'descending');
        expect(table.getAllByRole('row')[1]).toHaveAttribute('data-testid', 'project-task-3');
        await user.click(table.getByRole('checkbox', { name: 'Mark "Task 2" as done' }));
        expect(client.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/2', { status: 'done' });
    });

    it('changes a status from the list with the same choice as the task panel', async () => {
        const user = userEvent.setup();
        useList();
        renderTab();
        const table = within(await screen.findByTestId('project-task-table'));
        await user.selectOptions(table.getByRole('combobox', { name: 'Status: Task 2' }), 'doing');
        expect(client.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/2', { status: 'doing' });
    });

    it('filters by who a task is given to, and shows the filter as a pill', async () => {
        const user = userEvent.setup();
        useList();
        renderTab();
        await screen.findByTestId('project-task-1');
        await user.click(screen.getByRole('button', { name: /Filter/ }));
        await user.click(screen.getByRole('menuitem', { name: 'Me' }));
        expect(screen.getByTestId('project-task-1')).toBeInTheDocument();
        expect(screen.queryByTestId('project-task-2')).not.toBeInTheDocument();
        expect(screen.getByTestId('task-filter-pill-who')).toHaveTextContent('Assignee: Me');
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(screen.getByTestId('project-task-2')).toBeInTheDocument();
    });

    it('gives an empty list one sentence and one button, and a viewer no way to add or move', async () => {
        tasks = [];
        useList();
        renderTab();
        expect(await screen.findByText('Write down what needs doing, who has it and when it is due.')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'New task' }).length).toBeGreaterThan(0);
    });

    it('offers a viewer nothing to add or change', async () => {
        renderTab('viewer');
        await screen.findByTestId('board-task-1');
        expect(screen.queryByTestId('new-task')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Add task' })).not.toBeInTheDocument();
    });
});

describe('TasksTab: advanced planning', () => {
    it('shows none of its words while it is off, on the board, in the menus and in an open task', async () => {
        const user = userEvent.setup();
        renderTab('owner', { advancedPlanning: false });
        await user.click(within(await screen.findByTestId('board-task-1')).getByText('Task 1'));
        await user.click(await screen.findByTestId('task-more-fields'));
        await user.click(screen.getByRole('button', { name: 'More ways to add tasks' }));
        expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['From meeting action items…']);
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
        expect(document.body.textContent || '').not.toMatch(PLANNING_WORDS);
        for (const el of Array.from(document.body.querySelectorAll('[aria-label],[title]'))) {
            expect(`${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`).not.toMatch(PLANNING_WORDS);
        }
    });

    it('is off for a project that never chose and has only plain tasks', async () => {
        const user = userEvent.setup();
        renderTab('owner', { advancedPlanning: null });
        await screen.findByTestId('board-task-1');
        expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
        expect(screen.queryByRole('radio', { name: 'Hierarchy' })).not.toBeInTheDocument();
    });

    it('is on for a project that already has an epic, so nothing disappears for it', async () => {
        const user = userEvent.setup();
        tasks = [task('e', { itemType: 'epic' }), task('s', { itemType: 'story', parentTaskId: 'e', storyPoints: 5 })];
        renderTab('owner', { advancedPlanning: null });
        const card = within(await screen.findByTestId('board-task-e'));
        expect(card.getByText('Epic')).toBeInTheDocument();
        expect(within(screen.getByTestId('board-task-s')).getByText('5 pts')).toBeInTheDocument();
        await user.click(screen.getByRole('radio', { name: 'Hierarchy' }));
        expect(screen.getByRole('radio', { name: 'Hierarchy' })).toHaveAttribute('aria-checked', 'true');
        await user.click(screen.getByRole('button', { name: 'More ways to add tasks' }));
        expect(screen.getByRole('menuitem', { name: 'New epic' })).toBeInTheDocument();
    });

    it('stays off when the owner turned it off, whatever the tasks carry', async () => {
        tasks = [task('e', { itemType: 'epic' })];
        renderTab('owner', { advancedPlanning: false });
        expect(within(await screen.findByTestId('board-task-e')).queryByText('Epic')).not.toBeInTheDocument();
    });
});

describe('TasksTab: the task drawer', () => {
    it('opens a task next to the board and saves a change of status, person and date without a Save button', async () => {
        const user = userEvent.setup();
        renderTab();
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        const drawer = within(await screen.findByTestId('task-drawer'));
        expect(screen.getByTestId('task-drawer-column')).toBeInTheDocument();
        expect(screen.getByTestId('project-task-board')).toBeInTheDocument();
        expect(drawer.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
        expect(drawer.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();

        await user.selectOptions(drawer.getByLabelText('Status'), 'done');
        expect(client.patch).toHaveBeenLastCalledWith('/api/projects/p1/tasks/2', { status: 'done' });
        expect(await drawer.findByText('Saved')).toBeInTheDocument();

        await user.click(drawer.getByRole('button', { name: /^Assigned to/ }));
        await user.click(await screen.findByRole('button', { name: /Eddie Editor/, pressed: false }));
        expect(client.patch).toHaveBeenLastCalledWith('/api/projects/p1/tasks/2', { assigneeIds: [EDITOR_ID] });
    });

    it('saves the title when the field is left and the description after a pause, each as its own change', async () => {
        const user = userEvent.setup();
        renderTab();
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        const drawer = within(await screen.findByTestId('task-drawer'));
        const title = drawer.getByTestId('task-title');
        await user.clear(title);
        await user.type(title, 'Lay the network cables{Enter}');
        await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/2', { title: 'Lay the network cables' }));
        await user.type(drawer.getByLabelText('Description'), 'Ask two installers.');
        await user.tab();
        await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/2', { description: 'Ask two installers.' }));
    });

    it('shows a due date the way the interface language writes it, not the browser\'s field format', async () => {
        const user = userEvent.setup();
        renderTab();
        await user.click(within(await screen.findByTestId('board-task-1')).getByText('Task 1'));
        const drawer = within(await screen.findByTestId('task-drawer'));
        expect(drawer.getByRole('button', { name: /^Due: .*Dec/ })).toHaveTextContent(/Due .*Dec/);
        await user.click(drawer.getByRole('button', { name: 'Clear: Due' }));
        expect(client.patch).toHaveBeenLastCalledWith('/api/projects/p1/tasks/1', { dueDate: null });
        expect(drawer.getByRole('button', { name: 'Due: No due date' })).toBeInTheDocument();
    });

    it('makes a new task from its title alone and goes on with it in the same drawer', async () => {
        const user = userEvent.setup();
        client.post.mockImplementation(async (_path: string, body: Partial<ProjectTask>) => {
            // As the server reads it: a key without a value is not sent.
            const made = task('n', JSON.parse(JSON.stringify(body)) as Partial<ProjectTask>);
            tasks = [...tasks, made];
            return { task: made };
        });
        renderTab();
        await screen.findByTestId('board-task-1');
        await user.click(screen.getByTestId('new-task-button'));
        await user.type(await screen.findByTestId('new-task-title'), 'Inform the staff{Enter}');
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/tasks', expect.objectContaining({ title: 'Inform the staff' }));
        expect(await screen.findByTestId('task-title')).toHaveValue('Inform the staff');
    });

    it('makes a new task in one step: status, who and when are there next to the title from the start', async () => {
        const user = userEvent.setup();
        client.post.mockImplementation(async (_path: string, body: Partial<ProjectTask>) => {
            const made = task('n', JSON.parse(JSON.stringify(body)) as Partial<ProjectTask>);
            tasks = [...tasks, made];
            return { task: made };
        });
        renderTab();
        await screen.findByTestId('board-task-1');
        await user.click(screen.getByTestId('new-task-button'));
        const drawer = within(await screen.findByTestId('task-drawer'));
        await user.selectOptions(drawer.getByRole('combobox', { name: 'Status' }), 'doing');
        expect(drawer.getByRole('button', { name: /Due/ })).toBeInTheDocument();
        await user.type(drawer.getByTestId('new-task-title'), 'Book the van{Enter}');
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/tasks', { title: 'Book the van', status: 'doing' });
        expect(await screen.findByTestId('task-title')).toHaveValue('Book the van');
    });

    it('closes a new task with Escape, and keeps what was typed for the next time', async () => {
        const user = userEvent.setup();
        renderTab();
        await screen.findByTestId('board-task-1');
        await user.click(screen.getByTestId('new-task-button'));
        await user.type(await screen.findByTestId('new-task-title'), 'Order chairs{Escape}');
        expect(screen.queryByTestId('task-drawer')).toBeNull();
        await user.click(screen.getByTestId('new-task-button'));
        expect(await screen.findByTestId('new-task-title')).toHaveValue('Order chairs');
        await user.clear(screen.getByTestId('new-task-title'));
    });

    it('says which meeting a task came from, as a link to that meeting', async () => {
        const user = userEvent.setup();
        tasks = [task('m', { source: { kind: 'meeting', id: 'mt-1', itemId: 'ai-1' } })];
        const handlers = renderTab();
        expect(within(await screen.findByTestId('board-task-m')).getByTestId('task-from-meeting')).toBeInTheDocument();
        await user.click(within(screen.getByTestId('board-task-m')).getByText('Task m'));
        const line = within(await screen.findByTestId('task-from-meeting-line'));
        expect(line.getByText('From meeting:')).toBeInTheDocument();
        await user.click(line.getByRole('button', { name: 'Weekly' }));
        expect(handlers.onOpenTab).toHaveBeenCalledWith('meetings', 'mt-1');
    });

    it('has one Links list and one way to add to it, and plain comments without tabs', async () => {
        const user = userEvent.setup();
        renderTab();
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        const drawer = within(await screen.findByTestId('task-drawer'));
        expect(drawer.getByRole('heading', { name: 'Links' })).toBeInTheDocument();
        expect(drawer.queryByText('Relationships')).not.toBeInTheDocument();
        expect(drawer.queryByText('Linked resources')).not.toBeInTheDocument();
        await user.click(drawer.getByTestId('task-add-link'));
        await user.click(await screen.findByRole('button', { name: 'Weekly' }));
        expect(client.patch).toHaveBeenLastCalledWith('/api/projects/p1/tasks/2', { links: [{ kind: 'meeting', id: 'mt-1' }] });
        expect(drawer.queryByRole('radio', { name: /Resolved/ })).not.toBeInTheDocument();
        expect(await drawer.findByRole('button', { name: 'Write a comment. Type @ for a colleague or Bee' })).toBeInTheDocument();
    });

    it('lets Bee fill in a task and saves what Bee changed', async () => {
        const user = userEvent.setup();
        client.post.mockImplementation(async () => ({ suggestion: { title: 'Task 2', description: 'A clearer description.', priority: 'high', labels: ['ops'], checklist: [], assigneeId: null } }));
        renderTab();
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        const drawer = within(await screen.findByTestId('task-drawer'));
        await user.click(drawer.getByRole('button', { name: 'Ask Bee to write this' }));
        expect(await drawer.findByTestId('task-ai-note')).toBeInTheDocument();
        expect(drawer.getByLabelText('Description')).toHaveValue('A clearer description.');
        expect(client.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/2', { priority: 'high' });
        expect(client.patch).toHaveBeenCalledWith('/api/projects/p1/tasks/2', { labels: ['ops'] });
    });

    it('names the open task in the address, and closing it takes it out again', async () => {
        const user = userEvent.setup();
        const handlers = renderTab();
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        expect(handlers.onOpenSub).toHaveBeenLastCalledWith('2');
        await user.click(screen.getByTestId('task-drawer-close'));
        expect(handlers.onOpenSub).toHaveBeenLastCalledWith(null);
        expect(screen.queryByTestId('task-drawer')).not.toBeInTheDocument();
    });

    it('says so when the address names a task that is gone', async () => {
        const user = userEvent.setup();
        renderTab('editor', {}, { sub: 'gone' });
        await user.click(within(await screen.findByTestId('task-gone')).getByRole('button', { name: 'Show all tasks' }));
        expect(screen.queryByTestId('task-gone')).not.toBeInTheDocument();
    });

    it('keeps the title of a new task when the drawer is closed or another task is opened, and asks before a reload', async () => {
        const user = userEvent.setup();
        const first = renderTab();
        await screen.findByTestId('board-task-1');
        await user.click(screen.getByTestId('new-task-button'));
        await user.type(await screen.findByTestId('new-task-title'), 'Order the keys');
        const reload = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(reload);
        expect(reload.defaultPrevented).toBe(true);
        await user.click(within(screen.getByTestId('board-task-2')).getByText('Task 2'));
        expect(await screen.findByTestId('task-title')).toHaveValue('Task 2');
        first.unmount();

        client.post.mockImplementation(async (_path: string, body: Partial<ProjectTask>) => {
            const made = task('n', JSON.parse(JSON.stringify(body)) as Partial<ProjectTask>);
            tasks = [...tasks, made];
            return { task: made };
        });
        renderTab();
        await screen.findByTestId('board-task-1');
        await user.click(screen.getByTestId('new-task-button'));
        expect(await screen.findByTestId('new-task-title')).toHaveValue('Order the keys');
        await user.click(screen.getByTestId('new-task-create'));
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/tasks', expect.objectContaining({ title: 'Order the keys' }));
        await user.click(await screen.findByTestId('task-drawer-close'));
        await user.click(screen.getByTestId('new-task-button'));
        expect(await screen.findByTestId('new-task-title')).toHaveValue('');
    });

    it('says out loud that a change was not saved when the drawer is shut already', async () => {
        const user = userEvent.setup();
        const said = vi.spyOn(toast, 'error');
        client.patch.mockImplementation(async () => { throw new Error('Offline'); });
        renderTab();
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        await user.type(await screen.findByTestId('task-title'), ' more');
        await user.click(screen.getByTestId('task-drawer-close'));
        await waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringMatching(/^Not saved: /)));
        said.mockRestore();
    });

    it('opens the task a route points at, and reads only for a viewer', async () => {
        renderTab('viewer', {}, { sub: '2' });
        const drawer = within(await screen.findByTestId('task-drawer'));
        expect(drawer.getByTestId('task-title')).toHaveValue('Task 2');
        expect(drawer.getByTestId('task-title')).toBeDisabled();
        expect(drawer.queryByRole('button', { name: 'Task actions' })).not.toBeInTheDocument();
    });
});

describe('TasksTab: other ways in and out', () => {
    const undo = useUndoCapture();

    it('lists the meetings behind "From meeting action items…"', async () => {
        const user = userEvent.setup();
        renderTab();
        await screen.findByTestId('board-task-1');
        await user.click(screen.getByRole('button', { name: 'More ways to add tasks' }));
        await user.click(screen.getByRole('menuitem', { name: 'From meeting action items…' }));
        expect(await screen.findByTestId('pick-meeting-mt-1')).toHaveTextContent('2 action items');
        expect(screen.getByTestId('pick-meeting-mt-2')).toBeInTheDocument();
    });

    it('a deleted task stays away while Undo is offered, also when the tab is opened again, and comes back with Undo', async () => {
        const user = userEvent.setup();
        const first = renderTab('owner');
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        await user.click(within(await screen.findByTestId('task-drawer')).getByRole('button', { name: 'Task actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
        first.unmount();
        renderTab('owner');
        await screen.findByTestId('board-task-1');
        expect(screen.queryByTestId('board-task-2')).not.toBeInTheDocument();
        act(() => undo.last().onUndo());
        expect(await screen.findByTestId('board-task-2')).toBeInTheDocument();
    });

    it('does not bring back what was typed in the search box on a later visit', async () => {
        const user = userEvent.setup();
        const first = renderTab();
        await screen.findByTestId('board-task-1');
        await user.type(screen.getByRole('searchbox'), 'Task 3');
        await waitFor(() => expect(screen.queryByTestId('board-task-1')).not.toBeInTheDocument());
        first.unmount();
        renderTab();
        expect(await screen.findByTestId('board-task-1')).toBeInTheDocument();
    });

    it('deletes from the drawer\'s menu with Undo: gone at once, removed when the toast runs out', async () => {
        const user = userEvent.setup();
        client.delete.mockImplementation(async () => ({ ok: true }));
        renderTab('owner');
        await user.click(within(await screen.findByTestId('board-task-2')).getByText('Task 2'));
        await user.click(within(await screen.findByTestId('task-drawer')).getByRole('button', { name: 'Task actions' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
        expect(screen.queryByTestId('board-task-2')).not.toBeInTheDocument();
        expect(screen.queryByTestId('task-drawer')).not.toBeInTheDocument();
        expect(undo.last().message).toContain('Task 2');
        expect(client.delete).not.toHaveBeenCalled();
        act(() => undo.last().onExpire());
        await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/api/projects/p1/tasks/2'));
    });
});

describe('TasksTab: layout', () => {
    it('keeps its toolbar and board in the page column of the other tabs, not the whole width', async () => {
        renderTab();
        expect(await screen.findByTestId('board-task-1')).toBeInTheDocument();
        expect(screen.getByTestId('tasks-toolbar-row').className).toContain('max-w-[var(--ui-page-width,none)]');
        expect(screen.getByTestId('tasks-body').className).toContain('max-w-[var(--ui-page-width,none)]');
    });
});
