import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '../../test/queryWrapper';
import { announceMoved } from './documentEvents';

/**
 * The designed-document editor as a person meets it: always editable for an
 * editor, read-only for a viewer, saved as typed and said so calmly, the
 * assistant's edit merged with what was being typed (it used to end in an
 * error), two people in the same part resolved by "compare and choose", and
 * "Anna is also editing Pricing" when somebody else is in the same section.
 *
 * The frame is replaced by a fake that reports what the real bridge would;
 * the bridge itself is tested in server/services/documentEditBridge.test.js.
 */

const { api, canvas } = vi.hoisted(() => ({
    api: {
        getDocumentView: vi.fn(), getDocument: vi.fn(), updateDocument: vi.fn(), downloadPdf: vi.fn(), downloadPptx: vi.fn(),
        fetchRendered: vi.fn(), fetchPreviewHtml: vi.fn(), previewDeckDraft: vi.fn(), postPresence: vi.fn(), createDocument: vi.fn(),
        documentRequest: vi.fn(), getHouseStyle: vi.fn(),
    },
    canvas: { flush: vi.fn(), patchSections: vi.fn(), setDraft: vi.fn(), goto: vi.fn() },
}));
vi.mock('./documentsApi', () => api);
vi.mock('./DocumentCanvas', async () => {
    const R = await import('react');
    type P = { editing: boolean; peers?: unknown[]; onDirty: (h: string) => void; onCaret?: (s: string | null) => void; onOutline?: (i: unknown[]) => void };
    const Fake = R.forwardRef<unknown, P>((props, ref) => {
        R.useImperativeHandle(ref, () => ({
            flush: canvas.flush, invalidate() {}, insert() {}, section() {}, setDraft: canvas.setDraft, goto: canvas.goto,
            scrollTo() {}, find() {}, patchSections: canvas.patchSections, setAnchors() {}, reveal() {},
        }));
        return (
            <div data-testid="fake-canvas" data-editing={String(props.editing)} data-peers={JSON.stringify(props.peers || [])}>
                <button type="button" onClick={() => props.onDirty('<p>edited</p>')}>type in the frame</button>
                <button type="button" onClick={() => props.onCaret?.('pricing')}>caret into pricing</button>
                <button type="button" onClick={() => props.onOutline?.([{ index: 0, level: 2, text: 'Pricing', sectionId: 'pricing' }])}>report outline</button>
            </div>
        );
    });
    return { default: Fake };
});
vi.mock('./PageEditor', () => ({ default: ({ initial }: { initial: { name: string } }) => <div data-testid="page-editor-stub">page {initial.name}</div> }));
vi.mock('../../components/versions/VersionHistoryPanel', () => ({ default: () => <div data-testid="history-stub" /> }));
vi.mock('../../components/comments/CommentsPanel', () => ({ default: () => <div data-testid="comments-stub" /> }));

const { default: DocumentEditor } = await import('./DocumentEditor');
const { default: DesignedEditor } = await import('./editor/DesignedEditor');

const DOC = { id: 'd1', userId: 'me', name: 'Offer', docType: 'report', bodyHtml: '<p>a</p>', css: '', settings: {}, versionId: 'v1', editable: true, projectId: null as string | null };
const ME = { id: 'me', name: 'Me' };

function open(doc: Partial<typeof DOC> & { projectRole?: string; sharing?: { audience?: string; access?: string } } = {}, props: Record<string, unknown> = {}) {
    api.getDocumentView.mockResolvedValue({ document: { ...DOC, ...doc }, people: {} });
    return render(withQueryClient(<DocumentEditor documentId="d1" onBack={vi.fn()} currentUser={ME} {...props} />));
}

beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    for (const fn of Object.values(api)) fn.mockReset();
    for (const fn of Object.values(canvas)) fn.mockReset();
    canvas.flush.mockResolvedValue(undefined);
    canvas.patchSections.mockResolvedValue({ applied: [], missing: [] });
    api.updateDocument.mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({ ...DOC, ...patch, versionId: 'v2' }));
    api.getDocument.mockResolvedValue({ ...DOC, versionId: 'v2' });
    api.postPresence.mockResolvedValue({ peers: [], people: {}, ttlMs: 45000 });
    sessionStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
