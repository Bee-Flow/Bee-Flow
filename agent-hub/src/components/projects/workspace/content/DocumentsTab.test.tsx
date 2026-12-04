import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { EDITOR_ID, getRouter, MEMBERS, OWNER_ID, pending, tabProps, type RouteAnswer } from './contentTestKit';
import type { ContentTabProps } from './types';
import { takeFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { onDocumentHandoffProject, takeDocumentHandoff } from '@/components/chat/documentHandoff';

// Fresh spies per test (assigned in beforeEach) rather than reset ones: the
// module mock hands out this object, and the code reads its methods per call.
const { client } = vi.hoisted(() => ({ client: {} as Record<'get' | 'post' | 'put' | 'patch' | 'delete', ReturnType<typeof vi.fn>> }));
vi.mock('@/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/api/client')>()),
    apiClient: client,
    default: client,
}));
vi.mock('@/pages/documents/DocumentEditor', () => ({
    default: ({ documentId, onBack }: { documentId: string; onBack: () => void }) => (
        <div data-testid="document-editor">
            editing {documentId}
            <button type="button" onClick={onBack}>editor back</button>
        </div>
    ),
}));

// The starters come from the document service (authFetch), not apiClient.
vi.mock('@/pages/documents/documentQueries', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/pages/documents/documentQueries')>()),
    useStarters: () => ({ data: [], isPending: false, isError: false }),
}));

import DocumentsTab from './DocumentsTab';

const DOCS = [
    { id: 'd-mine', name: 'Budget 2027', docType: 'document', userId: EDITOR_ID, updatedAt: '2026-09-20T10:00:00Z' },
    { id: 'd-theirs', name: 'Kick-off deck', docType: 'presentation', userId: OWNER_ID, updatedAt: '2026-09-21T10:00:00Z' },
];

function routes(documents: RouteAnswer, extra: Record<string, RouteAnswer> = {}) {
    return getRouter({
        '/api/projects/p1/resources': typeof documents === 'function' || documents instanceof Error ? documents : { role: 'editor', documents },
        '/api/projects/p1/members': MEMBERS,
        '/api/projects/p1': { id: 'p1', name: 'Launch plan', ownerId: OWNER_ID, kind: 'workspace' },
        ...extra,
    });
}

/** "New" → "From a template": the gallery with every Bee Flow kind and the reader's own templates. */
async function fromTemplate(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId('documents-new'));
    await user.click(await screen.findByTestId('documents-new-template'));
}

function renderTab(role: ContentTabProps['role'], extra: Partial<ContentTabProps> = {}) {
    const handlers = { onOpenSub: vi.fn(), onNavigate: vi.fn() };
    render(withQueryClient(<DocumentsTab {...tabProps(role, handlers, extra)} />));
    return handlers;
}

beforeEach(() => {
    // A file opened on the right is in the address: each test starts without one.
    window.history.replaceState(null, '', '/app/projects/p1/library');
    for (const m of ['get', 'post', 'put', 'patch', 'delete'] as const) client[m] = vi.fn();
    client.get.mockImplementation(routes(DOCS));
    client.put.mockImplementation(async () => ({ success: true }));
    client.post.mockImplementation(async () => ({ document: { id: 'd-new', name: 'Plan' } }));
});

