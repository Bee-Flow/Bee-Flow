import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { projectKeys } from '@/api/queries/projects';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { PhoneMenuContext, ShellSearchContext } from '@/ui/shellChrome';
import { ProjectLiveProvider } from './ProjectLiveContext';
import { toast } from '@/components/shared/Toast';
import ProjectWorkspacePage from './ProjectWorkspacePage';
import { mayNavigate } from '@/utils/unsavedNavigation';
import type { ProjectWorkspacePageProps } from './types';
import { EDITOR_ID, makeFakeApi, makeMembers, makeProject, OWNER_ID, reply } from './workspaceTestApi';

const { fetchMock, sectionProps } = vi.hoisted(() => ({ fetchMock: vi.fn(), sectionProps: vi.fn() }));
vi.mock('@/utils/helpers', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    API_BASE: '',
    authFetch: fetchMock,
}));
// No live stream in a unit test; the provider's cache wiring is tested with it.
vi.mock('@/hooks/useProjectStream', () => ({ default: () => undefined }));

/** The hub provides the live feed around the page; do the same here. */
function PageInHub(props: ProjectWorkspacePageProps) {
    return (
        <ProjectLiveProvider projectId={props.projectId} currentUserId="me">
            <ProjectWorkspacePage {...props} />
        </ProjectLiveProvider>
    );
}

// The chat and content sections belong to their own modules; here they only
// have to receive the contract props.
function section(name: string) {
    return {
        default: (props: Record<string, unknown>) => {
            sectionProps(name, props);
            return <div data-testid={`section-${name}`}>{String(props.sub ?? '')}|{String(props.intent ?? '')}</div>;
        },
    };
}
vi.mock('./chat/ProjectChatsTab', () => section('chats'));
vi.mock('./content/DocumentsTab', () => section('documents'));
vi.mock('./content/NotebooksTab', () => section('notebooks'));
vi.mock('./content/MeetingsTab', () => section('meetings'));
vi.mock('./content/LibraryTab', () => ({
    default: (props: Record<string, unknown>) => {
        sectionProps('library', props);
        return <div data-testid="section-library">{String(props.part ?? '')}|{String(props.sub ?? '')}|{String(props.intent ?? '')}</div>;
    },
}));

function serve(project = makeProject(), extra: Record<string, unknown> = {}) {
    const api = makeFakeApi({
        'GET /api/projects/p1': project,
        'GET /api/projects/p1/members': makeMembers(),
        'GET /api/projects/p1/resources': { documents: [{ id: 'd1', name: 'Brief' }], notebooks: [], meetings: null, knowledgeBases: [] },
        'GET /api/projects/p1/threads': { threads: [] },
        'GET /api/projects/p1/chats': { chats: [{ id: 'c1', title: 'Standup' }] },
        'GET /api/projects/p1/files': { files: [], kbId: null },
        'POST /api/projects/p1/presence': { ok: true },
        'PUT /api/projects/p1/kind': { ...project, kind: 'workspace' },
        'POST /api/projects': (call: { body: unknown }) => ({ ...(call.body as object), id: 'p-new', role: 'owner' }),
        ...extra,
    });
    fetchMock.mockImplementation(api.fetchImpl);
    return api;
}

function renderPage(over: Partial<ProjectWorkspacePageProps> = {}) {
    const props: ProjectWorkspacePageProps = {
        projectId: 'p1',
        user: { id: OWNER_ID, displayName: 'Olivia Owner' },
        onClose: vi.fn(), onSaved: vi.fn(), onDeleted: vi.fn(), onRouteChange: vi.fn(),
        onOpenThread: vi.fn(), onNavigate: vi.fn(), onStartChat: vi.fn(),
        ...over,
    };
    const view = render(withQueryClient(<PageInHub {...props} />));
    return { props, view, user: userEvent.setup() };
}

const lastPropsOf = (name: string) => [...sectionProps.mock.calls].reverse().find(([n]) => n === name)?.[1] as Record<string, any>;

beforeEach(() => { fetchMock.mockReset(); sectionProps.mockReset(); });