/** Choose an item from one of the editor bar's two menus ('Download' or 'More'). */
async function choose(u: ReturnType<typeof user>, menu: 'Download' | 'More', item: string | RegExp) {
    await u.click(await screen.findByRole('button', { name: menu }));
    await u.click(await screen.findByRole('menuitem', { name: item }));
}
const BACK = 'Documents';

describe('DocumentEditor: opening', () => {
    it('opens a designed document ready to type for an editor', async () => {
        open();
        const frame = await screen.findByTestId('fake-canvas');
        expect(frame).toHaveAttribute('data-editing', 'true');
        await user().click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: 'Read without editing' })).toBeInTheDocument();
    });

    it('opens it read-only for a project viewer, and says why', async () => {
        open({ editable: false, projectId: 'p1', projectRole: 'viewer' });
        expect(await screen.findByTestId('fake-canvas')).toHaveAttribute('data-editing', 'false');
        expect(screen.getByTestId('document-read-only')).toHaveTextContent('Only its owner and the project\'s editors can change it');
        await user().click(screen.getByRole('button', { name: 'More' }));
        expect(screen.queryByRole('menuitem', { name: 'Edit the text' })).not.toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Rename' })).not.toBeInTheDocument();
    });

    it('tells "not found" from "could not load"', async () => {
        api.getDocumentView.mockRejectedValueOnce(Object.assign(new Error('nope'), { status: 404 }));
        const { unmount } = render(withQueryClient(<DocumentEditor documentId="d1" onBack={vi.fn()} currentUser={ME} />));
        expect(await screen.findByText('Document not found.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
        unmount();
        api.getDocumentView.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 })).mockResolvedValueOnce({ document: DOC, people: {} });
        render(withQueryClient(<DocumentEditor documentId="d1" onBack={vi.fn()} currentUser={ME} />));
        expect(await screen.findByRole('alert')).toHaveTextContent('The document could not be loaded.');
        await user().click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByTestId('fake-canvas')).toBeInTheDocument();
    });

    it('hands a page to the page editor', async () => {
        open({ docType: 'page', name: 'Minutes' });
        expect(await screen.findByTestId('page-editor-stub')).toHaveTextContent('page Minutes');
    });
});

describe('DocumentEditor: moved into or out of a project', () => {
    it('reads the open document again, so what it says about its home and who may change it is today\'s', async () => {
        open();
        await screen.findByTestId('fake-canvas');
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Private');
        api.getDocumentView.mockResolvedValue({ document: { ...DOC, projectId: 'p1' }, people: {} });
        await act(async () => { announceMoved('other'); });
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Private');
        await act(async () => { announceMoved('d1'); });
        await waitFor(() => expect(screen.getByTestId('home-chip')).toHaveTextContent('In a project'));
    });
});

