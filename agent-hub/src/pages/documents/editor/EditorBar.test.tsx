import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import type { StudioDocument } from '../documentQueries';
import SheetBar from '../spreadsheet/SheetBar';
import DesignedToolbar, { type DesignedToolbarProps } from './DesignedToolbar';
import { DocumentPlaceProvider } from './documentPlace';
import { homeOf } from './EditorBar';
import PageToolbar, { type PageToolbarProps } from './PageToolbar';

/**
 * One editor bar for every kind of document (FRONTEND-REDESIGN 5.5): the same
 * five controls in the same order (back, Edit, Share, Download, More) for a
 * page, a template being filled in and a spreadsheet; the home chip and the
 * save state sit between the name and the controls. Edit opens the regular chat
 * with the document beside it; beside a chat there is no AI button at all.
 */

afterEach(() => vi.restoreAllMocks());

const doc = (over: Partial<StudioDocument> = {}) => ({ id: 'd1', name: 'Offerte De Vries BV', docType: 'quote', kind: 'document', userId: 'me', settings: {}, bodyHtml: '', versionId: 'v1', sharing: { audience: 'private' }, ...over }) as StudioDocument;
const save = { state: 'saved', lastSavedAt: null, onRetry: vi.fn(), onResolve: vi.fn() } as unknown as PageToolbarProps['save'];

function pageProps(over: Partial<PageToolbarProps> = {}): PageToolbarProps {
    return {
        doc: doc({ docType: 'page' }), isPanel: false, readOnly: false, live: null, save, side: null, onSide: vi.fn(), canComment: false, downloading: false,
        onLeave: vi.fn(), onRename: vi.fn(), onFind: vi.fn(), onPrint: vi.fn(), onDownload: vi.fn(), currentUserId: 'me', onEdit: vi.fn(), ...over,
    };
}

function designedProps(over: Partial<DesignedToolbarProps> = {}): DesignedToolbarProps {
    return {
        doc: doc(), isPanel: false, readOnly: false, mode: 'editing', onMode: vi.fn(), save,
        presence: { peers: [], people: {}, sectionLabel: () => null } as unknown as DesignedToolbarProps['presence'],
        side: null, onSide: vi.fn(), canComment: true, findOpen: false, onFind: vi.fn(), onShortcuts: vi.fn(),
        downloading: false, onLeave: vi.fn(), onRename: vi.fn(), onToggleHouseStyle: vi.fn(), onPrint: vi.fn(), onDownload: vi.fn(),
        currentUserId: 'me', onEdit: vi.fn(), fillOnly: true, onEditTemplate: vi.fn(), ...over,
    };
}

/**
 * The bar's controls, left to right, the home chip left out. Back is one control in two shapes: the "Documents"
 * crumb on a wide screen and the back arrow on a phone (PageHeader shows one of them); the arrow is left out here
 * and checked by name in the test.
 */
function controls(): string[] {
    const header = screen.getByTestId('page-header');
    return within(header).getAllByRole('button').filter((b) => b.dataset.testid !== 'home-chip' && b.dataset.testid !== 'page-header-back')
        .map((b) => b.getAttribute('aria-label') || b.textContent || '');
}

/** Back, the name (edited where it stands), and the five controls' other four. */
const FIVE = ['Documents', 'Offerte De Vries BV', 'Edit', 'Share', 'Download', 'More'];