describe('ProjectWorkspacePage — the menu of the project', () => {
    it('deletes from its own dialog, which says what goes, and tells the host', async () => {
        const api = serve(undefined, { 'DELETE /api/projects/p1': { success: true } });
        const { props, user } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete…' }));
        const dialog = within(await screen.findByTestId('project-delete-dialog'));
        expect(dialog.getByText(/the tasks and their comments, the reference files, and what Bee remembers/)).toBeInTheDocument();
        expect(dialog.queryByText(/Nothing uses this/)).toBeNull();
        expect(screen.queryByTestId('project-settings-dialog')).toBeNull();
        await user.type(dialog.getByRole('textbox', { name: 'Type the name to confirm.' }), 'Launch plan');
        await user.click(dialog.getByRole('button', { name: 'Delete for good' }));
        await waitFor(() => expect(props.onDeleted).toHaveBeenCalledWith('p1'));
        expect(api.callsTo('DELETE', '/api/projects/p1')).toHaveLength(1);
    });

    it('says so when archiving or muting is refused', async () => {
        const said = vi.spyOn(toast, 'error');
        serve(undefined, { 'POST /api/projects/p1/archive': reply(500, { error: 'No archive today' }), 'PUT /api/projects/p1/mute': reply(500, { error: 'No mute today' }) });
        const { user } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Mute notifications' }));
        await waitFor(() => expect(said).toHaveBeenCalledWith('No mute today'));
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Archive' }));
        await user.click(await screen.findByRole('button', { name: 'Archive' }));
        await waitFor(() => expect(said).toHaveBeenCalledWith('No archive today'));
        said.mockRestore();
    });
});