describe('DocumentEditor: saving', () => {
    it('says "Unsaved changes" while typing and saves once, merged, after the pause', async () => {
        open();
        await user().click(await screen.findByRole('button', { name: 'type in the frame' }));
        expect(screen.getByTestId('document-save-state')).toHaveTextContent('Unsaved changes');
        expect(api.updateDocument).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
        expect(api.updateDocument).toHaveBeenCalledWith('d1', { bodyHtml: '<p>edited</p>', expectedVersionId: 'v1', merge: true });
        await waitFor(() => expect(screen.getByTestId('document-save-state')).toHaveTextContent(/Saved/));
    });

    it('an assistant edit while typing: the typing is saved merged with it, then the result is shown', async () => {
        open();
        await user().click(await screen.findByRole('button', { name: 'type in the frame' }));
        await act(async () => { window.dispatchEvent(new CustomEvent('beeflow:document-updated', { detail: { documentId: 'd1' } })); });
        await waitFor(() => expect(api.getDocument).toHaveBeenCalled());
        expect(api.updateDocument).toHaveBeenCalledWith('d1', expect.objectContaining({ bodyHtml: '<p>edited</p>', merge: true }));
        expect(api.updateDocument.mock.invocationCallOrder[0]).toBeLessThan(api.getDocument.mock.invocationCallOrder[0]);
        expect(screen.queryByTestId('document-error')).not.toBeInTheDocument();
    });

    it('an update meant for another document is ignored', async () => {
        open();
        await screen.findByTestId('fake-canvas');
        await act(async () => { window.dispatchEvent(new CustomEvent('beeflow:document-updated', { detail: { documentId: 'other' } })); });
        expect(api.getDocument).not.toHaveBeenCalled();
    });

    it('two people in the same part: nothing lost, "compare and choose", saved on the newest revision', async () => {
        const parts = [{ kind: 'conflict', key: 'pricing/0', label: 'Pricing', base: '<p>b</p>', mine: '<p>edited</p>', theirs: '<p>their price</p>' }];
        api.updateDocument.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409, code: 'document_conflict', conflict: { currentVersionId: 'v5', parts } }));
        open();
        const u = user();
        await u.click(await screen.findByRole('button', { name: 'type in the frame' }));
        await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
        expect(await screen.findByTestId('document-conflict')).toHaveTextContent('Nothing is lost');
        await u.click(within(screen.getByTestId('document-conflict')).getByRole('button', { name: 'Compare and choose' }));
        const dialog = await screen.findByRole('dialog', { name: 'Compare and choose' });
        expect(within(dialog).getByText('their price')).toBeInTheDocument();
        await u.click(within(dialog).getByRole('radio', { name: /Saved meanwhile/ }));
        await u.click(within(dialog).getByTestId('conflict-save'));
        await waitFor(() => expect(api.updateDocument).toHaveBeenLastCalledWith('d1', { bodyHtml: '<p>their price</p>', expectedVersionId: 'v5', merge: true }));
        await waitFor(() => expect(screen.queryByTestId('document-conflict')).not.toBeInTheDocument());
    });

    it('downloads the PDF only after what was typed is saved', async () => {
        api.downloadPdf.mockResolvedValue({ degraded: false });
        open();
        const u = user();
        await u.click(await screen.findByRole('button', { name: 'type in the frame' }));
        await choose(u, 'Download', 'Download PDF');
        await waitFor(() => expect(api.downloadPdf).toHaveBeenCalled());
        expect(canvas.flush).toHaveBeenCalled();
        expect(api.updateDocument.mock.invocationCallOrder[0]).toBeLessThan(api.downloadPdf.mock.invocationCallOrder[0]);
    });

    it('a render failure is said, not swallowed', async () => {
        api.downloadPdf.mockRejectedValue(new Error('Styled PDF rendering is unavailable.'));
        open();
        await choose(user(), 'Download', 'Download PDF');
        expect(await screen.findByTestId('document-error')).toHaveTextContent('Styled PDF rendering is unavailable.');
    });

    it('turning the house style off merges into the settings instead of replacing them', async () => {
        open({ settings: { design: { preset: 'formal' } } as never });
        await choose(user(), 'More', 'Stop using the house style');
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('d1', { settings: { design: { preset: 'formal' }, houseStyle: false }, expectedVersionId: 'v1' }));
    });

    it('offers the house style back once it is off', async () => {
        open({ settings: { houseStyle: false } as never });
        await user().click(await screen.findByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: 'Use the house style' })).toBeInTheDocument();
    });
});

