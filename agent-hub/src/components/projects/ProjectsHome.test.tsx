import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../../api/queries/projects';
import { toast } from '@/components/shared/Toast';
import { withQueryClient } from '@/test/queryWrapper';
import ProjectsHome, { listRole, type ProjectsHomeProps } from './ProjectsHome';
import TasksHome, { type TasksHomeProps } from './TasksHome';
import { makeFakeApi, reply } from './workspace/workspaceTestApi';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('@/utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));

const { gate } = vi.hoisted(() => ({ gate: { feature: '' as string | undefined, allowed: true } }));
// Behaves like RequireTier's feature branch: the page, or the upgrade panel.
vi.mock('../licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: () => false }),
    RequireTier: ({ feature, children }: { feature?: string; children: React.ReactNode }) => {
        gate.feature = feature;
        return gate.allowed ? <>{children}</> : <div data-testid="upgrade-panel" />;
    },
}));

const ME = 'me';
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const PROJECTS: Project[] = [
    { id: 'a', name: 'Budget 2027', description: 'Numbers', permission: 'owner', updatedAt: ago(3), icon: '📊', color: '#22c55e' },
    { id: 'b', name: 'Acme onboarding', permission: 'editor', updatedAt: ago(1) },
    { id: 'c', name: 'Handbook', permission: 'viewer', updatedAt: ago(10) },
    // A row from a server that did not say the role: owned by me per ownerId.
    { id: 'd', name: 'Zeta', ownerId: ME, updatedAt: ago(0.5) },
];

function renderHome(over: Partial<ProjectsHomeProps> = {}) {
    const props: ProjectsHomeProps = {
        projects: PROJECTS, user: { id: ME }, onSelectProject: vi.fn(), onCreateProject: vi.fn(), onClose: vi.fn(), ...over,
    };
    render(withQueryClient(<ProjectsHome {...props} />));
    return { props, user: userEvent.setup() };
}

function renderTasks(over: Partial<TasksHomeProps> = {}) {
    const props: TasksHomeProps = { projects: PROJECTS, user: { id: ME }, onSelectProject: vi.fn(), ...over };
    render(withQueryClient(<TasksHome {...props} />));
    return { props, user: userEvent.setup() };
}

const cardOrder = () => screen.getAllByTestId(/^project-card-/).map((el) => el.dataset.testid?.replace('project-card-', ''));

const task = (id: string, assignee: string, status: 'todo' | 'done' = 'todo', dueDate: string | null = null) => ({
    id, title: `Task ${id}`, description: '', status, priority: 'normal', labels: [], checklist: [], sortOrder: 0, source: null,
    assigneeIds: [assignee], links: [], dueDate, createdBy: ME, completedAt: null, createdAt: ago(1), updatedAt: ago(1),
});

let api: ReturnType<typeof makeFakeApi>;
beforeEach(() => {
    api = makeFakeApi({
        'GET /api/projects/a/tasks': { tasks: [task('t1', ME, 'todo', '2026-12-05'), task('t2', 'other')] },
        'GET /api/projects/b/tasks': { tasks: [task('t3', ME), task('t4', ME, 'done')] },
        'GET /api/projects/c/tasks': { tasks: [] },
        'GET /api/projects/d/tasks': { tasks: [] },
        'GET /api/projects/a/members': { ownerId: ME, members: [{ id: 's1', sharedWithType: 'user', sharedWithId: 'ilse', permission: 'editor' }], people: { [ME]: { name: 'Lid Testkantoor' }, ilse: { name: 'Ilse Verbeek' } }, groups: {} },
        'PATCH /api/projects/a/tasks/t1': (call: { body: unknown }) => ({ task: { ...task('t1', ME), ...(call.body as object) } }),
        'PATCH /api/projects/b/tasks/t3': (call: { body: unknown }) => ({ task: { ...task('t3', ME), ...(call.body as object) } }),
    });
    fetchMock.mockReset();
    fetchMock.mockImplementation(api.fetchImpl);
});