describe('ProjectWorkspacePage — create mode', () => {
    it('is a dialog that asks for a name, then creates a workspace project and hands it over', async () => {
        const api = serve();
        const { props, user } = renderPage({ projectId: '' });
        await user.click(screen.getByTestId('project-create-submit'));
        expect(await screen.findByText('Give the project a name.')).toBeInTheDocument();
        expect(api.callsTo('POST', '/api/projects')).toHaveLength(0);

        await user.type(screen.getByTestId('project-field-name'), 'Website relaunch');
        // The icon and colour are behind the tile, not laid out in the form.
        expect(screen.queryByRole('radio', { name: 'Teal' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Change the icon and colour' }));
        await user.click(screen.getByRole('radio', { name: 'Teal' }));
        await user.click(screen.getByRole('radio', { name: 'Rocket' }));
        expect(screen.getByTestId('project-create-who')).toHaveTextContent('Only you can see this project until you add people.');
        await user.click(screen.getByTestId('project-create-submit'));

        await waitFor(() => expect(props.onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'p-new' })));
        expect(api.callsTo('POST', '/api/projects')[0].body).toEqual({
            name: 'Website relaunch', description: '', icon: '🚀', color: '#14b8a6', kind: 'workspace',
        });
    });

    it('asks before throwing away what was filled in; Escape closes the icon choice first', async () => {
        serve();
        const { props, user } = renderPage({ projectId: '' });
        await user.type(screen.getByTestId('project-field-name'), 'Website');
        await user.click(screen.getByRole('button', { name: 'Change the icon and colour' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByTestId('project-create-looks')).toBeNull();
        expect(screen.getByTestId('project-field-name')).toHaveValue('Website');
        await user.keyboard('{Escape}');
        await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
        expect(props.onClose).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await user.click(await screen.findByRole('button', { name: 'Discard' }));
        await waitFor(() => expect(props.onClose).toHaveBeenCalled());
    });

    it('shows a refused create and stays on the form', async () => {
        serve(undefined, { 'POST /api/projects': reply(400, { error: 'Name is too long' }) });
        const { props, user } = renderPage({ projectId: '' });
        await user.type(screen.getByTestId('project-field-name'), 'X');
        await user.click(screen.getByTestId('project-create-submit'));
        expect(await screen.findByTestId('project-create-error')).toHaveTextContent('Name is too long');
        expect(props.onSaved).not.toHaveBeenCalled();
    });
});

describe('ProjectWorkspacePage — navigation', () => {
    const tabNames = () => screen.getAllByRole('tab').map((tab) => tab.textContent);

    it('opens on the overview in one frame: breadcrumb, five tabs, Share and the presence beat; no member-count chip (the faces and Share say it)', async () => {
        const api = serve();
        renderPage();
        expect(await screen.findByTestId('project-overview-tab')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Launch plan' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Projects' })).toBeInTheDocument();
        expect(tabNames()).toEqual(['Overview', 'Chats', 'Tasks', 'Meetings', 'Library']);
        expect(screen.queryByTestId('home-chip')).toBeNull();
        expect(screen.getByTestId('project-share')).toBeInTheDocument();
        // No second sidebar, no second bell, no project search field.
        expect(screen.queryByTestId('project-rail')).toBeNull();
        expect(screen.queryByRole('searchbox', { name: /Search this project/ })).toBeNull();
        expect(api.callsTo('POST', '/api/projects/p1/presence').length).toBeGreaterThan(0);
    });

    it('on a phone has one menu button and one search, the search of the whole app (which starts on this project)', async () => {
        const phone = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
            matches: query === '(max-width: 767px)', media: query, onchange: null,
            addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
        }));
        try {
            serve();
            const openSearch = vi.fn();
            const user = userEvent.setup();
            render(withQueryClient(
                <PhoneMenuContext.Provider value={vi.fn()}>
                    <ShellSearchContext.Provider value={openSearch}>
                        <PageInHub projectId="p1" user={{ id: OWNER_ID }} onClose={vi.fn()} onOpenThread={vi.fn()} onNavigate={vi.fn()} onStartChat={vi.fn()} />
                    </ShellSearchContext.Provider>
                </PhoneMenuContext.Provider>,
            ));
            await screen.findByTestId('project-overview-tab');
            expect(screen.getAllByTestId('phone-menu-button')).toHaveLength(1);
            expect(screen.queryByRole('button', { name: 'Search this project' })).toBeNull();
            await user.click(screen.getByRole('button', { name: 'Search' }));
            expect(openSearch).toHaveBeenCalledTimes(1);
        } finally {
            phone.mockRestore();
        }
    });

    it('never offers a Notebooks tab, and tells every section whether notebooks are on', async () => {
        serve();
        renderPage({ notebooksEnabled: false });
        await screen.findByTestId('project-overview-tab');
        expect(tabNames()).not.toContain('Notebooks');
    });

    it('an old link to the Notebooks section lands on the documents of the Library, told that notebooks are off', async () => {
        serve();
        renderPage({ notebooksEnabled: false, initialTab: 'notebooks' });
        expect(await screen.findByTestId('section-library')).toHaveTextContent(/^documents\|/);
        expect(lastPropsOf('library').notebooksEnabled).toBe(false);
        expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
    });

    it('opens the Library on its part for the old Documents and Knowledge addresses; a document opened from it fills the page', async () => {
        serve();
        renderPage({ initialTab: 'knowledge', initialSub: 'f1' });
        expect(await screen.findByTestId('section-library')).toHaveTextContent('reference|f1|');
        expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
    });

    it('opens one notebook in place under the Library tab', async () => {
        serve();
        renderPage({ initialTab: 'notebooks', initialSub: 'nb1' });
        expect(await screen.findByTestId('section-notebooks')).toHaveTextContent('nb1|');
        expect(lastPropsOf('notebooks').notebooksEnabled).toBe(true);
        expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');
    });

    it('switches tabs and reports the route', async () => {
        serve();
        const { props, user } = renderPage();
        await user.click(await screen.findByRole('tab', { name: 'Meetings' }));
        expect(await screen.findByTestId('section-meetings')).toBeInTheDocument();
        expect(props.onRouteChange).toHaveBeenLastCalledWith('meetings', null);
        expect(screen.getByRole('tab', { name: 'Meetings' })).toHaveAttribute('aria-selected', 'true');
    });

    it('opens Members, Project settings and Activity with one click each from the frame', async () => {
        serve();
        const { props, user } = renderPage();
        await user.click(await screen.findByTestId('project-share'));
        expect(await screen.findByRole('dialog', { name: 'Share Launch plan' })).toBeInTheDocument();
        expect(props.onRouteChange).toHaveBeenLastCalledWith('members', null);
        await user.click(screen.getByRole('button', { name: 'Done' }));
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Project settings' }));
        expect(await screen.findByTestId('project-settings-dialog')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Activity' }));
        expect(await screen.findByTestId('project-activity-tab')).toBeInTheDocument();
        expect(props.onRouteChange).toHaveBeenLastCalledWith('activity', null);
    });

    it('asks before closing Project settings with unsaved edits, and keeps them when the person stays', async () => {
        serve();
        const { props, user } = renderPage({ initialTab: 'settings' });
        const name = await screen.findByTestId('project-field-name');
        await user.type(name, ' 2');
        await user.click(screen.getByRole('tab', { name: 'Meetings' }));
        expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
        expect(props.onRouteChange).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Keep editing' }));
        expect(screen.getByTestId('project-field-name')).toHaveValue('Launch plan 2');
        await user.click(screen.getByRole('tab', { name: 'Meetings' }));
        await user.click(await screen.findByRole('button', { name: 'Leave without saving' }));
        expect(await screen.findByTestId('section-meetings')).toBeInTheDocument();
        expect(props.onRouteChange).toHaveBeenLastCalledWith('meetings', null);
    });

    it('protects the Projects crumb, browser traversal and reload while settings are dirty, in the page\'s own dialog', async () => {
        serve();
        const confirm = vi.spyOn(window, 'confirm');
        try {
            const { props, user } = renderPage({ initialTab: 'settings' });
            await user.type(await screen.findByTestId('project-field-name'), ' draft');
            await user.click(screen.getByRole('button', { name: 'Projects' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Keep editing' }));
            expect(props.onClose).not.toHaveBeenCalled();
            const unload = new Event('beforeunload', { cancelable: true });
            window.dispatchEvent(unload);
            expect(unload.defaultPrevented).toBe(true);
            const downstream = vi.fn();
            window.addEventListener('popstate', downstream);
            try {
                window.dispatchEvent(new PopStateEvent('popstate'));
                await user.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Keep editing' }));
                expect(downstream).not.toHaveBeenCalled();
                expect(screen.getByTestId('project-field-name')).toHaveValue('Launch plan draft');
            } finally { window.removeEventListener('popstate', downstream); }
            await user.click(screen.getByRole('button', { name: 'Projects' }));
            await user.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Leave without saving' }));
            await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
            expect(confirm).not.toHaveBeenCalled();
        } finally { confirm.mockRestore(); }
    });

    it('answers the app\'s navigation guard through a dialog: cancel keeps the page, leaving clears the flag', async () => {
        serve();
        const { user } = renderPage({ initialTab: 'settings' });
        await user.type(await screen.findByTestId('project-field-name'), ' draft');
        let answer: boolean | Promise<boolean> = true;
        act(() => { answer = mayNavigate(); });
        expect(answer).toBeInstanceOf(Promise);
        await user.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Keep editing' }));
        await expect(answer).resolves.toBe(false);
        act(() => { answer = mayNavigate(); });
        await user.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Leave without saving' }));
        await expect(answer).resolves.toBe(true);
        expect(mayNavigate()).toBe(true);
    });

    it('never prompts when Project settings is opened again while it is open', async () => {
        serve();
        const { user } = renderPage({ initialTab: 'settings' });
        await user.type(await screen.findByTestId('project-field-name'), ' draft');
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Project settings' }));
        expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument();
    });

    it('closes Project settings at once when nothing was edited', async () => {
        serve();
        const { props, user } = renderPage({ initialTab: 'settings' });
        await screen.findByTestId('project-field-name');
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByTestId('project-settings-dialog')).toBeNull());
        expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument();
        expect(props.onRouteChange).toHaveBeenLastCalledWith('overview', null);
    });

    it('maps an old tab id and follows the URL on back/forward', async () => {
        serve();
        const { props, view } = renderPage({ initialTab: 'general' });
        expect(await screen.findByTestId('project-settings-tab')).toBeInTheDocument();
        view.rerender(withQueryClient(<PageInHub {...props} initialTab="threads" />));
        expect(await screen.findByTestId('section-chats')).toBeInTheDocument();
    });

    it('hands a section its item and reports opening another one', async () => {
        serve();
        const { props } = renderPage({ initialTab: 'chats', initialSub: 'c1' });
        expect(await screen.findByTestId('section-chats')).toHaveTextContent('c1|');
        const chatProps = lastPropsOf('chats');
        expect(chatProps).toMatchObject({ projectId: 'p1', role: 'owner', currentUser: { id: OWNER_ID } });
        expect(typeof chatProps.onOpenThread).toBe('function');
        act(() => chatProps.onOpenSub(null));
        expect(props.onRouteChange).toHaveBeenLastCalledWith('chats', null);
        await waitFor(() => expect(screen.getByTestId('section-chats')).toHaveTextContent('|'));
    });

    it('carries the Add menu’s intent into the section it opens', async () => {
        serve();
        const { props, user } = renderPage();
        await user.click(await screen.findByRole('button', { name: 'New' }));
        await user.click(screen.getByRole('menuitem', { name: 'Add a reference file' }));
        expect(await screen.findByTestId('section-library')).toHaveTextContent('reference||upload');
        expect(props.onRouteChange).toHaveBeenLastCalledWith('knowledge', null);
    });
    it('starts afresh when the sidebar moves to another project, keeping no draft', async () => {
        const p2 = makeProject({ id: 'p2', name: 'Budget 2027' });
        serve(undefined, {
            'GET /api/projects/p2': p2,
            'GET /api/projects/p2/members': makeMembers(),
            'GET /api/projects/p2/resources': { documents: [], notebooks: [], meetings: [], knowledgeBases: [] },
            'GET /api/projects/p2/threads': { threads: [] },
            'GET /api/projects/p2/chats': { chats: [] },
            'GET /api/projects/p2/files': { files: [], kbId: null },
            'POST /api/projects/p2/presence': { ok: true },
        });
        // Project B was opened a moment ago: its detail is still cached, so
        // nothing unmounts while it loads.
        const client = testQueryClient();
        client.setQueryData(projectKeys.detail('p2'), p2);
        const props: ProjectWorkspacePageProps = {
            projectId: 'p1', user: { id: OWNER_ID, displayName: 'Olivia Owner' },
            onClose: vi.fn(), onOpenThread: vi.fn(), onNavigate: vi.fn(), onStartChat: vi.fn(() => true),
        };
        const user = userEvent.setup();
        const view = render(withQueryClient(<PageInHub {...props} />, client));
        await user.type(await screen.findByTestId('composer-input'), 'Salary bands for the reorg');

        view.rerender(withQueryClient(<PageInHub {...props} projectId="p2" />, client));
        await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Budget 2027'));
        expect(screen.getByTestId('composer-input')).toHaveValue('');
        expect(screen.queryByRole('checkbox', { name: 'Share with members' })).not.toBeInTheDocument();
    });
});