describe('DocumentEditor: somebody else in the same section', () => {
    it('shows who is here and says so, calmly, when they are in the section being typed in', async () => {
        api.postPresence.mockResolvedValue({ peers: [{ userId: 'anna', clientId: 'c-anna', sectionId: 'pricing', state: 'editing' }], people: { anna: { name: 'Anna de Vries' } }, ttlMs: 45000 });
        open({ projectId: 'p1' });
        const u = user();
        await u.click(await screen.findByRole('button', { name: 'report outline' }));
        const avatars = await screen.findByTestId('document-presence');
        expect(within(avatars).getByText('Anna de Vries is editing Pricing')).toBeInTheDocument();
        expect(JSON.parse(screen.getByTestId('fake-canvas').getAttribute('data-peers') || '[]')).toEqual([
            expect.objectContaining({ sectionId: 'pricing', label: 'Anna de Vries is editing' }),
        ]);
        expect(screen.queryByTestId('document-soft-lock')).not.toBeInTheDocument();
        await u.click(screen.getByRole('button', { name: 'caret into pricing' }));
        expect(await screen.findByTestId('document-soft-lock')).toHaveTextContent('Anna de Vries is also editing Pricing');
    });

    it('a private document asks nobody who else is here', async () => {
        open();
        await screen.findByTestId('fake-canvas');
        expect(api.postPresence).not.toHaveBeenCalled();
    });

    it('a document shared with colleagues outside a project says who else is here', async () => {
        api.postPresence.mockResolvedValue({ peers: [], people: {}, ttlMs: 45000 });
        open({ sharing: { audience: 'organisation', access: 'edit' } });
        await screen.findByTestId('fake-canvas');
        await vi.waitFor(() => expect(api.postPresence).toHaveBeenCalled());
    });
});

describe('DocumentEditor: panels and keys', () => {
    it('opens the history, and comments only for a document in a project', async () => {
        open({ projectId: 'p1' });
        const u = user();
        await choose(u, 'More', 'History');
        expect(screen.getByTestId('history-stub')).toBeInTheDocument();
        await choose(u, 'More', 'Comments');
        expect(screen.getByTestId('comments-stub')).toBeInTheDocument();
    });

    it('Ctrl+Shift+H opens the history and Ctrl+/ lists the shortcuts', async () => {
        open();
        await screen.findByTestId('fake-canvas');
        const u = user();
        await u.keyboard('{Control>}{Shift>}H{/Shift}{/Control}');
        expect(screen.getByTestId('history-stub')).toBeInTheDocument();
        await u.keyboard('{Control>}/{/Control}');
        expect(await screen.findByTestId('document-shortcuts')).toBeInTheDocument();
    });
});

/** The outline as text: the slides form is what opens first. */
async function outlineText(u: ReturnType<typeof user>) {
    await u.click(await screen.findByRole('radio', { name: 'Text' }));
    return screen.findByTestId('deck-outline');
}