describe('the editor bar', () => {
    it('has the same five controls in the same order for a page, a template being filled in and a spreadsheet', () => {
        const wrapper = queryWrapper();
        const page = render(<PageToolbar {...pageProps()} />, { wrapper });
        expect(controls()).toEqual(FIVE);
        expect(screen.getByTestId('page-header-back')).toHaveAccessibleName('Back to Documents');
        page.unmount();
        const fill = render(<DesignedToolbar {...designedProps()} />, { wrapper });
        expect(controls()).toEqual(FIVE);
        fill.unmount();
        render(<SheetBar initial={doc({ docType: 'spreadsheet' })} name="Offerte De Vries BV" isPanel={false} readOnly={false} ready currentUserId="me"
            status={null} onLeave={vi.fn()} onRename={vi.fn()} onEdit={vi.fn()} downloading={false} onDownload={vi.fn()} />, { wrapper });
        expect(controls()).toEqual(FIVE);
    });

    it('Edit opens the chat with the document beside it; beside a chat there is no AI button', async () => {
        const p = pageProps();
        const { unmount } = render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        const edit = screen.getByTestId('editor-edit');
        expect(edit).toHaveAttribute('title', 'Let Bee change something or ask a question about it.');
        await userEvent.click(edit);
        expect(p.onEdit).toHaveBeenCalled();
        unmount();
        render(<PageToolbar {...pageProps({ isPanel: true, onEdit: undefined })} />, { wrapper: queryWrapper() });
        expect(screen.queryByTestId('editor-edit')).toBeNull();
        expect(screen.queryByTestId('editor-ask-bee')).toBeNull();
    });

    it('beside a chat the crumb says where the document lives, like a notebook, and still closes the panel', async () => {
        const p = pageProps({ isPanel: true, onEdit: undefined });
        render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        const crumb = screen.getByRole('button', { name: 'Documents' });
        expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
        await userEvent.click(crumb);
        expect(p.onLeave).toHaveBeenCalled();
    });

    it('shows the name as the title and where the document lives as the home chip', () => {
        render(<DesignedToolbar {...designedProps()} />, { wrapper: queryWrapper() });
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Offerte De Vries BV');
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Private');
    });

    it('keeps the other tools in the Download and three-dot menus, without a Viewing/Editing switch while filling in', async () => {
        const p = designedProps();
        render(<DesignedToolbar {...p} />, { wrapper: queryWrapper() });
        expect(screen.queryByRole('radio', { name: /Editing/ })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Download' }));
        expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Download PDF', 'Print', 'Template file']);
        await userEvent.click(screen.getByRole('menuitem', { name: 'Print' }));
        expect(p.onPrint).toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        const more = screen.getAllByRole('menuitem').map((m) => m.textContent);
        expect(more).toEqual(expect.arrayContaining(['Rename', 'Edit template', 'Stop using the house style', 'Outline', 'Find in document', 'Comments', 'History', 'Keyboard shortcuts', 'Make a copy', 'Move to project…', 'Archive']));
        expect(more).not.toContain('Read without editing');
    });

    it('renames where the name stands, and a reader sees plain text', async () => {
        const p = pageProps();
        const { rerender } = render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'Offerte De Vries BV' }));
        await userEvent.clear(screen.getByRole('textbox', { name: 'Name' }));
        await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Plan C{Enter}');
        expect(p.onRename).toHaveBeenCalledWith('Plan C');
        rerender(<PageToolbar {...p} readOnly />);
        expect(screen.queryByTestId('editable-title')).not.toBeInTheDocument();
    });

    it('goes back to the place the document was opened from, and from elsewhere offers its project', async () => {
        const p = pageProps({ doc: doc({ docType: 'page', projectId: 'p1' }) });
        const { unmount } = render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Open the project' }));
        expect(window.location.pathname).toBe('/app/projects/p1/documents');
        unmount();
        render(<DocumentPlaceProvider value="project"><PageToolbar {...p} /></DocumentPlaceProvider>, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'Library' }));
        expect(p.onLeave).toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.queryByRole('menuitem', { name: 'Open the project' })).not.toBeInTheDocument();
    });

    it('a page downloads as PDF and as Word', async () => {
        const p = pageProps();
        render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'Download' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Download Word' }));
        expect(p.onDownload).toHaveBeenCalledWith('docx');
    });

    it('renames from the three-dot menu', async () => {
        const p = pageProps();
        render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const input = screen.getByTestId('rename-input');
        await userEvent.clear(input);
        await userEvent.type(input, 'Plan B{Enter}');
        expect(p.onRename).toHaveBeenCalledWith('Plan B');
    });

    it('lets only the owner share; for anyone else Share says why it cannot', () => {
        render(<PageToolbar {...pageProps({ currentUserId: 'you' })} />, { wrapper: queryWrapper() });
        expect(screen.getByTestId('document-share')).toBeDisabled();
        expect(screen.getByTestId('document-share')).toHaveAttribute('title', 'Only the owner can change who can open this');
    });

    it('opens the sharing dialog from Share for the owner', async () => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => json(String(input instanceof Request ? input.url : input).endsWith('/principals')
            ? { users: [], groups: [] } : { sharing: { audience: 'private', sharedGroups: [], sharedUserIds: [], organizationId: 'o1' } }));
        render(<PageToolbar {...pageProps()} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByTestId('document-share'));
        expect(await screen.findByRole('dialog', { name: 'Share Offerte De Vries BV' })).toBeInTheDocument();
    });

    it('the home chip opens the one Share dialog: who can open it by name, its audience and its move', async () => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const url = String(input instanceof Request ? input.url : input);
            if (url.endsWith('/principals')) return json({ users: [{ id: 'u-ilse', name: 'Ilse Verbeek' }], groups: [{ id: 'g-tax', name: 'Team Belastingen' }] });
            if (url.endsWith('/sharing')) return json({ sharing: { audience: 'restricted', sharedGroups: ['g-tax'], sharedUserIds: ['u-ilse'], access: 'edit', organizationId: 'o1' } });
            return json({});
        });
        render(<PageToolbar {...pageProps({ doc: doc({ docType: 'page', sharing: { audience: 'restricted' } }) })} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByTestId('home-chip'));
        const share = await screen.findByRole('dialog', { name: 'Share Offerte De Vries BV' });
        expect(await within(share).findByText('2 people and 1 group can open this.')).toBeInTheDocument();
        expect(within(share).getByTestId('share-person-user:u-ilse')).toHaveTextContent('Ilse VerbeekEditor');
        expect(within(share).getByTestId('share-person-group:g-tax')).toHaveTextContent('Team BelastingenEditor');
        await userEvent.click(within(share).getByRole('button', { name: 'Move to project…' }));
        expect(await screen.findByRole('dialog', { name: 'Move "Offerte De Vries BV" to a project' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await userEvent.click(screen.getByTestId('home-chip'));
        await userEvent.click(await screen.findByRole('button', { name: 'Change who can open this…' }));
        expect(await screen.findByRole('combobox', { name: 'Who has access' })).toBeInTheDocument();
    });

    it('in a project, Share opens the same dialog as the home chip, for every reader', async () => {
        const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const url = String(input instanceof Request ? input.url : input);
            if (url.includes('/members')) return json({ ownerId: 'me', members: [], people: { me: { name: 'Mo' } }, groups: {} });
            return json({ id: 'p1', name: 'Launch' });
        });
        render(<PageToolbar {...pageProps({ currentUserId: 'you', doc: doc({ docType: 'page', projectId: 'p1' }) })} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByTestId('document-share'));
        const share = await screen.findByRole('dialog', { name: 'Share Offerte De Vries BV' });
        expect(await within(share).findByText('1 person in Launch can open this.')).toBeInTheDocument();
        expect(within(share).queryByRole('combobox', { name: 'Who has access' })).toBeNull();
    });

    it('shows a reader of somebody else\'s document where it lives, as a label', () => {
        render(<PageToolbar {...pageProps({ currentUserId: 'you', doc: doc({ docType: 'page', sharing: { audience: 'organisation' } }) })} />, { wrapper: queryWrapper() });
        const chip = screen.getByTestId('home-chip');
        expect(chip).toHaveTextContent('Whole organisation');
        expect(chip.tagName).toBe('SPAN');
    });

    it('lists Bee\'s open suggestions of a page in the three-dot menu', async () => {
        const p = pageProps({ openSuggestions: 3 });
        render(<PageToolbar {...p} />, { wrapper: queryWrapper() });
        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Suggestions (3)' }));
        expect(p.onSide).toHaveBeenCalledWith('suggestions');
    });
});

describe('homeOf', () => {
    it('says where a document lives', () => {
        expect(homeOf({ projectId: 'p1' }, 'In a project')).toEqual({ kind: 'project', projectName: 'In a project' });
        expect(homeOf({ sharing: { audience: 'organisation' } }, '')).toEqual({ kind: 'organisation' });
        expect(homeOf({ sharing: { audience: 'restricted', sharedUserIds: ['a', 'b'], sharedGroups: ['g'] } }, '')).toEqual({ kind: 'people', count: 3 });
        expect(homeOf({}, '')).toEqual({ kind: 'private' });
    });
});