describe('ProjectsHome — list', () => {
    it('is gated on the projects licence feature', () => {
        gate.allowed = false;
        renderHome();
        expect(screen.getByTestId('upgrade-panel')).toBeInTheDocument();
        expect(gate.feature).toBe('projects');
        gate.allowed = true;
    });

    it('shows every project newest first as a card, with my role by name in its footer', async () => {
        renderHome();
        expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument();
        expect(cardOrder()).toEqual(['d', 'b', 'a', 'c']);
        expect(screen.getByTestId('project-meta-a')).toHaveTextContent(/^Owner/);
        expect(screen.getByTestId('project-meta-b')).toHaveTextContent(/^Editor/);
        expect(screen.getByTestId('project-meta-c')).toHaveTextContent(/^Viewer/);
        expect(screen.getByTestId('project-meta-d')).toHaveTextContent(/^Owner/);
        expect(within(screen.getByTestId('project-card-a')).getByText('Numbers')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByTestId('project-card-a')).toHaveTextContent('1 open task for you'));
        // Each part of the line stays whole ("2 d ago" never breaks after the 2); the line breaks between the parts.
        const parts = Array.from(screen.getByTestId('project-meta-a').children);
        expect(parts.length).toBeGreaterThan(1);
        for (const part of parts) expect(part.className).toContain('whitespace-nowrap');
    });

    it('filters Owned by me and Shared with me, searches, and sorts A–Z', async () => {
        const { user } = renderHome();
        // Each chip says how many projects it holds.
        await user.click(screen.getByRole('button', { name: 'Owned by me 2' }));
        expect(cardOrder()).toEqual(['d', 'a']);
        await user.click(screen.getByRole('button', { name: 'Shared with me 2' }));
        expect(cardOrder()).toEqual(['b', 'c']);
        await user.click(screen.getByRole('button', { name: 'Shared with me 2' }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'az');
        expect(cardOrder()).toEqual(['b', 'a', 'c', 'd']);
        await user.type(screen.getByTestId('projects-search'), 'hand');
        expect(cardOrder()).toEqual(['c']);
    });

    it('explains an empty search and clears it', async () => {
        const { user } = renderHome();
        await user.type(screen.getByTestId('projects-search'), 'nothing like this');
        expect(screen.getByTestId('projects-no-match')).toHaveTextContent('No projects match “nothing like this”.');
        await user.click(screen.getByRole('button', { name: 'Show all projects' }));
        expect(cardOrder()).toHaveLength(4);
    });

    it('opens a project and creates one', async () => {
        const { props, user } = renderHome();
        await user.click(within(screen.getByTestId('project-card-a')).getByRole('button', { name: /^(?!Pin|Unpin)/ }));
        expect(props.onSelectProject).toHaveBeenCalledWith(PROJECTS[0]);
        await user.click(screen.getByTestId('projects-create'));
        expect(props.onCreateProject).toHaveBeenCalled();
    });
});