describe('DocumentEditor: a presentation', () => {
    it('opens a blank one straight into its outline; typing redraws the slides as a draft and saves the outline', async () => {
        api.previewDeckDraft.mockResolvedValue('<html>slides</html>');
        open({ docType: 'presentation', bodyHtml: '' });
        const u = user();
        const outline = await outlineText(u);
        await u.type(outline, '# Kick-off');
        await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
        await waitFor(() => expect(canvas.setDraft).toHaveBeenCalledWith('<html>slides</html>'));
        expect(api.previewDeckDraft).toHaveBeenLastCalledWith('d1', { bodyHtml: '# Kick-off' }, expect.anything());
        expect(api.updateDocument).toHaveBeenLastCalledWith('d1', expect.objectContaining({ bodyHtml: '# Kick-off' }));
    });

    it('is written slide by slide, saved as the same outline, shows the slide at hand and takes its title as its name', async () => {
        api.previewDeckDraft.mockResolvedValue('<html>slides</html>');
        const deck = { ...DOC, name: 'Untitled presentation', docType: 'presentation', bodyHtml: '' };
        api.getDocument.mockResolvedValue(deck);
        api.updateDocument.mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({ ...deck, ...patch, versionId: 'v2' }));
        open({ docType: 'presentation', bodyHtml: '', name: 'Untitled presentation' });
        const u = user();
        await u.type(await screen.findByLabelText('Title of the presentation'), 'Kick-off');
        await u.click(screen.getByRole('button', { name: 'Add slide' }));
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('d1', expect.objectContaining({ name: 'Kick-off' })));
        await u.type(screen.getByLabelText('Title of slide 1'), 'Why{Enter}');
        await u.keyboard('Faster{Enter}Cheaper');
        await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
        expect(api.updateDocument).toHaveBeenLastCalledWith('d1', expect.objectContaining({ bodyHtml: '# Kick-off\n\n## Why\n- Faster\n- Cheaper\n' }));
        expect(canvas.goto).toHaveBeenLastCalledWith(1);
        await u.click(screen.getByRole('radio', { name: 'Text' }));
        expect(await screen.findByTestId('deck-outline')).toHaveValue('# Kick-off\n\n## Why\n- Faster\n- Cheaper\n');
    });

    it('shows the words of a slide without their marks, and keeps the marks when they are edited', async () => {
        const deck = { ...DOC, docType: 'presentation', bodyHtml: '# Plan\n\n## Why\n- **Faster**: ten days\n' };
        api.getDocument.mockResolvedValue(deck);
        api.previewDeckDraft.mockResolvedValue('<html>slides</html>');
        open({ docType: 'presentation', bodyHtml: deck.bodyHtml });
        const u = user();
        await u.click(await screen.findByRole('button', { name: 'Edit slides' }));
        await u.click(await screen.findByRole('radio', { name: 'Slides' }));
        const point = await screen.findByLabelText('Slide 1, point 1');
        expect(point).toHaveValue('Faster: ten days');
        await u.type(point, '!');
        await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
        expect(api.updateDocument).toHaveBeenLastCalledWith('d1', expect.objectContaining({ bodyHtml: '# Plan\n\n## Why\n- **Faster**: ten days!\n' }));
    });

    it('moving the caret in the outline shows its slide', async () => {
        open({ docType: 'presentation', bodyHtml: '' });
        const u = user();
        const outline = await outlineText(u);
        await u.type(outline, '# Deck{Enter}## One{Enter}## Two');
        expect(canvas.goto).toHaveBeenLastCalledWith(2);
    });

    it('offers PowerPoint and the PDF, and hides find and the outline panel', async () => {
        api.downloadPptx.mockResolvedValue({ degraded: false });
        open({ docType: 'presentation', bodyHtml: '# Deck\n## One' });
        const u = user();
        await choose(u, 'Download', 'Download PowerPoint');
        await waitFor(() => expect(api.downloadPptx).toHaveBeenCalledWith('d1', 'Offer', 'v1'));
        expect(canvas.flush).not.toHaveBeenCalled();
        await u.click(screen.getByRole('button', { name: 'Download' }));
        expect(screen.getByRole('menuitem', { name: 'Download PDF' })).toBeInTheDocument();
        await u.keyboard('{Escape}');
        await u.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitem', { name: 'Edit the outline' })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Outline' })).not.toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Find in document' })).not.toBeInTheDocument();
    });
});

/**
 * The designed editor rendered on its own, where it used to go wrong: a
 * reviewed proposal saved over newer work, Back that did nothing after a
 * failed save, a rename that looked done but was not, a deck preview stuck on
 * an old outline, a download refused for missing values without a way to fill
 * them in, and one read-only sentence for every reason a reader cannot edit.
 * Same module fakes as above.
 */
const BASE = { id: 'd1', userId: 'me', name: 'Offer', docType: 'report', bodyHtml: '<p>a</p>', css: '', settings: {}, versionId: 'v1', editable: true, deletable: true, projectId: null };

function show(doc: Record<string, unknown> = {}, onBack = vi.fn()) {
    render(withQueryClient(<DesignedEditor initial={{ ...BASE, ...doc } as never} people={{}} variant="page" currentUser={{ id: 'me' }} onBack={onBack} />));
    return onBack;
}
const conflict = () => Object.assign(new Error('This document changed while you were editing.'), { status: 409, code: 'document_conflict' });