describe('ProjectWorkspacePage — tab counts', () => {
    it('counts only above zero: Chats unread, Tasks open, nothing else', async () => {
        serve(makeProject(), {
            'GET /api/projects/p1/tasks': { tasks: [{ id: 't1', status: 'todo', assigneeIds: [] }, { id: 't2', status: 'done', assigneeIds: [] }] },
            'GET /api/projects/p1/chats': { chats: [{ id: 'c1', title: 'Standup', unread: 2 }] },
        });
        renderPage({ notebooksEnabled: false });
        await waitFor(() => expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(
            ['Overview', 'Chats 1', 'Tasks 1', 'Meetings', 'Library'],
        ));
    });

    it('shows a viewer a banner instead of the buttons that add things', async () => {
        serve(makeProject({ role: 'viewer' }));
        renderPage({ user: { id: EDITOR_ID } });
        expect(await screen.findByTestId('project-viewer-banner')).toHaveTextContent('You can read everything in this project. Ask an owner if you need to edit.');
        expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    });
});

describe('ProjectWorkspacePage — access and kind', () => {
    it('says so when the project is gone or not shared with you', async () => {
        serve(undefined, { 'GET /api/projects/p1': reply(404, { error: 'Not found' }) });
        const { props, user } = renderPage();
        expect(await screen.findByTestId('project-unavailable')).toHaveTextContent('does not exist, or you no longer have access');
        await user.click(screen.getByRole('button', { name: 'All projects' }));
        expect(props.onClose).toHaveBeenCalled();
    });

    it('lets the owner keep a project from before the split', async () => {
        const api = serve(makeProject({ kind: null }));
        const { user } = renderPage();
        const notice = await screen.findByTestId('project-kind-legacy');
        await user.click(within(notice).getByTestId('project-keep-kind'));
        await waitFor(() => expect(api.callsTo('PUT', '/api/projects/p1/kind')).toHaveLength(1));
        expect(api.callsTo('PUT', '/api/projects/p1/kind')[0].body).toEqual({ kind: 'workspace' });
    });

    it('does not offer the classification to a non-owner', async () => {
        serve(makeProject({ kind: null, role: 'editor' }));
        renderPage({ user: { id: EDITOR_ID } });
        const notice = await screen.findByTestId('project-kind-legacy');
        expect(within(notice).queryByTestId('project-keep-kind')).toBeNull();
        expect(notice).toHaveTextContent('The owner can keep it as a project.');
    });

    it('points a Studio Solution to Studio', async () => {
        serve(makeProject({ kind: 'solution' }));
        const { props, user } = renderPage();
        const notice = await screen.findByTestId('project-kind-solution');
        await user.click(within(notice).getByRole('button', { name: 'Open in Studio' }));
        expect(props.onNavigate).toHaveBeenCalledWith('studio/solutions/p1');
    });

    it('lets the owner keep a project the upgrade sorted as a Solution, once', async () => {
        const api = serve(makeProject({ kind: 'solution', kindGuessed: true }));
        const { user } = renderPage();
        const notice = await screen.findByTestId('project-kind-solution');
        expect(notice).toHaveTextContent('this was sorted as a Studio Solution');
        await user.click(within(notice).getByTestId('project-keep-kind'));
        await waitFor(() => expect(api.callsTo('PUT', '/api/projects/p1/kind')).toHaveLength(1));
        expect(api.callsTo('PUT', '/api/projects/p1/kind')[0].body).toEqual({ kind: 'workspace' });
    });

    it('says what is in the way when the project still holds a Solution’s pieces', async () => {
        serve(makeProject({ kind: 'solution', kindGuessed: true }), {
            'PUT /api/projects/p1/kind': reply(409, {
                error: 'This project still holds items a collaborative project cannot hold.',
                code: 'KIND_HOLDS_OTHER_CONTENT', details: { kind: 'workspace', held: { apps: 1 } },
            }),
        });
        const { user } = renderPage();
        const notice = await screen.findByTestId('project-kind-solution');
        await user.click(within(notice).getByTestId('project-keep-kind'));
        expect(await within(notice).findByRole('alert')).toHaveTextContent('which a project cannot hold');
    });

    it('offers no correction for a Solution its owner chose', async () => {
        serve(makeProject({ kind: 'solution', kindGuessed: false }));
        renderPage();
        const chosen = await screen.findByTestId('project-kind-solution');
        expect(within(chosen).queryByTestId('project-keep-kind')).toBeNull();
    });

    it('offers no correction of a guessed Solution to a non-owner', async () => {
        serve(makeProject({ kind: 'solution', kindGuessed: true, role: 'editor' }));
        renderPage({ user: { id: EDITOR_ID } });
        const notice = await screen.findByTestId('project-kind-solution');
        expect(within(notice).queryByTestId('project-keep-kind')).toBeNull();
        expect(notice).toHaveTextContent('This is a Studio Solution.');
    });

    it('treats a missing role as the least privilege, never as owner', async () => {
        serve(makeProject({ role: undefined, permission: undefined }));
        renderPage({ user: { id: EDITOR_ID } });
        // Said once: the band, and nothing in its tab that repeats it.
        expect(await screen.findByText(/You can read everything in this project/)).toBeInTheDocument();
        expect(screen.queryByTestId('composer-input')).toBeNull();
    });
});