describe('DocumentsTab: states', () => {
    it('says it is loading while the project content loads', () => {
        client.get.mockImplementation(routes(() => pending()));
        renderTab('editor');
        expect(screen.getAllByText('Loading…').length).toBeGreaterThan(0);
    });

    it('says the documents could not be loaded, and retries, instead of showing an empty project', async () => {
        const user = userEvent.setup();
        client.get.mockImplementation(routes(new Error('HTTP 500')));
        renderTab('editor');
        expect(await screen.findByText('The documents of this project could not be loaded.')).toBeInTheDocument();
        expect(screen.queryByText('No documents yet')).not.toBeInTheDocument();
        client.get.mockImplementation(routes(DOCS));
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('button', { name: 'Budget 2027' })).toBeInTheDocument();
    });

    it('treats a section the server could not read (null) as an error, not as empty', async () => {
        client.get.mockImplementation(routes(null));
        renderTab('editor');
        expect(await screen.findByText('The documents of this project could not be loaded.')).toBeInTheDocument();
    });

    it('explains the feature with a create action when the project has no documents', async () => {
        client.get.mockImplementation(routes([]));
        renderTab('editor');
        expect(await screen.findByText('No documents yet')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'New document' })).toHaveLength(1);
    });

    it('explains an archived project instead of asking for editor access', async () => {
        renderTab('viewer', { readOnly: true, project: { ...tabProps('viewer', { onOpenSub: vi.fn(), onNavigate: vi.fn() }).project, archivedAt: '2026-10-01T10:00:00Z' } });
        expect(await screen.findByText('This project is archived and read-only. Restore it to change anything.')).toBeInTheDocument();
        expect(screen.queryByText(/Ask the owner for editor access/)).toBeNull();
    });

    it('offers a viewer no create, add or remove controls', async () => {
        renderTab('viewer');
        expect(await screen.findByRole('button', { name: 'Budget 2027' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'New document' })).not.toBeInTheDocument();
        expect(within(screen.getByTestId('studio-section-header')).getByRole('heading', { name: 'Documents' })).toBeInTheDocument();
        // The tab names the section: the toolbar draws no tile of its own.
        expect(screen.queryByTestId('studio-section-kind')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Move an existing document here' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Remove .* from the project/ })).not.toBeInTheDocument();
        expect(screen.getByText(/Ask the owner for editor access/)).toBeInTheDocument();
    });
});