describe('TasksHome', () => {
    it('lists my open tasks from every project, grouped by project with a way into it, and opens a task beside the list', async () => {
        const onSelectProject = vi.fn();
        const { user } = renderTasks({ onSelectProject });
        const a = await screen.findByTestId('my-tasks-a');
        const b = screen.getByTestId('my-tasks-b');
        expect(within(a).getByRole('heading', { name: /Budget 2027/ })).toBeInTheDocument();
        expect(within(a).getByText('Task t1')).toBeInTheDocument();
        expect(within(a).queryByText('Task t2')).toBeNull();
        expect(within(b).getByText('Task t3')).toBeInTheDocument();
        expect(within(b).queryByText('Task t4')).toBeNull();
        // The task with a due date comes first, and its project with it.
        expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await user.click(within(b).getByRole('button', { name: 'Open project Acme onboarding' }));
        expect(onSelectProject).toHaveBeenCalledWith(PROJECTS[1]);
        await user.click(within(b).getByText('Task t3'));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        expect(screen.getByTestId('tasks-home')).toBeInTheDocument();
    });

    it('by due date, every row names its project; the filters narrow the list and say when nothing matches', async () => {
        // Far off, so My work does not list it a second time.
        api.routes['GET /api/projects/a/tasks'] = { tasks: [task('t1', ME, 'todo', '2099-01-05')] };
        const { user } = renderTasks();
        await screen.findByTestId('my-tasks-a');
        await user.click(screen.getByRole('radio', { name: 'Due date' }));
        const later = await screen.findByTestId('my-tasks-due-none');
        expect(within(later).getByTestId('my-task-project')).toHaveTextContent('Acme onboarding');
        await user.type(screen.getByRole('searchbox'), 'zzz');
        expect(await screen.findByTestId('my-tasks-no-match')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Show all my tasks' }));
        expect(await screen.findByText('Task t1')).toBeInTheDocument();
        await user.selectOptions(screen.getByRole('combobox', { name: 'Project' }), 'b');
        expect(screen.queryByText('Task t1')).toBeNull();
        expect(screen.getByText('Task t3')).toBeInTheDocument();
    });

    it('shows my tasks as a board too: each card names its project, my finished ones are under Done, and a card moves in its own project', async () => {
        const { user } = renderTasks();
        await user.click(await screen.findByRole('radio', { name: 'Board' }));
        const board = await screen.findByTestId('my-tasks-board');
        expect(within(within(board).getByTestId('board-column-done')).getByText('Task t4')).toBeInTheDocument();
        const card = within(board).getByTestId('board-task-t3');
        expect(within(card).getByTestId('my-task-project')).toHaveTextContent('Acme onboarding');
        await user.click(within(card).getByRole('button', { name: 'Task actions' }));
        await user.click(within(screen.getByRole('menu', { name: 'Task actions' })).getByRole('menuitem', { name: 'In progress' }));
        await waitFor(() => expect(api.callsTo('PATCH', '/api/projects/b/tasks/t3')).toHaveLength(1));
        expect(api.callsTo('PATCH', '/api/projects/b/tasks/t3')[0].body).toEqual({ status: 'doing' });
    });

    it('shows my tasks as Planning too: a dated task is a row on the timeline that names its project', async () => {
        const { user } = renderTasks();
        await user.click(await screen.findByRole('radio', { name: 'Planning' }));
        const planning = await screen.findByTestId('my-tasks-planning');
        const row = within(within(planning).getByTestId('planning-row-t1'));
        expect(row.getAllByText('Task t1').length).toBeGreaterThan(0);
        expect(row.getByTestId('my-task-project')).toHaveTextContent('Budget 2027');
        // An undated task waits underneath the timeline.
        const unscheduled = within(planning).getByRole('button', { name: /Task t3/ });
        expect(within(unscheduled).getByTestId('my-task-project')).toHaveTextContent('Acme onboarding');
    });

    it('has an address: the view and the open task go through the host, which brings them back', async () => {
        const onPlace = vi.fn();
        const { user } = renderTasks({ place: 'board', onPlace });
        expect(await screen.findByTestId('my-tasks-board')).toBeInTheDocument();
        await user.click(within(await screen.findByTestId('board-task-t1')).getByText('Task t1'));
        expect(onPlace).toHaveBeenLastCalledWith('board/t1');
        cleanup();

        renderTasks({ place: 'list/t1', onPlace });
        expect(await screen.findByTestId('task-title')).toHaveValue('Task t1');
        await user.click(screen.getByTestId('task-drawer-close'));
        expect(onPlace).toHaveBeenLastCalledWith('list');
    });

    it('is titled Tasks and has no tab back to the projects', async () => {
        renderTasks();
        expect(screen.getByRole('heading', { level: 1, name: 'Tasks' })).toBeInTheDocument();
        expect(screen.queryByRole('tab')).toBeNull();
    });

    it('opens with My work on top: what is due soon, and a click opens that task', async () => {
        const onPlace = vi.fn();
        const soon = new Date(Date.now() + 2 * 86_400_000);
        const due = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
        api.routes['GET /api/projects/b/tasks'] = { tasks: [task('t3', ME, 'todo', due), task('t4', ME, 'done')] };
        const { user } = renderTasks({ place: 'board', onPlace });
        const strip = await screen.findByTestId('my-work-strip');
        expect(await within(strip).findByTestId('my-work-task-t3')).toHaveTextContent('Task t3');
        expect(within(strip).queryByTestId('my-work-task-t4')).toBeNull();
        await user.click(within(strip).getByTestId('my-work-task-t3'));
        expect(onPlace).toHaveBeenLastCalledWith('board/t3');
    });

    it('says what will appear in My work when nothing is due, nothing is planned and nothing waits', async () => {
        api.routes['GET /api/projects/a/tasks'] = { tasks: [task('t1', ME, 'todo', null)] };
        api.routes['GET /api/projects/b/tasks'] = { tasks: [] };
        renderTasks();
        expect(await screen.findByTestId('my-work-empty')).toHaveTextContent('appear here');
    });

    it('makes a new task, mine, in the project I choose', async () => {
        api.routes['POST /api/projects/a/tasks'] = (call: { body: unknown }) => {
            const made = { ...task('new', ME), ...(call.body as object) };
            api.routes['GET /api/projects/a/tasks'] = { tasks: [made] };
            return { task: made };
        };
        const { user } = renderTasks();
        await user.click(await screen.findByRole('button', { name: 'New task' }));
        // A project I may only read is not offered.
        expect(screen.queryByRole('menuitem', { name: 'Handbook' })).toBeNull();
        await user.click(screen.getByRole('menuitem', { name: 'Budget 2027' }));
        await user.type(await screen.findByTestId('new-task-title'), 'Call the bank{Enter}');
        await waitFor(() => expect(api.callsTo('POST', '/api/projects/a/tasks')[0]?.body).toEqual({ title: 'Call the bank', assigneeIds: [ME] }));
        expect(await screen.findByTestId('task-title')).toHaveValue('Call the bank');
    });

    it('says which projects could not be read instead of passing a short list off as all of it', async () => {
        api.routes['GET /api/projects/b/tasks'] = reply(500, { error: 'boom' });
        const { user } = renderTasks();
        expect(await screen.findByTestId('my-tasks-failed')).toHaveTextContent('The tasks of Acme onboarding could not be loaded.');
        api.routes['GET /api/projects/b/tasks'] = { tasks: [task('t3', ME)] };
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByTestId('my-task-t3')).toBeInTheDocument();
        expect(screen.queryByTestId('my-tasks-failed')).toBeNull();
    });

    it('says why a tick was refused, and offers a way back from one that was not meant', async () => {
        const said = vi.spyOn(toast, 'error');
        const undoable = vi.spyOn(toast, 'undoable');
        api.routes['PATCH /api/projects/a/tasks/t1'] = reply(409, { error: 'The project is archived', code: 'x' });
        const { user } = renderTasks();
        await user.click(await screen.findByRole('checkbox', { name: 'Mark "Task t1" as done' }));
        await waitFor(() => expect(said).toHaveBeenCalledWith('The project is archived'));
        await user.click(screen.getByRole('checkbox', { name: 'Mark "Task t3" as done' }));
        await waitFor(() => expect(undoable).toHaveBeenCalledWith(expect.objectContaining({ message: '"Task t3" is done' })));
        act(() => undoable.mock.calls[0][0].onUndo());
        await waitFor(() => expect(api.callsTo('PATCH', '/api/projects/b/tasks/t3').map((c) => c.body)).toEqual([{ status: 'done' }, { status: 'todo' }]));
        said.mockRestore();
        undoable.mockRestore();
    });

    it('also lists a task I made and gave to nobody, but not one a colleague made for nobody', async () => {
        api.routes['GET /api/projects/c/tasks'] = { tasks: [{ ...task('t5', ME), assigneeIds: [] }, { ...task('t6', ME), assigneeIds: [], createdBy: 'other' }] };
        const { user } = renderHome();
        await user.click(await screen.findByRole('tab', { name: 'My tasks 3' }));
        expect(await screen.findByTestId('my-task-t5')).toBeInTheDocument();
        expect(screen.queryByTestId('my-task-t6')).toBeNull();
    });

    it('changes a status from the row, with the same choice as the task panel', async () => {
        const { user } = renderHome();
        await user.click(await screen.findByRole('tab', { name: 'My tasks 2' }));
        await user.selectOptions(await screen.findByRole('combobox', { name: 'Status: Task t1' }), 'doing');
        await waitFor(() => expect(api.callsTo('PATCH', '/api/projects/a/tasks/t1')[0]?.body).toEqual({ status: 'doing' }));
    });

    it('saves a deadline picked in the task beside the list', async () => {
        const { user } = renderHome({ myTasks: 'list/t1', onMyTasks: vi.fn() });
        expect(await screen.findByTestId('task-title')).toHaveValue('Task t1');
        await user.click(screen.getByRole('button', { name: /^Due:/ }));
        await user.click(within(screen.getByTestId('task-date-calendar')).getByRole('button', { name: /^\D*\b19 December 2026/ }));
        await waitFor(() => expect(api.callsTo('PATCH', '/api/projects/a/tasks/t1').map((c) => c.body)).toContainEqual({ dueDate: '2026-12-19' }));
        expect(screen.getByTestId('task-drawer')).toBeInTheDocument();
    });

    it('completes a task when it is ticked', async () => {
        const { user } = renderTasks();
        await user.click(await screen.findByRole('checkbox', { name: 'Mark "Task t1" as done' }));
        await waitFor(() => expect(api.callsTo('PATCH', '/api/projects/a/tasks/t1')).toHaveLength(1));
        expect(api.callsTo('PATCH', '/api/projects/a/tasks/t1')[0].body).toEqual({ status: 'done' });
    });
});