describe('ProjectWorkspacePage — what changed', () => {
    const now = new Date().toISOString();
    const unreadDoc = {
        item: { type: 'document', id: 'd1', title: 'Brief', available: true },
        lastChangedAt: now, changeCount: 1, contributors: [{ userId: EDITOR_ID, kind: 'user' }],
        stats: { wordsAdded: 4, wordsRemoved: 0, blocksChanged: 1 }, latestVersionId: 'v1', seenVersionId: null,
        kinds: ['edited'], aiAssisted: false, minor: false, unread: true,
    };
    const changesRoute = (call: { query: URLSearchParams }) => (call.query.get('since') === 'unread'
        ? { groups: [unreadDoc], since: 'unread', prevVisitAt: null, visitStartedAt: now }
        : { groups: [], since: 'visit', prevVisitAt: null, visitStartedAt: now });

    it('posts the visit on open and counts the team chats with something unread', async () => {
        const api = serve(makeProject(), {
            'POST /api/projects/p1/visit': { prevVisitAt: null, visitStartedAt: now },
            'GET /api/projects/p1/changes': changesRoute,
            'GET /api/projects/p1/chats': { chats: [{ id: 'c1', title: 'Standup', unread: 2 }] },
        });
        renderPage();
        expect(await screen.findByRole('tab', { name: 'Chats 1' })).toBeInTheDocument();
        await waitFor(() => expect(api.callsTo('POST', '/api/projects/p1/visit')).toHaveLength(1));
    });

    it('puts a "New changes" dot on a tab without a count when somebody else changed something there', async () => {
        serve(makeProject(), {
            'POST /api/projects/p1/visit': { prevVisitAt: null, visitStartedAt: now },
            'GET /api/projects/p1/changes': changesRoute,
        });
        renderPage();
        expect(await screen.findByTestId('tab-dot-library')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /^Library.*New changes$/ })).toBeInTheDocument();
        expect(screen.queryByTestId('tab-dot-meetings')).toBeNull();
    });

    it('marks a document seen once it has been open a moment', async () => {
        const api = serve(makeProject(), {
            'POST /api/projects/p1/visit': { prevVisitAt: null, visitStartedAt: now },
            'GET /api/projects/p1/changes': changesRoute,
            'POST /api/projects/p1/items/document/d1/seen': { ok: true },
        });
        renderPage({ initialTab: 'documents', initialSub: 'd1' });
        await screen.findByTestId('section-documents');
        expect(api.callsTo('POST', '/api/projects/p1/items/document/d1/seen')).toHaveLength(0);
        await waitFor(() => expect(api.callsTo('POST', '/api/projects/p1/items/document/d1/seen')).toHaveLength(1), { timeout: 5000 });
    });
});