describe('DocumentsTab: list', () => {
    it('opens as a list, as Documents does, and shows cards with a picture of each document once the reader chooses Grid', async () => {
        renderTab('editor');
        await screen.findByTestId('project-document-d-theirs');
        expect(screen.queryByTestId('library-thumb-d-theirs')).not.toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'List' })).toBeChecked();
        await userEvent.setup().click(screen.getByRole('radio', { name: 'Grid' }));
        expect(screen.getByTestId('library-thumb-d-theirs')).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('radio', { name: 'List' }));
        expect(screen.getByTestId('project-document-d-theirs')).toHaveTextContent(/Bee Flow presentation/);
        expect(screen.getByTestId('project-document-d-theirs')).toHaveTextContent(/Olivia Owner/);
    });

    it('lists kind and who added it on the row, shows a document on the right and opens it in place from its menu', async () => {
        const user = userEvent.setup();
        const { onOpenSub } = renderTab('editor');
        const row = await screen.findByTestId('project-document-d-theirs');
        expect(row).toHaveTextContent(/Bee Flow presentation/);
        expect(row).toHaveTextContent(/Olivia Owner/);
        expect(screen.getByTestId('project-document-d-mine')).toHaveTextContent(/Designed document/);
        expect(screen.getByTestId('project-document-d-mine')).toHaveTextContent(/You/);
        await user.click(within(row).getByRole('button', { name: 'Kick-off deck' }));
        expect(onOpenSub).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'More actions for Kick-off deck' }));
        await user.click(screen.getByRole('menuitem', { name: 'Open in editor' }));
        expect(onOpenSub).toHaveBeenCalledWith('d-theirs');
    });

    it('Edit on a Bee Flow document of the project starts its chat in the project', async () => {
        const user = userEvent.setup();
        const adopted: string[] = [];
        const stop = onDocumentHandoffProject((id) => adopted.push(id));
        try {
            renderTab('editor');
            await user.click(await screen.findByRole('button', { name: 'More actions for Kick-off deck' }));
            await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
            expect(adopted).toEqual(['p1']);
            expect(takeDocumentHandoff()).toBe('d-theirs');
        } finally {
            stop();
        }
    });

    it('says who changed a document last when that is not its owner', async () => {
        client.get.mockImplementation(routes([
            { ...DOCS[1], updatedBy: EDITOR_ID },
            { ...DOCS[0], id: 'd-edited', name: 'Plan', updatedBy: OWNER_ID },
            { ...DOCS[0], id: 'd-own', name: 'Notes', updatedBy: EDITOR_ID },
        ]));
        renderTab('editor');
        expect(await screen.findByTestId('project-document-d-theirs')).toHaveTextContent(/Olivia Owner · edited by you/);
        expect(screen.getByTestId('project-document-d-edited')).toHaveTextContent(/You · edited by Olivia Owner/);
        expect(screen.getByTestId('project-document-d-own')).not.toHaveTextContent(/edited by/);
    });

    it('lets an editor move only their own documents out, and the owner any', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await user.click(await screen.findByRole('button', { name: 'More actions for Budget 2027' }));
        expect(screen.getByRole('menuitem', { name: 'Move out of project' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: 'More actions for Kick-off deck' }));
        expect(screen.queryByRole('menuitem', { name: 'Move out of project' })).not.toBeInTheDocument();
    });

    it('moves a document out after a confirmation, never deleting it', async () => {
        const user = userEvent.setup();
        renderTab('owner');
        await user.click(await screen.findByRole('button', { name: 'More actions for Budget 2027' }));
        await user.click(screen.getByRole('menuitem', { name: 'Move out of project' }));
        const dialog = await screen.findByRole('dialog', { name: 'Move "Budget 2027" out of Launch plan?' });
        // It is a colleague's: the owner of the project loses it, and it says to whom it goes back.
        await waitFor(() => expect(dialog).toHaveTextContent('you too, will no longer see this. It goes back to Eddie Editor'));
        expect(client.put).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Move out of project' }));
        await waitFor(() => expect(client.put).toHaveBeenCalledWith(
            '/api/projects/p1/resources', { kind: 'document', id: 'd-mine', attach: false },
        ));
        expect(client.delete).not.toHaveBeenCalled();
    });

    it('filters the list by name and by the type chips of Documents', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await screen.findByRole('button', { name: 'Budget 2027' });
        await user.click(screen.getByRole('button', { name: /^PowerPoint/ }));
        expect(screen.queryByRole('button', { name: 'Budget 2027' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Kick-off deck' })).toBeInTheDocument();
        await user.click(screen.getByTestId('overview-type-all'));
        await user.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'budget');
        expect(screen.queryByRole('button', { name: 'Kick-off deck' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Budget 2027' })).toBeInTheDocument();
    });

    it('puts what changed last first, documents and notebooks together, under one heading per period', async () => {
        client.get.mockImplementation(getRouter({
            '/api/projects/p1/resources': { role: 'editor', documents: DOCS, notebooks: [{ id: 'nb1', name: 'Interviews', userId: EDITOR_ID, lastActivityAt: new Date().toISOString() }] },
            '/api/projects/p1/members': MEMBERS,
        }));
        renderTab('editor');
        await screen.findByTestId('project-notebook-nb1');
        const order = [...screen.getByTestId('project-documents').querySelectorAll('[data-testid^="project-document-d-"], [data-testid^="project-notebook-nb"]')].map((el) => el.getAttribute('data-testid'));
        expect(order).toEqual(['project-notebook-nb1', 'project-document-d-theirs', 'project-document-d-mine']);
        await userEvent.setup().click(screen.getByRole('radio', { name: 'List' }));
        expect(screen.getAllByRole('heading').map((h) => h.textContent).filter((h) => h === 'Today' || h === 'Earlier')).toEqual(['Today', 'Earlier']);
    });

    it('shows the project\'s notebooks as documents of the kind Notebook, opened in the notebook pane', async () => {
        const user = userEvent.setup();
        client.get.mockImplementation(getRouter({
            '/api/projects/p1/resources': { role: 'editor', documents: DOCS, notebooks: [{ id: 'nb1', name: 'Interviews', userId: EDITOR_ID }] },
            '/api/projects/p1/members': MEMBERS,
        }));
        const onOpenTab = vi.fn();
        renderTab('editor', { onOpenTab });
        const row = await screen.findByTestId('project-notebook-nb1');
        expect(row).toHaveTextContent(/Notebook/);
        expect(row).toHaveTextContent(/You/);
        await user.click(screen.getByRole('button', { name: /^Notebooks/ }));
        expect(screen.queryByRole('button', { name: 'Budget 2027' })).not.toBeInTheDocument();
        await user.click(within(row).getByRole('button', { name: 'Interviews' }));
        expect(onOpenTab).toHaveBeenCalledWith('notebooks', 'nb1');
    });
});

describe('DocumentsTab: the same actions as in the library', () => {
    const open = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
        await user.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
        return screen.getAllByRole('menuitem').map((m) => m.textContent);
    };

    it('offers the owner of a document everything, and an editor of a colleague\'s what an editor may', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        expect(await open(user, 'Budget 2027')).toEqual(['Edit', 'Open in editor', 'Pin for everyone', 'Share', 'Rename', 'Make a copy', 'Move out of project', 'Put in a project folder…', 'Archive']);
        await user.keyboard('{Escape}');
        expect(await open(user, 'Kick-off deck')).toEqual(['Edit', 'Open in editor', 'Pin for everyone', 'Share', 'Rename', 'Make a copy', 'Put in a project folder…']);
    });

    it('offers a viewer to open, see who can open it, and copy', async () => {
        const user = userEvent.setup();
        renderTab('viewer');
        expect(await open(user, 'Budget 2027')).toEqual(['Edit', 'Open in editor', 'Share', 'Make a copy']);
    });

    it('keeps the chosen kind in sight when its last document goes, so it can be let go of', async () => {
        const user = userEvent.setup();
        let documents = [...DOCS];
        client.get.mockImplementation(routes(() => ({ role: 'editor', documents })));
        const queries = testQueryClient();
        render(withQueryClient(<DocumentsTab {...tabProps('editor', { onOpenSub: vi.fn(), onNavigate: vi.fn() })} />, queries));
        await user.click(await screen.findByRole('button', { name: /^PowerPoint/ }));
        documents = [DOCS[0]];
        await queries.invalidateQueries();
        expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^PowerPoint/ })).toHaveAttribute('aria-pressed', 'true');
        await user.click(screen.getByRole('button', { name: 'Show everything' }));
        expect(await screen.findByRole('button', { name: 'Budget 2027' })).toBeInTheDocument();
    });

    it('searches the picker on the server, without notebooks, and shows more than the first page', async () => {
        const user = userEvent.setup();
        const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `x${from + i}`, name: `Doc ${from + i}`, userId: EDITOR_ID }));
        const asked: Array<Record<string, unknown>> = [];
        const base = routes(DOCS);
        client.get.mockImplementation((path: string, options?: { query?: Record<string, unknown> }) => {
            if (path !== '/api/studio-documents') return base(path);
            asked.push(options?.query || {});
            if (options?.query?.query) return Promise.resolve({ documents: [{ id: 'old', name: 'Old offer', userId: EDITOR_ID, projectId: 'p-other' }] });
            return Promise.resolve({ documents: options?.query?.offset ? page(100, 3) : page(0, 100) });
        });
        renderTab('editor', { intent: 'add' });
        const dialog = await screen.findByRole('dialog', { name: 'Move a document here' });
        await user.click(await within(dialog).findByRole('button', { name: 'Show more' }));
        expect(await within(dialog).findByText('Doc 102')).toBeInTheDocument();
        expect(asked[0]).toMatchObject({ mine: '1', notebooks: '0' });
        await user.type(within(dialog).getByRole('searchbox'), 'old offer');
        expect(await within(dialog).findByText('Old offer')).toBeInTheDocument();
        expect(asked.at(-1)).toMatchObject({ query: 'old offer', offset: 0 });
        // It leaves another project: said and asked before anything moves.
        await user.click(within(dialog).getByRole('button', { name: 'Move Old offer here' }));
        expect(within(dialog).getByText(/Moving it here takes it out of there/)).toBeInTheDocument();
        expect(client.put).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Move it here' }));
        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/projects/p1/resources', { kind: 'document', id: 'old', attach: true }));
    });
});

