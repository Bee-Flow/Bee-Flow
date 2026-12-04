// The Library of a project (./LibraryTab.tsx): two parts that say how they differ, and a filter that shows one. The
// parts are the real ones; the API answers through a stubbed fetch with an empty project.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import ProjectWorkspacePage from '../ProjectWorkspacePage';
import { makeFakeApi, makeMembers, makeProject, VIEWER_ID } from '../workspaceTestApi';
import { tabProps } from './contentTestKit';
import LibraryTab, { type LibraryPart } from './LibraryTab';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ documents: [], notebooks: [], files: [], knowledgeBases: [], members: [], people: {}, groups: {}, folders: [] })));
});
afterEach(() => { vi.unstubAllGlobals(); });

const renderLibrary = () => {
    const onOpenTab = vi.fn();
    const client = testQueryClient();
    const view = (part?: LibraryPart) => withQueryClient(
        <LibraryTab {...tabProps('editor', { onOpenSub: vi.fn(), onNavigate: vi.fn() })} part={part} onOpenTab={onOpenTab} />, client,
    );
    const { rerender } = render(view());
    return { user: userEvent.setup(), onOpenTab, show: (part: LibraryPart) => rerender(view(part)) };
};

describe('LibraryTab', () => {
    it('holds the documents and the reference for Bee, each saying what it is for', async () => {
        renderLibrary();
        expect(screen.queryByText('Everything this project works with. Bee can read all of it.')).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'Documents' })).toBeInTheDocument();
        expect(screen.getByText('What you work on together. Everyone in the project can open it.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'Reference for Bee' })).toBeInTheDocument();
        expect(screen.getByText(/What Bee looks things up in\. Nobody edits these here/)).toBeInTheDocument();
        expect(await screen.findByTestId('project-documents-tab')).toBeInTheDocument();
    });

    it('shows one part at a time when asked', async () => {
        const { user, onOpenTab, show } = renderLibrary();
        await user.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Reference for Bee' }));
        expect(onOpenTab).toHaveBeenLastCalledWith('knowledge');
        show('reference');
        expect(screen.queryByTestId('project-library-documents')).toBeNull();
        expect(screen.getByTestId('project-reference-section')).toBeInTheDocument();
        await user.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Documents' }));
        expect(onOpenTab).toHaveBeenLastCalledWith('documents');
        show('documents');
        expect(screen.getByTestId('project-library-documents')).toBeInTheDocument();
        expect(screen.queryByTestId('project-reference-section')).toBeNull();
    });

    it('shows a shared document from cards and rows, opens it in its editor from its menu, and returns to the part of the Library it was opened from', async () => {
        const doc = { id: 'd1', name: 'Customer portal rollout plan', docType: 'presentation', userId: 'owner', editable: false, projectId: 'p1', bodyHtml: '<p>Launch plan</p>', settings: {} };
        const file = { id: 'f1', name: 'Handbook.pdf', status: 'ready' };
        const api = makeFakeApi({
            'GET /api/projects/p1': makeProject({ role: 'viewer' }),
            'GET /api/projects/p1/members': makeMembers(),
            'GET /api/projects/p1/resources': { documents: [doc], notebooks: [], knowledgeBases: [] },
            'GET /api/projects/p1/files': { files: [file] },
            'GET /api/projects/p1/files/f1/content': { file, content: 'Handbook excerpt', available: true },
            'GET /api/studio-documents/d1': { document: doc },
            'POST /api/studio-documents/d1/presence': { peers: [] },
        });
        vi.stubGlobal('fetch', api.fetchImpl);
        const navigate = vi.fn();
        const user = userEvent.setup();
        render(withQueryClient(<ProjectWorkspacePage
            projectId="p1" initialTab="library" user={{ id: VIEWER_ID }} onRouteChange={navigate}
            onNavigate={vi.fn()} onClose={vi.fn()} onStartChat={vi.fn()} onOpenThread={vi.fn()} />
        ));

        await user.click(await screen.findByRole('button', { name: doc.name }));
        // A click shows it on the right; its editor is in its menu.
        await user.click((await screen.findAllByRole('button', { name: `More actions for ${doc.name}` }))[0] as HTMLElement);
        await user.click(screen.getByRole('menuitem', { name: 'Open in editor' }));
        const editor = await screen.findByTestId('designed-editor', {}, { timeout: 5000 });
        expect(within(editor).getByRole('heading', { name: doc.name })).toBeInTheDocument();
        expect(navigate).toHaveBeenLastCalledWith('documents', doc.id);
        expect(screen.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true');

        await user.click(within(editor).getByRole('button', { name: 'Library' }));
        const library = await screen.findByTestId('project-library-tab');
        expect(navigate).toHaveBeenLastCalledWith('library', null);
        // The Library's own switch, not the type chips' "All".
        const show = () => screen.getByRole('group', { name: 'Show' });
        expect(within(show()).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
        await user.click(within(show()).getByRole('button', { name: 'Documents' }));
        await user.click(within(library).getByRole('radio', { name: 'List' }));
        await user.click(await screen.findByRole('button', { name: doc.name }));
        await user.click((await screen.findAllByRole('button', { name: `More actions for ${doc.name}` }))[0] as HTMLElement);
        await user.click(screen.getByRole('menuitem', { name: 'Open in editor' }));
        expect(await screen.findByTestId('designed-editor')).toBeInTheDocument();

        await user.click(within(await screen.findByTestId('designed-editor')).getByRole('button', { name: 'Library' }));
        expect(navigate).toHaveBeenLastCalledWith('documents', null);
        await user.click(within(await screen.findByRole('group', { name: 'Show' })).getByRole('button', { name: 'All' }));
        expect(navigate).toHaveBeenLastCalledWith('library', null);
        await user.click(await screen.findByRole('button', { name: file.name }));
        expect(navigate).toHaveBeenLastCalledWith('knowledge', file.id);
        expect(await screen.findByText('Handbook excerpt')).toBeInTheDocument();
        await user.click(within(screen.getByRole('region', { name: 'Text available to AI' })).getByRole('button', { name: 'Close' }));
        expect(navigate).toHaveBeenLastCalledWith('knowledge', null);
        expect(screen.queryByText('Handbook excerpt')).toBeNull();
    });
});