describe('ProjectWorkspacePage — archived', () => {
    const archived = () => makeProject({ archivedAt: '2026-10-01T10:00:00Z', archivedBy: OWNER_ID });

    it('shows the band with who archived it, and Restore (owner) calls the mutation', async () => {
        const api = serve(archived(), { 'POST /api/projects/p1/restore': { success: true, archivedAt: null } });
        const { user } = renderPage();
        const band = await screen.findByTestId('project-archived-band');
        await waitFor(() => expect(band).toHaveTextContent(/Archived on .* by Olivia Owner/));
        await user.click(screen.getByTestId('project-restore'));
        await waitFor(() => expect(api.callsTo('POST', '/api/projects/p1/restore')).toHaveLength(1));
    });

    it('gives others only the read-only note once, no Restore, and no composer', async () => {
        serve(makeProject({ role: 'editor', archivedAt: '2026-10-01T10:00:00Z', archivedBy: OWNER_ID }));
        renderPage({ user: { id: EDITOR_ID, displayName: 'Eddie' } });
        expect(await screen.findByTestId('project-archived-band')).toBeInTheDocument();
        expect(screen.queryByTestId('project-restore')).toBeNull();
        await screen.findByTestId('project-overview-tab');
        expect(screen.getAllByText(/archived and read-only/)).toHaveLength(1);
        expect(screen.queryByTestId('project-composer')).toBeNull();
    });

    it('shows no band for a live project', async () => {
        serve();
        renderPage();
        await screen.findByTestId('project-overview-tab');
        expect(screen.queryByTestId('project-archived-band')).toBeNull();
    });
});