describe('DocumentsTab: create failure and add', () => {
    it('keeps the gallery open with the server message when creating fails', async () => {
        const user = userEvent.setup();
        const { ApiError } = await import('@/api/client');
        client.post.mockImplementation(async () => { throw new ApiError('nope', { status: 403, body: { error: 'Editors only.' } }); });
        const { onOpenSub } = renderTab('editor');
        client.get.mockImplementation(routes(DOCS, { '/api/studio-documents': { documents: [], spreadsheets: false } }));
        await fromTemplate(user);
        await user.click(await screen.findByTestId('documents-new-page'));
        expect(await screen.findByText('Editors only.')).toBeInTheDocument();
        expect(onOpenSub).not.toHaveBeenCalled();
    });

    it('moves one of my own documents here from the picker', async () => {
        const user = userEvent.setup();
        client.get.mockImplementation(routes(DOCS, {
            '/api/studio-documents': { documents: [
                { id: 'd-mine', name: 'Budget 2027', userId: EDITOR_ID },
                { id: 'd-other', name: 'Draft letter', docType: 'letter', userId: EDITOR_ID },
            ] },
        }));
        renderTab('editor', { intent: 'add' });
        const dialog = await screen.findByRole('dialog', { name: 'Move a document here' });
        expect(await within(dialog).findByText('Draft letter')).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: 'Move Budget 2027 here' })).not.toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: 'Move Draft letter here' }));
        await waitFor(() => expect(client.put).toHaveBeenCalledWith(
            '/api/projects/p1/resources', { kind: 'document', id: 'd-other', attach: true },
        ));
    });

    it('has the one New of Documents: upload into the project, from a template, an existing document or notebook moved in, start empty', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await user.click(await screen.findByTestId('documents-new'));
        const menu = await screen.findByRole('menu', { name: 'New' });
        expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Upload a file', 'From a template', 'Add an existing document', 'Move a notebook here', 'Word', 'Excel', 'PowerPoint', 'PDF', 'Notebook']);
        await user.click(within(menu).getByRole('menuitem', { name: 'Add an existing document' }));
        expect(await screen.findByRole('dialog', { name: 'Move a document here' })).toBeInTheDocument();
    });

    it('a document open on the right is in the address: Back closes it and stays in the Library', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await user.click(await screen.findByRole('button', { name: 'Kick-off deck' }));
        await screen.findByTestId('file-viewer-frame');
        expect(window.location.search).toBe('?open=d-theirs');
        window.history.back();
        await waitFor(() => expect(screen.queryByTestId('file-viewer-frame')).not.toBeInTheDocument());
        expect(window.location.pathname).toBe('/app/projects/p1/library');
    });

    it('the column headings order the project\'s list, as on the Documents page', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await screen.findByTestId('project-document-d-theirs');
        const names = () => [...screen.getByTestId('project-documents').querySelectorAll('[data-testid^="project-document-d-"]')].map((el) => el.getAttribute('data-testid'));
        expect(names()).toEqual(['project-document-d-theirs', 'project-document-d-mine']);
        // Inside a project "where" is known: the column says whose it is.
        expect(screen.getByTestId('overview-columns')).toHaveTextContent('Owner');
        await user.click(screen.getByRole('button', { name: 'Name' }));
        expect(names()).toEqual(['project-document-d-mine', 'project-document-d-theirs']);
        await user.click(screen.getByRole('button', { name: 'Changed' }));
        await user.click(screen.getByRole('button', { name: 'Changed' }));
        expect(names()).toEqual(['project-document-d-mine', 'project-document-d-theirs']);
    });
});

