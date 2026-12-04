import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { AuthedUser } from '@/AuthedApp.types';
import { takeComposerHandoff } from '@/components/chat/composerHandoff';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import type { LibraryListProps } from '../library/LibraryList';
import TemplatesByOutput, { openNewTemplate } from './TemplatesByOutput';

/**
 * The Templates tab in the look of Documents: the same toolbar (search, sort, list or grid), a chip per output with
 * its glyph and count and one for the text blocks, rows and cards with a picture, the built-ins under one quiet
 * heading. A click shows a template read-only on the right, with one action, "Make a document": a copy of a library
 * template or a document from a built-in one, handed to Documents; the form of a Word template. Editing the template
 * itself is in the menu and says so.
 */

const ROWS = [
    { id: 'quote', name: 'Office quote', userId: 'me', docType: 'quote', kind: 'template', description: 'For new clients', updatedAt: '2026-12-02T10:00:00Z' },
    { id: 'deck', name: 'Client evening', userId: 'anna', docType: 'presentation', kind: 'template', visibility: 'team' },
];
const STARTERS = [
    {
        id: 'invoice', name: 'Invoice', docType: 'invoice', bodyHtml: '<h1>Invoice</h1><h2>{{customer.name}}</h2>',
        settings: { contract: { parameters: [{ key: 'customer.name', label: 'Customer name' }, { key: 'date', label: 'Document date' }, { key: 'lines', label: 'Line items' }] } },
    },
    { id: 'deck-pitch', name: 'Pitch deck', docType: 'presentation', bodyHtml: '# {{title}}\n\n## The challenge\n- …\n\n## Next steps\n- …\n', settings: { contract: { parameters: [{ key: 'title', label: 'Presentation title' }] } } },
];
const WORD = {
    id: 'w1', name: 'Engagement letter', fileName: 'engagement.docx', storageKey: 'users/me/templates/engagement.docx', updatedAt: '2026-12-01T10:00:00Z',
    fields: [
        { kind: 'text', key: 'client', help: 'The client\'s legal name' },
        { kind: 'list', key: 'lines', help: '', columns: [{ key: 'what', help: '' }] },
        { kind: 'yesno', key: 'discount', help: '' },
    ],
};

let words: unknown[] = [WORD];
let calls: RecordedCall[] = [];
let filledBody: unknown = null;

beforeEach(() => {
    words = [WORD];
    filledBody = null;
    window.history.replaceState(null, '', '/app/documents?tab=templates');
    calls = stubRecordingFetch((call) => {
        if (call.url.includes('/api/studio-documents/starters')) return jsonResponse({ starters: STARTERS });
        if (call.url.endsWith('/api/templates')) return jsonResponse({ templates: words });
        if (call.url.includes('/api/studio-documents/templates')) return jsonResponse({ templates: [{ id: 'quote', parameters: [{ key: 'customer.name', label: 'Customer name' }] }] });
        if (call.url.includes('/api/studio-documents/quote/preview')) return new Response('<html><body><h1>Offer for {{customer.name}}</h1><p>{{title}}</p></body></html>', { headers: { 'content-type': 'text/html' } });
        if (call.url.endsWith('/api/studio-documents/quote/duplicate')) return jsonResponse({ document: { id: 'copy-1', name: 'Office quote', docType: 'quote' } });
        if (call.url.endsWith('/api/templates/w1/fill')) {
            filledBody = call.body;
            return new Response(new Uint8Array([80, 75, 3, 4]), { headers: { 'content-disposition': 'attachment; filename="engagement_filled.docx"' } });
        }
        if (call.method === 'POST' && call.url.endsWith('/api/studio-documents')) {
            const body = call.body as { name?: string; docType?: string };
            return jsonResponse({ document: { id: 'new-1', name: body.name ?? 'Untitled', docType: body.docType ?? 'invoice' } });
        }
        if (call.url.includes('/api/studio-documents?') && call.url.includes('kind=section')) return jsonResponse({ documents: [], total: 4 });
        return jsonResponse({}, 404);
    });
});
afterEach(() => { vi.unstubAllGlobals(); });