describe('ProjectsHome — empty, loading and failure', () => {
    it('explains what a project is for when there is none', async () => {
        const { props, user } = renderHome({ projects: [] });
        expect(screen.getByTestId('projects-empty')).toHaveTextContent('A project keeps the chats, tasks, meetings and documents of one piece of work together');
        await user.click(screen.getByTestId('projects-empty-create'));
        expect(props.onCreateProject).toHaveBeenCalled();
    });

    it('does not show "no projects" while loading or after a failure', () => {
        renderHome({ projects: [], loading: true });
        expect(screen.queryByTestId('projects-empty')).toBeNull();
    });

    it('says the list could not load', () => {
        renderHome({ projects: [], error: 'Network down' });
        expect(screen.getByTestId('projects-error')).toHaveTextContent('Could not load your projects: Network down');
        expect(screen.queryByTestId('projects-empty')).toBeNull();
    });
});

describe('listRole', () => {
    it('reads the role the server sent, else ownership, else nothing', () => {
        expect(listRole({ id: 'x', name: 'x', permission: 'editor' }, ME)).toBe('editor');
        expect(listRole({ id: 'x', name: 'x', ownerId: ME }, ME)).toBe('owner');
        expect(listRole({ id: 'x', name: 'x', ownerId: 'someone' }, ME)).toBeNull();
    });
});