describe('DocumentsTab: new document gallery', () => {
    const TEMPLATES = { documents: [
        { id: 't-letter', name: 'Welcome letter', docType: 'letter' },
        { id: 't-sheet', name: 'Budget grid', docType: 'spreadsheet' },
    ], spreadsheets: true, notebooks: true };

    function withMine(answer: unknown = TEMPLATES) {
        client.get.mockImplementation(routes(DOCS, { '/api/studio-documents': answer }));
    }

    it('opens the same gallery as the Studio from New → From a template', async () => {
        const user = userEvent.setup();
        withMine();
        renderTab('editor');
        await fromTemplate(user);
        const gallery = await screen.findByTestId('document-gallery');
        expect(within(gallery).getByTestId('documents-new-page')).toBeInTheDocument();
        expect(within(gallery).getByTestId('documents-new-notebook')).toBeInTheDocument();
        expect(within(gallery).getByTestId('documents-new-presentation')).toBeInTheDocument();
        expect(await within(gallery).findByText('Your templates')).toBeInTheDocument();
        expect(within(gallery).getByText('Welcome letter')).toBeInTheDocument();
        expect(within(gallery).queryByText('Budget grid')).not.toBeInTheDocument();
    });

    it('offers Word, Excel, PowerPoint and PDF made with Bee; Word starts an empty file in the project and opens its chat', async () => {
        const fetched = vi.fn(async () => new Response(JSON.stringify({ document: { id: 'w1', name: 'Untitled document.docx' }, conversationId: 'c-new', card: { officeOf: { name: 'Untitled document.docx' } } }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
        vi.stubGlobal('fetch', fetched);
        try {
            const user = userEvent.setup();
            withMine();
            renderTab('editor');
            await user.click(await screen.findByTestId('documents-new'));
            const menu = await screen.findByRole('menu', { name: 'New' });
            for (const kind of ['word', 'excel', 'powerpoint', 'pdf']) expect(within(menu).getByTestId(`documents-new-${kind}`)).toBeInTheDocument();
            await user.click(within(menu).getByTestId('documents-new-word'));
            const started = () => (fetched.mock.calls as unknown as Array<[string, RequestInit]>).find(([u]) => String(u).includes('/api/studio-documents/files/new'));
            await waitFor(() => expect(started()).toBeDefined());
            const [url, init] = started() as [string, RequestInit];
            expect(String(url)).toContain('/api/studio-documents/files/new');
            expect(JSON.parse(String(init.body))).toEqual({ kind: 'word', name: 'Untitled document', sheetName: 'Sheet1', projectId: 'p1' });
            await waitFor(() => expect(window.location.pathname).toBe('/app/d/c-new'));
            expect(takeFileOpen('c-new')).toMatchObject({ fresh: { documentId: 'w1' } });
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('creates a page: written together in real time', async () => {
        const user = userEvent.setup();
        withMine();
        const { onOpenSub } = renderTab('editor');
        await fromTemplate(user);
        await user.click(await screen.findByTestId('documents-new-page'));
        await waitFor(() => expect(onOpenSub).toHaveBeenCalledWith('d-new'));
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/documents', { name: 'Untitled page', docType: 'page', reuseBlank: true });
    });

    it('creates a presentation and a spreadsheet when chosen', async () => {
        const user = userEvent.setup();
        withMine();
        const { onOpenSub } = renderTab('editor');
        await fromTemplate(user);
        await user.click(await screen.findByTestId('documents-new-presentation'));
        await waitFor(() => expect(onOpenSub).toHaveBeenCalledWith('d-new'));
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/documents', { name: 'Untitled presentation', docType: 'presentation', reuseBlank: true });
        await fromTemplate(user);
        await user.click(await screen.findByTestId('documents-new-spreadsheet'));
        await waitFor(() => expect(client.post).toHaveBeenCalledWith('/api/projects/p1/documents', { name: 'Untitled spreadsheet', docType: 'spreadsheet', locale: 'en', reuseBlank: true }));
    });

    it('copies one of my own templates', async () => {
        const user = userEvent.setup();
        withMine();
        const { onOpenSub } = renderTab('editor');
        await fromTemplate(user);
        await user.click(await screen.findByRole('button', { name: 'Welcome letter' }));
        await waitFor(() => expect(onOpenSub).toHaveBeenCalledWith('d-new'));
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/documents', { name: 'Welcome letter', templateId: 't-letter' });
    });

    it('makes a project notebook and opens it in the notebooks tab', async () => {
        const user = userEvent.setup();
        withMine();
        client.post.mockImplementation(async () => ({ notebook: { id: 'nb-new', name: 'Untitled notebook' } }));
        const onOpenTab = vi.fn();
        const { onOpenSub } = renderTab('editor', { onOpenTab });
        await user.click(await screen.findByTestId('documents-new'));
        await user.click(await screen.findByTestId('documents-new-notebook'));
        await waitFor(() => expect(onOpenTab).toHaveBeenCalledWith('notebooks', 'nb-new'));
        expect(client.post).toHaveBeenCalledWith('/api/projects/p1/notebooks', { name: 'Untitled notebook' });
        expect(onOpenSub).not.toHaveBeenCalled();
    });

    it('hides the spreadsheet when the reader may not make one', async () => {
        const user = userEvent.setup();
        withMine({ documents: [], spreadsheets: false, notebooks: true });
        renderTab('editor');
        await fromTemplate(user);
        await screen.findByTestId('documents-new-page');
        expect(screen.queryByTestId('documents-new-spreadsheet')).not.toBeInTheDocument();
        expect(screen.queryByText('Your templates')).not.toBeInTheDocument();
    });

    it('opens the gallery straight away for the create intent', async () => {
        withMine();
        renderTab('editor', { intent: 'create' });
        expect(await screen.findByTestId('document-gallery')).toBeInTheDocument();
    });
});

describe('DocumentsTab: what changed', () => {
    it('marks a document somebody else changed since the reader last looked, and only that one', async () => {
        client.get.mockImplementation(routes(DOCS, {
            '/api/projects/p1/changes': { groups: [{
                item: { type: 'document', id: 'd-theirs', title: 'Kick-off deck', available: true }, unread: true,
                lastChangedAt: '2026-09-21T10:00:00Z', changeCount: 2, contributors: [{ userId: OWNER_ID, kind: 'user' }],
                stats: { wordsAdded: 12, wordsRemoved: 0, blocksChanged: 1 }, kinds: ['edited'],
            }] },
        }));
        client.post.mockImplementation(async (path: string) => (path.endsWith('/visit') ? { prevVisitAt: null } : { document: { id: 'd-new' } }));
        renderTab('editor');
        expect(await screen.findByTestId('project-document-unread-d-theirs')).toHaveTextContent('Changed since you last looked');
        expect(screen.queryByTestId('project-document-unread-d-mine')).not.toBeInTheDocument();
    });

    it('says nothing when the marks cannot be read', async () => {
        renderTab('editor');
        await screen.findByRole('button', { name: 'Kick-off deck' });
        expect(screen.queryByTestId(/project-document-unread-/)).not.toBeInTheDocument();
    });
});

describe('DocumentsTab: one document', () => {
    it('opens the editor in place and goes back to the list', async () => {
        const user = userEvent.setup();
        const { onOpenSub } = renderTab('editor', { sub: 'd-mine' });
        expect(await screen.findByTestId('document-editor')).toHaveTextContent('editing d-mine');
        await user.click(screen.getByRole('button', { name: 'editor back' }));
        expect(onOpenSub).toHaveBeenCalledWith(null);
    });
});

describe('DocumentsTab: files kept in the project', () => {
    const FILE = { id: 'f1', name: 'Jaarrekening.docx', docType: 'file', userId: EDITOR_ID, updatedAt: '2026-09-22T10:00:00Z', file: { format: 'docx', family: 'word', version: 2, size: 10 } };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const fetched = vi.fn();
    beforeEach(() => {
        fetched.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
            if (String(url).includes('/api/studio-documents/files') && init?.method === 'POST') return json({ document: { id: 'kept', name: 'Plan.pdf', docType: 'file' } }, 201);
            if (String(url).includes('/api/studio-documents/f1/file/chat')) return json({ conversationId: 'c7', card: { officeOf: { name: 'Jaarrekening.docx' } } });
            if (String(url).includes('/api/studio-documents/f1/file')) {
                return json({ document: { id: 'f1', name: 'Jaarrekening.docx' }, canEdit: true, versions: [1, 2].map((n) => ({ version: n, format: 'docx', size: 1, by: n === 1 ? 'upload' : 'edit', createdAt: '2026-09-22T10:00:00Z', storageKey: `users/u/library/f1/v${n}.docx`, url: `/api/studio-documents/f1/file/download?version=${n}` })) });
            }
            return json({});
        });
        vi.stubGlobal('fetch', fetched);
        client.get.mockImplementation(routes([...DOCS, FILE]));
        return () => { vi.unstubAllGlobals(); };
    });

    it('lists a file with its versions, as the Documents page does, and who added it', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await user.click(await screen.findByRole('radio', { name: 'List' }));
        const row = await screen.findByTestId('project-document-f1');
        expect(row).toHaveTextContent('2 versions');
        expect(row).toHaveTextContent('You');
        await user.click(within(row).getByTestId('file-row-expand'));
        await waitFor(() => expect(within(row).getAllByTestId('timeline-version')).toHaveLength(2));
        expect(within(row).getByTestId('file-row-versions')).toHaveTextContent('Made by Bee');
    });

    it('"Add a file" keeps the file and files it in the project', async () => {
        const user = userEvent.setup({ applyAccept: false });
        renderTab('editor');
        await screen.findByTestId('project-document-f1');
        await user.upload(screen.getByTestId('project-add-file-input'), new File(['%PDF'], 'Plan.pdf', { type: 'application/pdf' }));
        await waitFor(() => expect(client.put).toHaveBeenCalledWith('/api/projects/p1/resources', { kind: 'document', id: 'kept', attach: true }));
        expect(fetched.mock.calls.some(([url, init]) => String(url).includes('/api/studio-documents/files') && (init as RequestInit)?.method === 'POST')).toBe(true);
        expect(fetched.mock.calls.some(([url]) => String(url).includes('import-file'))).toBe(false);
    });

    it('a file with the name of one in the project asks: a new version of that file, or a separate file', async () => {
        const plain = fetched.getMockImplementation()!;
        fetched.mockImplementation(async (url: string, init?: RequestInit) => (String(url).includes('/api/studio-documents/f1/file/versions')
            ? json({ document: { id: 'f1' }, file: { added: true, version: 3 } }, 201) : plain(url, init)));
        const user = userEvent.setup({ applyAccept: false });
        renderTab('editor');
        await screen.findByTestId('project-document-f1');
        await user.upload(screen.getByTestId('project-add-file-input'), new File(['PK'], 'Jaarrekening.docx'));
        const question = await screen.findByRole('dialog', { name: 'A new version of "Jaarrekening.docx" or a separate file?' });
        await user.click(within(question).getByRole('button', { name: 'New version' }));
        await waitFor(() => expect(fetched.mock.calls.some(([url, req]) => String(url).includes('/f1/file/versions') && (req as RequestInit)?.method === 'POST')).toBe(true));
        expect(fetched.mock.calls.some(([url, req]) => String(url).endsWith('/api/studio-documents/files') && (req as RequestInit)?.method === 'POST')).toBe(false);
        expect(client.put).not.toHaveBeenCalledWith('/api/projects/p1/resources', expect.anything());
    });

    it('"Edit" on a file of the project opens a regular chat with it', async () => {
        const user = userEvent.setup();
        renderTab('editor');
        await user.click(await screen.findByRole('button', { name: 'More actions for Jaarrekening.docx' }));
        expect(screen.getAllByRole('menuitem').filter((m) => /^(Edit|Ask Bee)$/.test(m.textContent || ''))).toHaveLength(1);
        await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
        await waitFor(() => expect(window.location.pathname).toBe('/app/d/c7'));
    });
});