function listProps(over: Partial<LibraryListProps> = {}): LibraryListProps {
    return {
        rows: ROWS, people: { anna: { name: 'Anna' } }, currentUserId: 'me', status: 'ok', refreshing: false, archivedView: false, filtered: false,
        selection: [], onSelect: vi.fn(), onOpen: vi.fn(), onDuplicate: vi.fn(), onArchive: vi.fn(), onUnarchive: vi.fn(), onRetry: vi.fn(), onCreate: vi.fn(), busyId: null,
        onRename: vi.fn(),
        ...over,
    };
}

interface TabOptions { wordOff?: boolean; beta?: boolean; query?: string; kind?: 'template' | 'section' }

function renderTab(list = listProps(), { wordOff = false, beta = true, query = '', kind = 'template' }: TabOptions = {}) {
    const user = { id: 'me', betaFeatures: beta ? ['templates'] : [], featureFlags: wordOff ? { templates: false } : {} } as unknown as AuthedUser;
    const props = { onMade: vi.fn(), onKind: vi.fn(), onQuery: vi.fn(), onSort: vi.fn() };
    render(withQueryClient(
        <SessionProvider user={user}>
            <TemplatesByOutput kind={kind} list={list} locale="en" query={query} sort="updated" textBlocks={(layout) => <div data-testid="text-blocks-stub">{layout}</div>} {...props} />
        </SessionProvider>,
    ));
    return { list, ...props };
}

/** The rows, as on the Documents tab: the list instead of the cards. */
async function asList(u: ReturnType<typeof userEvent.setup>) {
    await u.click(screen.getByRole('radio', { name: 'List' }));
}

const chips = () => screen.getByRole('radiogroup', { name: 'Type' });

/** The button on a template's name (cut in the middle, so its whole name is its title). */
const nameButton = async (name: string, within$: HTMLElement = document.body) => (await within(within$).findAllByTitle(name)).find((el) => el.tagName === 'BUTTON') as HTMLElement;

/** Show one template on the right: a click on its name. */
async function openTemplate(u: ReturnType<typeof userEvent.setup>, name: string) {
    await u.click(await nameButton(name));
    return screen.findByTestId('side-file-panel');
}