describe('ProjectsHome — archived', () => {
    const ARCHIVED: Project[] = [{ id: 'z', name: 'Old campaign', permission: 'owner', archivedAt: ago(5) }];

    it('has no Archived filter while nothing is archived', () => {
        renderHome();
        expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
    });

    it('says that all of them are archived, with the way to see them, instead of that there are none', async () => {
        const { user } = renderHome({ projects: [], archivedProjects: ARCHIVED });
        expect(screen.getByTestId('projects-no-match')).toHaveTextContent('All your projects are archived.');
        expect(screen.queryByRole('button', { name: 'Show all projects' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show archived projects' }));
        expect(cardOrder()).toEqual(['z']);
    });

    it('a search that only an archived project matches says so', async () => {
        const { user } = renderHome({ archivedProjects: ARCHIVED });
        await user.type(screen.getByTestId('projects-search'), 'campaign');
        expect(screen.getByTestId('projects-no-match')).toHaveTextContent('1 archived project does match.');
        await user.click(screen.getByRole('button', { name: 'Show archived projects' }));
        expect(cardOrder()).toEqual(['z']);
    });

    it('offers Archived as a filter that lists only archived projects, each with a chip', async () => {
        const { user } = renderHome({ archivedProjects: ARCHIVED });
        expect(cardOrder()).toEqual(['d', 'b', 'a', 'c']);
        await user.click(screen.getByRole('button', { name: 'Archived 1' }));
        expect(cardOrder()).toEqual(['z']);
        expect(screen.getByTestId('project-archived-chip-z')).toBeInTheDocument();
    });
});