describe('DesignedEditor', () => {
    beforeEach(() => {
        api.updateDocument.mockImplementation(async (_id: string, patch: Record<string, unknown>) => ({ ...BASE, ...patch, versionId: 'v2' }));
        api.getDocument.mockResolvedValue({ ...BASE });
        api.documentRequest.mockResolvedValue({ documents: [], updates: [] });
        api.getHouseStyle.mockResolvedValue({ style: {}, deck: null });
    });

    describe('a document made from a template', () => {
        const FIELDS = { contract: { parameters: [{ key: 'client', type: 'text', label: 'Client name', required: true }] } };
        const TEMPLATED = { kind: 'document', settings: FIELDS };
        const fillTab = () => screen.getByRole('button', { name: 'Fill in & preview' });
        // The form and the preview read through the API client: answer its requests.
        const answer = (url: string) => (url.includes('/values/preview')
            ? { html: '<html><body><p>[Client name]</p></body></html>', gaps: ['client'] }
            : { document: { ...BASE, ...TEMPLATED, contract: FIELDS.contract } });
        let fetched: { mockRestore: () => void };
        beforeEach(() => {
            fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => new Response(
                JSON.stringify(answer(input instanceof Request ? input.url : String(input))), { status: 200, headers: { 'content-type': 'application/json' } },
            ));
        });
        afterEach(() => fetched.mockRestore());

        it('opens on its values: the form, and the document with them where the sheet is', async () => {
            show(TEMPLATED);
            // While filling in, "Fill in & preview" is the panel's steps, not a tab row repeating it.
            expect(screen.queryByRole('button', { name: 'Fill in & preview' })).not.toBeInTheDocument();
            expect(await screen.findByTestId('template-fill-card')).toBeInTheDocument();
            expect(screen.getByTestId('document-filled-view')).toBeInTheDocument();
            expect(await screen.findByTestId('filled-preview-caption')).toHaveTextContent('1 field that is still needed is shown as [its name].');
            // The sheet stays as it is underneath, out of reach while it is covered, and is back with one click.
            expect(screen.getByTestId('fake-canvas').parentElement).toHaveAttribute('inert');
            await user().click(screen.getByTestId('document-filled-view-close'));
            await waitFor(() => expect(screen.queryByTestId('document-filled-view')).not.toBeInTheDocument());
            expect(fillTab()).toHaveAttribute('aria-pressed', 'false');
            expect(screen.getByTestId('fake-canvas').parentElement).not.toHaveAttribute('inert');
        });

        it('shows its person the form only, with the template\'s own tools behind "Edit template"', async () => {
            show(TEMPLATED);
            expect(await screen.findByTestId('template-fill-card')).toBeInTheDocument();
            for (const name of ['Parameters', 'Sections', 'Design', 'AI assistant', 'Save changes', 'Validate & preview']) {
                expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
            }
            const u = user();
            await choose(u, 'More', 'Edit template');
            expect(screen.getByRole('button', { name: 'Parameters' })).toBeInTheDocument();
            await u.click(screen.getByRole('button', { name: 'More' }));
            expect(screen.queryByRole('menuitem', { name: 'Edit template' })).not.toBeInTheDocument();
        });

        it('opens on the sheet beside a chat, and for a document without fields or a template', () => {
            const sheetFirst = (doc: Record<string, unknown>, variant: 'page' | 'panel' = 'page') => {
                const view = render(withQueryClient(<DesignedEditor initial={{ ...BASE, ...doc } as never} people={{}} variant={variant} currentUser={{ id: 'me' }} />));
                expect(fillTab()).toHaveAttribute('aria-pressed', 'false');
                expect(screen.queryByTestId('document-filled-view')).not.toBeInTheDocument();
                view.unmount();
            };
            sheetFirst(TEMPLATED, 'panel');
            sheetFirst({ kind: 'document', settings: {} });
            sheetFirst({ kind: 'template', settings: FIELDS });
        });
    });

    describe('a reviewed proposal', () => {
        it('is saved on the revision it was made from, and a newer save refuses it plainly', async () => {
            api.documentRequest.mockResolvedValue({ explanation: 'Serif', expectedVersionId: 'v0', patch: { settings: { design: { font: 'serif' } } }, html: '<p>x</p>' });
            api.updateDocument.mockRejectedValueOnce(conflict());
            show();
            const u = user();
            await u.click(screen.getByRole('button', { name: 'Design' }));
            await u.click(await screen.findByText('Preview design changes'));
            await u.click(await screen.findByText('Apply reviewed changes'));
            await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('d1', expect.objectContaining({ expectedVersionId: 'v0' })));
            expect(await screen.findByTestId('document-error')).toHaveTextContent('Nothing was applied');
        });
    });

    describe('leaving after a failed save', () => {
        it('asks: leave without saving, or stay', async () => {
            api.updateDocument.mockRejectedValue(Object.assign(new Error('Offline'), { status: 503 }));
            const onBack = show();
            const u = user();
            await u.click(screen.getByRole('button', { name: 'type in the frame' }));
            await u.click(screen.getByRole('button', { name: BACK }));
            const dialog = await screen.findByRole('dialog');
            expect(dialog).toHaveTextContent('Offline');
            await u.click(within(dialog).getByRole('button', { name: 'Stay' }));
            expect(onBack).not.toHaveBeenCalled();
            await u.click(screen.getByRole('button', { name: BACK }));
            await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave without saving' }));
            expect(onBack).toHaveBeenCalledTimes(1);
        });

        it('leaves straight away when everything saved', async () => {
            const onBack = show();
            await user().click(screen.getByRole('button', { name: BACK }));
            await waitFor(() => expect(onBack).toHaveBeenCalled());
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
    });

    describe('rename', () => {
        it('sends only the name, on the newest revision', async () => {
            api.getDocument.mockResolvedValue({ ...BASE, versionId: 'v3' });
            show();
            const u = user();
            await choose(u, 'More', 'Rename');
            const name = screen.getByTestId('rename-input');
            await u.clear(name);
            await u.type(name, 'Quote{Enter}');
            await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('d1', { name: 'Quote', expectedVersionId: 'v3' }));
        });

        it('a refused rename puts the saved name back and says why', async () => {
            api.updateDocument.mockRejectedValueOnce(conflict());
            show();
            const u = user();
            await choose(u, 'More', 'Rename');
            const name = screen.getByTestId('rename-input');
            await u.clear(name);
            await u.type(name, 'Quote{Enter}');
            expect(await screen.findByTestId('document-error')).toHaveTextContent('Rename failed: the document changed meanwhile. Try again.');
            expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Offer');
        });
    });

    describe('a presentation', () => {
        it('drops a pending outline preview once the stored deck changed', async () => {
            api.previewDeckDraft.mockResolvedValue('<html>old</html>');
            show({ docType: 'presentation', bodyHtml: '' });
            const u = user();
            await u.type(await outlineText(u), '# Old');
            await act(async () => { window.dispatchEvent(new CustomEvent('beeflow:document-updated', { detail: { documentId: 'd1' } })); });
            await waitFor(() => expect(api.getDocument).toHaveBeenCalled());
            await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
            expect(canvas.setDraft).not.toHaveBeenCalled();
        });

        it('has no "Insert into document" for its values', async () => {
            show({ docType: 'presentation', bodyHtml: '# Deck', settings: { contract: { parameters: [{ key: 'client', type: 'text' }] } } });
            await user().click(screen.getByRole('button', { name: 'Parameters' }));
            expect(await screen.findByLabelText('Parameter key')).toBeInTheDocument();
            expect(screen.queryByText('Insert into document')).not.toBeInTheDocument();
        });
    });

    describe('a download that needs values', () => {
        it('says what is missing and opens the place to fill it in', async () => {
            api.downloadPdf.mockRejectedValue(Object.assign(new Error('Customer name is required'), { status: 422, code: 'document_validation_failed' }));
            show();
            const u = user();
            await choose(u, 'Download', 'Download PDF');
            const notice = await screen.findByTestId('document-input-needed');
            expect(notice).toHaveTextContent('Customer name is required');
            await u.click(within(notice).getByRole('button', { name: 'Fill in & preview' }));
            expect(screen.getByRole('button', { name: 'Fill in & preview', pressed: true })).toBeInTheDocument();
        });
    });

    describe('why it is read-only', () => {
        it.each([
            [{ projectId: 'p1', projectRole: 'viewer' }, 'project\'s editors'],
            [{ sharingRole: 'viewer', sharing: { audience: 'restricted', access: 'view' } }, 'shared with you to read'],
            [{ managed: { solutionId: 's1' } }, 'Solution'],
        ])('%o', (extra, text) => {
            show({ editable: false, deletable: false, ...extra });
            expect(screen.getByTestId('document-read-only')).toHaveTextContent(text);
        });
    });
});