describe('the Templates tab in the look of Documents', () => {
    it('has the Documents toolbar: the same search field, a sort menu and list or grid; no Filter button', async () => {
        const { onQuery, onSort } = renderTab();
        const u = userEvent.setup();
        await screen.findByTestId('template-card-quote');
        await u.type(screen.getByRole('searchbox', { name: 'Search names and text' }), 'q');
        expect(onQuery).toHaveBeenCalledWith('q');
        expect(screen.getByRole('radiogroup', { name: 'Show as' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
        await u.click(screen.getAllByRole('button', { name: 'Sort' })[0] as HTMLElement);
        expect(screen.queryByRole('menuitemradio', { name: 'Created' })).toBeNull();
        await u.click(screen.getByRole('menuitemradio', { name: 'Name' }));
        expect(onSort).toHaveBeenCalledWith('name');
    });

    it('has a chip per output with its glyph and count, and the text blocks as a chip of their own', async () => {
        const { onKind } = renderTab();
        const u = userEvent.setup();
        await screen.findByTestId('template-card-word:w1');
        const group = chips();
        await waitFor(() => expect(within(group).getByRole('radio', { name: /^All/ })).toHaveTextContent('5'));
        expect(within(group).getByRole('radio', { name: /^PDF/ })).toHaveTextContent('2');
        expect(within(group).getByRole('radio', { name: /^Word/ })).toHaveTextContent('1');
        expect(within(group).getByRole('radio', { name: /^PowerPoint/ })).toHaveTextContent('2');
        expect(within(group).getByRole('radio', { name: /^PDF/ }).querySelector('[data-file-kind="pdf"]')).not.toBeNull();
        await waitFor(() => expect(within(group).getByRole('radio', { name: /^Text blocks/ })).toHaveTextContent('4'));
        // "Templates" is the page's tab; inside it no second "Templates".
        expect(within(group).queryByRole('radio', { name: /^Templates/ })).toBeNull();
        await u.click(within(group).getByRole('radio', { name: /^PowerPoint/ }));
        expect(screen.queryByTestId('template-card-quote')).toBeNull();
        expect(screen.getByTestId('template-card-deck')).toBeInTheDocument();
        expect(screen.getByTestId('template-card-builtin:deck-pitch')).toBeInTheDocument();
        await u.click(within(group).getByRole('radio', { name: /^Text blocks/ }));
        expect(onKind).toHaveBeenCalledWith('section');
    });

    it('the text blocks keep the toolbar and the chips, the text-blocks chip chosen, in the layout chosen here', async () => {
        const { onKind } = renderTab(listProps({ rows: [] }), { kind: 'section' });
        const u = userEvent.setup();
        expect(screen.getByTestId('text-blocks-stub')).toHaveTextContent('grid');
        expect(within(chips()).getByRole('radio', { name: /^Text blocks/ })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('searchbox', { name: 'Search names and text' })).toBeInTheDocument();
        await asList(u);
        expect(screen.getByTestId('text-blocks-stub')).toHaveTextContent('list');
        await u.click(within(chips()).getByRole('radio', { name: /^PDF/ }));
        expect(onKind).toHaveBeenCalledWith('template');
    });

    it('an output with no templates yet says so and offers to start one there', async () => {
        words = [];
        renderTab();
        const u = userEvent.setup();
        await screen.findByTestId('template-card-quote');
        await u.click(within(chips()).getByRole('radio', { name: /^Word/ }));
        const empty = await screen.findByTestId('templates-empty');
        expect(empty).toHaveTextContent('No Word templates yet.');
        await u.click(within(empty).getByRole('button', { name: 'Upload a Word file' }));
        expect(within(await screen.findByTestId('new-template-dialog')).getByTestId('new-template-word-upload')).toBeInTheDocument();
    });

    it('lists the built-ins under one quiet heading, "Standard in Bee Flow", which their rows do not repeat', async () => {
        renderTab();
        const u = userEvent.setup();
        await asList(u);
        const invoice = await screen.findByTestId('template-row-builtin:invoice');
        expect(screen.getAllByText('Standard in Bee Flow')).toHaveLength(1);
        expect(screen.getByRole('heading', { name: 'Standard in Bee Flow' })).toBeInTheDocument();
        expect(invoice).not.toHaveTextContent('Standard in Bee Flow');
        // What the reader and the organisation made comes first, the built-ins at the end.
        const quote = screen.getByTestId('template-row-quote');
        expect(quote.compareDocumentPosition(invoice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('a row is the Documents row: the coloured glyph, the name, one quiet line; "to fill in" instead of "fields"', async () => {
        renderTab();
        const u = userEvent.setup();
        await asList(u);
        const quote = await screen.findByTestId('template-row-quote');
        expect(quote.querySelector('[data-file-kind="pdf"]')).not.toBeNull();
        expect(quote).toHaveTextContent('Quote');
        expect(screen.getByTestId('template-row-deck')).toHaveTextContent('Anna');
        const invoice = await screen.findByTestId('template-row-builtin:invoice');
        expect(invoice).toHaveTextContent('3 to fill in');
        expect(document.body.textContent).not.toMatch(/fields/);
        expect(await screen.findByTestId('template-row-word:w1')).toHaveTextContent('Word file');
        expect(screen.getByTestId('template-row-word:w1')).toHaveTextContent('Private');
        expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
    });

    it('a card shows the template: a designed one its page, a Word one its first page through the file previews, a built-in deck its cover', async () => {
        vi.stubGlobal('IntersectionObserver', class { constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {} observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} });
        renderTab();
        const quote = await screen.findByTestId('template-card-quote');
        expect(within(quote).getByTestId('library-thumb-quote')).toBeInTheDocument();
        const word = await screen.findByTestId('template-card-word:w1');
        await waitFor(() => expect(calls.some((c) => c.url.includes('/api/file-previews') && c.url.includes(encodeURIComponent('users/me/templates/engagement.docx')))).toBe(true));
        expect(within(word).getByTestId('file-tile-glyph')).toBeInTheDocument();
        // A built-in page is drawn from its own body, its fields as their labels; a built-in deck its cover slide.
        const invoice = screen.getByTestId('template-card-builtin:invoice');
        expect(within(invoice).getByTestId('starter-thumb-builtin:invoice').querySelector('iframe')?.getAttribute('srcdoc')).toContain('Invoice');
        const pitch = screen.getByTestId('template-card-builtin:deck-pitch');
        const cover = within(pitch).getByTestId('starter-thumb-builtin:deck-pitch').querySelector('iframe')?.getAttribute('srcdoc') ?? '';
        expect(cover).toContain('[Presentation title]');
        expect(cover).not.toContain('The challenge');
    });

    it('a click shows the template read-only on the right, with one primary action and the editor in the menu, said to change the template', async () => {
        const { list } = renderTab();
        const u = userEvent.setup();
        const panel = await openTemplate(u, 'Office quote');
        expect(within(panel).getByRole('heading', { name: 'Office quote' })).toBeInTheDocument();
        expect(within(panel).getByRole('button', { name: 'Make a document' })).toBeInTheDocument();
        expect(list.onOpen).not.toHaveBeenCalled();
        await u.click(within(panel).getByRole('button', { name: 'More actions for Office quote' }));
        await u.click(screen.getByRole('menuitem', { name: 'Edit the template itself' }));
        expect(list.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'quote' }));
    });

    it('a built-in deck shows its cover slide on the right, above its slides in words', async () => {
        renderTab();
        const u = userEvent.setup();
        const panel = await openTemplate(u, 'Pitch deck');
        const cover = within(panel).getByTestId('builtin-slide').querySelector('iframe')?.getAttribute('srcdoc') ?? '';
        expect(cover).toContain('[Presentation title]');
        expect(within(panel).getByTestId('builtin-outline')).toHaveTextContent('Slides: The challenge, Next steps');
    });

    it('a template of your own shows its gaps as [label] on its card and on the right, never as {{tokens}}', async () => {
        vi.stubGlobal('IntersectionObserver', class { constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {} observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} });
        renderTab();
        const u = userEvent.setup();
        const card = await screen.findByTestId('template-card-quote');
        await waitFor(() => expect(card.querySelector('iframe')?.getAttribute('srcdoc')).toContain('Offer for [Customer name]'));
        expect(card.querySelector('iframe')?.getAttribute('srcdoc')).toContain('<p>[Title]</p>');
        const panel = await openTemplate(u, 'Office quote');
        const frame = await within(panel).findByTestId('document-preview-frame');
        await waitFor(() => expect(frame.getAttribute('srcdoc')).toContain('Offer for [Customer name]'));
        expect(frame.getAttribute('srcdoc')).not.toContain('{{');
    });

    it('"Make a document" on a library template makes your own copy, named after it, and hands it to Documents', async () => {
        const { onMade } = renderTab();
        const u = userEvent.setup();
        const panel = await openTemplate(u, 'Office quote');
        await u.click(within(panel).getByRole('button', { name: 'Make a document' }));
        await waitFor(() => expect(onMade).toHaveBeenCalledWith(expect.objectContaining({ id: 'copy-1', name: 'Office quote', kind: 'document' })));
        expect(calls.find((c) => c.url.endsWith('/quote/duplicate'))?.body).toMatchObject({ kind: 'document', name: 'Office quote' });
    });

    it('"Make a document" on a built-in one starts your document from it and hands it to Documents; the panel says what it asks for', async () => {
        const { onMade } = renderTab();
        const u = userEvent.setup();
        const panel = await openTemplate(u, 'Pitch deck');
        expect(within(panel).getByTestId('builtin-outline')).toHaveTextContent('Presentation title');
        expect(within(panel).getByTestId('builtin-outline')).toHaveTextContent('The challenge');
        expect(within(panel).getByTestId('builtin-outline')).not.toHaveTextContent('{{');
        expect(within(panel).queryByRole('button', { name: /^More actions/ })).toBeNull();
        expect(within(panel).getByTestId('template-panel-line')).toHaveTextContent('Standard in Bee Flow');
        await u.click(within(panel).getByRole('button', { name: 'Make a document' }));
        await waitFor(() => expect(onMade).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-1', name: 'Pitch deck' })));
        expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/studio-documents'))?.body).toMatchObject({ starterId: 'deck-pitch', kind: 'document', name: 'Pitch deck' });
    });

    it('a built-in page shows on the right as its page, its fields as their labels, with what it asks for', async () => {
        renderTab();
        const u = userEvent.setup();
        const panel = await openTemplate(u, 'Invoice');
        const frame = within(panel).getAllByTitle('Invoice').find((el) => el.tagName === 'IFRAME');
        expect(frame?.getAttribute('sandbox')).toBe('');
        expect(frame?.getAttribute('srcdoc')).toContain('[Customer name]');
        expect(within(panel).getByTestId('builtin-outline')).toHaveTextContent('What goes in: Customer name, Document date, Line items');
    });

    it('"Make a document" on a Word template opens its form, and the form fills the file: text, rows and a tick', async () => {
        const { onMade } = renderTab();
        const u = userEvent.setup();
        const panel = await openTemplate(u, 'Engagement letter');
        await u.click(within(panel).getByRole('button', { name: 'Make a document' }));
        const form = await screen.findByTestId('word-fill-form');
        expect(within(form).getByText('The client\'s legal name')).toBeInTheDocument();
        await u.type(within(form).getByLabelText('Client'), 'Bakker');
        await u.type(within(form).getByLabelText('What'), 'Advice');
        await u.click(within(form).getByRole('button', { name: 'Add a row' }));
        await u.click(within(form).getByLabelText('Discount'));
        await u.click(within(form).getByRole('button', { name: 'Make the Word file' }));
        const result = await screen.findByTestId('word-fill-result');
        expect(filledBody).toEqual({ values: { client: 'Bakker', lines: [{ what: 'Advice' }], discount: true } });
        expect(within(result).getByText('engagement_filled.docx')).toBeInTheDocument();
        expect(within(result).getByTestId('word-fill-download')).toHaveAttribute('download', 'engagement_filled.docx');
        expect(onMade).not.toHaveBeenCalled();
    });

    it('"Ask Bee" on the filled file opens a new regular chat with the file in its composer', async () => {
        renderTab();
        const u = userEvent.setup();
        const popped = vi.fn();
        window.addEventListener('popstate', popped);
        const panel = await openTemplate(u, 'Engagement letter');
        await u.click(within(panel).getByRole('button', { name: 'Make a document' }));
        await u.click(await screen.findByRole('button', { name: 'Make the Word file' }));
        await u.click(await screen.findByTestId('word-fill-ask-bee'));
        window.removeEventListener('popstate', popped);
        expect(window.location.pathname).toBe('/app');
        expect(window.history.state).toMatchObject({ home: 'direct' });
        expect(popped).toHaveBeenCalled();
        const handed = takeComposerHandoff();
        expect(handed?.files.map((f) => [f.name, f.type])).toEqual([['engagement_filled.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']]);
        expect(screen.queryByTestId('word-fill-result')).toBeNull();
    });

    it('a built-in row or card has no menu button, only its room, so the columns stay in line', async () => {
        renderTab();
        const card = await screen.findByTestId('template-card-builtin:invoice');
        expect(within(card).queryByRole('button', { name: 'More actions for Invoice' })).toBeNull();
        const u = userEvent.setup();
        await asList(u);
        const row = await screen.findByTestId('template-row-builtin:invoice');
        expect(within(row).queryByRole('button', { name: 'More actions for Invoice' })).toBeNull();
        expect(row.querySelector('span.size-9[aria-hidden="true"]')).not.toBeNull();
    });

    it('a Word template\'s menu: edit the template, its Word file, delete after asking', async () => {
        renderTab();
        const u = userEvent.setup();
        await asList(u);
        const row = await screen.findByTestId('template-row-word:w1');
        await u.click(within(row).getByRole('button', { name: 'More actions for Engagement letter' }));
        expect(screen.getByRole('menuitem', { name: 'Make a document' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Download the Word file' })).toBeInTheDocument();
        await u.click(screen.getByRole('menuitem', { name: 'Delete' }));
        expect(await screen.findByRole('dialog', { name: 'Delete “Engagement letter”?' })).toBeInTheDocument();
    });

    it('with Word templates switched off by the operator, there is no Word chip and nothing is asked for them', async () => {
        renderTab(listProps(), { wordOff: true });
        await screen.findByTestId('template-card-quote');
        expect(within(chips()).queryByRole('radio', { name: /^Word/ })).toBeNull();
        expect(calls.some((c) => c.url.endsWith('/api/templates'))).toBe(false);
    });

    it('without the Word-templates beta feature nothing hints at Word', async () => {
        renderTab(listProps(), { beta: false });
        await screen.findByTestId('template-card-builtin:invoice');
        expect(within(chips()).queryByRole('radio', { name: /^Word/ })).toBeNull();
        expect(document.body.textContent).not.toMatch(/Word/);
        expect(calls.some((c) => c.url.endsWith('/api/templates'))).toBe(false);
    });

    it('"New template" asks what it should make; a Word file is an upload with help on writing fields', async () => {
        const { list } = renderTab();
        const u = userEvent.setup();
        await screen.findByTestId('template-card-quote');
        act(() => openNewTemplate());
        const dialog = await screen.findByTestId('new-template-dialog');
        expect(within(dialog).getByText('What should the template make?')).toBeInTheDocument();
        await u.click(within(dialog).getByTestId('new-template-word'));
        expect(within(dialog).getByTestId('new-template-word-upload')).toBeInTheDocument();
        await u.click(within(dialog).getByTestId('new-template-word-help'));
        const help = await screen.findByTestId('word-fields-help');
        expect(help).toHaveTextContent('{{client}}');
        expect(help).toHaveTextContent('{{#lines}}');
        expect(help).toHaveTextContent('{{^discount}}');
        await u.click(screen.getAllByRole('button', { name: 'Close' }).find((b) => !dialog.closest('[role="dialog"]')?.contains(b)) as HTMLElement);
        await u.click(within(dialog).getByTestId('new-template-pptx'));
        await waitFor(() => expect(list.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-1' })));
        expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/studio-documents'))?.body).toMatchObject({ kind: 'template', docType: 'presentation' });
    });

    it('a Word upload refuses another kind of file before sending it', async () => {
        renderTab();
        const u = userEvent.setup({ applyAccept: false });
        await screen.findByTestId('template-card-quote');
        act(() => openNewTemplate());
        await u.click(await screen.findByTestId('new-template-word'));
        await u.upload(screen.getByTestId('new-template-word-input'), new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Choose a Word file (.docx).');
        expect(calls.some((c) => c.url.endsWith('/api/templates/upload'))).toBe(false);
    });

    it('the arrow keys move between the rows', async () => {
        renderTab();
        const u = userEvent.setup();
        await asList(u);
        await screen.findByTestId('template-row-word:w1');
        const first = await nameButton('Office quote', await screen.findByTestId('template-row-quote'));
        first.focus();
        await u.keyboard('{ArrowDown}');
        expect(await nameButton('Engagement letter', screen.getByTestId('template-row-word:w1'))).toHaveFocus();
        await u.keyboard('{End}');
        expect(document.activeElement).not.toBe(first);
        expect(document.activeElement?.closest('[data-testid^="template-row-builtin:"]')).not.toBeNull();
    });

    it('the search text narrows the Word templates and the built-ins too, and says so when nothing is left', async () => {
        renderTab(listProps({ rows: [], filtered: true }), { query: 'engage' });
        expect(await screen.findByTestId('template-card-word:w1')).toBeInTheDocument();
        expect(screen.queryByTestId('template-card-builtin:invoice')).toBeNull();
    });

    it('says when nothing matches the search', async () => {
        renderTab(listProps({ rows: [], filtered: true }), { query: 'zzz' });
        expect(await screen.findByTestId('templates-no-matches')).toHaveTextContent('No template matches “zzz”.');
    });

    it('sorted by name, every template is in name order, the built-ins still under their heading', async () => {
        const user = { id: 'me', betaFeatures: ['templates'], featureFlags: {} } as unknown as AuthedUser;
        render(withQueryClient(
            <SessionProvider user={user}>
                <TemplatesByOutput kind="template" list={listProps()} locale="en" query="" sort="name" textBlocks={() => null} onMade={vi.fn()} onKind={vi.fn()} onQuery={vi.fn()} onSort={vi.fn()} />
            </SessionProvider>,
        ));
        await screen.findByTestId('template-card-word:w1');
        const ids = screen.getAllByTestId(/^template-card-/).map((el) => el.dataset.testid);
        expect(ids).toEqual(['template-card-deck', 'template-card-word:w1', 'template-card-quote', 'template-card-builtin:invoice', 'template-card-builtin:deck-pitch']);
    });

    it('"New template" can be closed with its own close button', async () => {
        renderTab();
        await screen.findByTestId('template-card-quote');
        act(() => openNewTemplate());
        const dialog = await screen.findByRole('dialog', { name: 'New template' });
        await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByTestId('new-template-dialog')).toBeNull());
    });

    it('rows have the Documents row\'s height, the whole row a target', async () => {
        renderTab();
        const u = userEvent.setup();
        await asList(u);
        const row = await screen.findByTestId('template-row-quote');
        expect(row.querySelector('.min-h-14')).not.toBeNull();
        expect(within(row).getByTitle('Office quote').className).toContain('after:inset-0');
    });
});
