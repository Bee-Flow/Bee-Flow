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
 * The Templates tab sorted by what a template makes: three groups and what lands in each, "Use" starting the flow of
 * each kind (a copy of a library template, a document from a built-in one, the form of a Word template), the Word
 * file that comes out of the form and its way into a regular chat, "New template" asking first what it should make,
 * and the keyboard moving between the rows.
 */

const ROWS = [
    { id: 'quote', name: 'Office quote', userId: 'me', docType: 'quote', kind: 'template', description: 'For new clients' },
    { id: 'deck', name: 'Client evening', userId: 'anna', docType: 'presentation', kind: 'template', visibility: 'team' },
];
const STARTERS = [{ id: 'invoice', name: 'Invoice', docType: 'invoice', settings: { contract: { parameters: [{}, {}, {}] } } }];
const WORD = {
    id: 'w1', name: 'Engagement letter', fileName: 'engagement.docx', updatedAt: new Date().toISOString(),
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
        if (call.url.endsWith('/api/studio-documents/quote/duplicate')) return jsonResponse({ document: { id: 'copy-1', name: 'Office quote', docType: 'quote' } });
        if (call.url.endsWith('/api/templates/w1/fill')) {
            filledBody = call.body;
            return new Response(new Uint8Array([80, 75, 3, 4]), { headers: { 'content-disposition': 'attachment; filename="engagement_filled.docx"' } });
        }
        if (call.method === 'POST' && call.url.endsWith('/api/studio-documents')) return jsonResponse({ document: { id: 'new-1', name: 'Untitled', docType: 'presentation' } });
        return jsonResponse({}, 404);
    });
});
afterEach(() => { vi.unstubAllGlobals(); });

function listProps(over: Partial<LibraryListProps> = {}): LibraryListProps {
    return {
        rows: ROWS, people: { anna: { name: 'Anna' } }, currentUserId: 'me', status: 'ok', refreshing: false, archivedView: false, filtered: false,
        selection: [], onSelect: vi.fn(), onOpen: vi.fn(), onDuplicate: vi.fn(), onArchive: vi.fn(), onUnarchive: vi.fn(), onRetry: vi.fn(), onCreate: vi.fn(), busyId: null,
        ...over,
    };
}

function renderTab(list = listProps(), { onUseStarter = vi.fn(), wordOff = false, beta = true } = {}) {
    const user = { id: 'me', betaFeatures: beta ? ['templates'] : [], featureFlags: wordOff ? { templates: false } : {} } as unknown as AuthedUser;
    render(withQueryClient(
        <SessionProvider user={user}>
            <TemplatesByOutput part="template" list={list} locale="en" busy={false} onUseStarter={onUseStarter} builtInQuery="" />
        </SessionProvider>,
    ));
    return { list, onUseStarter };
}

const group = (name: string) => screen.findByRole('region', { name });

describe('the Templates tab by output', () => {
    it('shows three groups, each with what makes that output', async () => {
        renderTab();
        const pdf = await group('Makes a PDF');
        await within(pdf).findByTestId('template-row-builtin:invoice');
        expect(within(pdf).getByTestId('template-row-quote')).toHaveTextContent('Quote');
        expect(within(pdf).getByTestId('template-row-builtin:invoice')).toHaveTextContent('3 fields');
        const word = await group('Makes a Word file');
        expect(await within(word).findByTestId('template-row-word:w1')).toHaveTextContent('Engagement letter');
        expect(within(word).getByTestId('template-row-word:w1')).toHaveTextContent('Only you');
        const pptx = await group('Makes a PowerPoint');
        expect(within(pptx).getByTestId('template-row-deck')).toHaveTextContent('Anna');
    });

    it('an empty group still shows, with a way to add one', async () => {
        words = [];
        renderTab();
        const word = await group('Makes a Word file');
        expect(within(word).getByTestId('templates-group-word-empty')).toHaveTextContent('Upload a Word file');
    });

    it('with Word templates switched off by the operator, there is no Word group and nothing is asked for them', async () => {
        renderTab(listProps(), { wordOff: true });
        await group('Makes a PDF');
        expect(screen.queryByRole('region', { name: 'Makes a Word file' })).toBeNull();
        expect(calls.some((c) => c.url.endsWith('/api/templates'))).toBe(false);
    });

    it('without the Word-templates beta feature the tab is the PDF and PowerPoint groups, and nothing hints at Word', async () => {
        renderTab(listProps({ rows: [...Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Letter ${i}`, userId: 'me', docType: 'letter', kind: 'template' })), ROWS[1]] }), { beta: false });
        await group('Makes a PDF');
        await group('Makes a PowerPoint');
        expect(screen.queryByRole('region', { name: 'Makes a Word file' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Makes a Word file' })).toBeNull();
        expect(document.body.textContent).not.toMatch(/Word/);
        expect(calls.some((c) => c.url.endsWith('/api/templates'))).toBe(false);
    });

    it('"Use" on a library template copies it into a new document and opens that', async () => {
        const { list } = renderTab();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Use Office quote' }));
        await waitFor(() => expect(list.onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'copy-1', kind: 'document' })));
        expect(calls.find((c) => c.url.endsWith('/quote/duplicate'))?.body).toMatchObject({ kind: 'document' });
    });

    it('"Use" on a built-in template starts a document from it', async () => {
        const { onUseStarter } = renderTab();
        await userEvent.click(await screen.findByRole('button', { name: 'Use Invoice' }));
        expect(onUseStarter).toHaveBeenCalledWith(expect.objectContaining({ id: 'invoice' }));
    });

    it('"Use" on a Word template opens its form, and the form fills the file: text, rows and a tick', async () => {
        renderTab();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Use Engagement letter' }));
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
    });

    it('"Ask Bee" on the filled file opens a new regular chat with the file in its composer', async () => {
        renderTab();
        const u = userEvent.setup();
        const popped = vi.fn();
        window.addEventListener('popstate', popped);
        await u.click(await screen.findByRole('button', { name: 'Use Engagement letter' }));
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

    it('"New template" asks what it should make; a Word file is an upload with help on writing fields', async () => {
        const { list } = renderTab();
        const u = userEvent.setup();
        await screen.findByTestId('template-row-quote');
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
        await screen.findByTestId('template-row-quote');
        act(() => openNewTemplate());
        await u.click(await screen.findByTestId('new-template-word'));
        await u.upload(screen.getByTestId('new-template-word-input'), new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Choose a Word file (.docx).');
        expect(calls.some((c) => c.url.endsWith('/api/templates/upload'))).toBe(false);
    });

    it('the arrow keys move between the rows\' "Use" buttons', async () => {
        renderTab();
        const u = userEvent.setup();
        const first = await screen.findByRole('button', { name: 'Use Office quote' });
        await screen.findByRole('button', { name: 'Use Engagement letter' });
        first.focus();
        await u.keyboard('{ArrowDown}');
        expect(screen.getByRole('button', { name: 'Use Invoice' })).toHaveFocus();
        await u.keyboard('{End}');
        expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Use /);
        expect(document.activeElement).not.toBe(first);
    });

    it('a long list gets a chip per output; the page\'s filter text narrows every group', async () => {
        const many = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Letter ${i}`, userId: 'me', docType: 'letter', kind: 'template' }));
        renderTab(listProps({ rows: [...many, ROWS[1]] }));
        const u = userEvent.setup();
        await screen.findByTestId('template-row-word:w1');
        await u.click(within(screen.getByRole('radiogroup', { name: 'Show templates that make' })).getByRole('radio', { name: 'Makes a PowerPoint' }));
        expect(screen.queryByRole('region', { name: 'Makes a PDF' })).toBeNull();
        expect(screen.getByTestId('template-row-deck')).toBeInTheDocument();
    });

    it('the page\'s filter text narrows the Word templates and the built-ins too', async () => {
        render(withQueryClient(
            <SessionProvider user={{ id: 'me', betaFeatures: ['templates'], featureFlags: {} } as unknown as AuthedUser}>
                <TemplatesByOutput part="template" list={listProps({ rows: [], filtered: true })} locale="en" busy={false} onUseStarter={vi.fn()} builtInQuery="engage" />
            </SessionProvider>,
        ));
        expect(await screen.findByTestId('template-row-word:w1')).toBeInTheDocument();
        expect(screen.queryByTestId('template-row-builtin:invoice')).toBeNull();
        expect(screen.queryByRole('region', { name: 'Makes a PowerPoint' })).toBeNull();
    });

    it('every row has the coloured glyph of what it makes and one quiet line under its name, so rows are of one height', async () => {
        renderTab();
        const quote = await screen.findByTestId('template-row-quote');
        const invoice = await screen.findByTestId('template-row-builtin:invoice');
        expect(quote.querySelector('[data-file-kind="pdf"]')?.className).not.toContain('text-[var(--text-secondary)]');
        for (const row of [quote, invoice]) expect(row.querySelectorAll('p')).toHaveLength(2);
        expect(quote).toHaveTextContent('Quote · ');
    });

    it('"New template" can be closed with its own close button', async () => {
        renderTab();
        await screen.findByTestId('template-row-quote');
        act(() => openNewTemplate());
        const dialog = await screen.findByRole('dialog', { name: 'New template' });
        await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByTestId('new-template-dialog')).toBeNull());
    });

    it('rows wrap the name on a phone and are tall enough to touch', async () => {
        renderTab();
        const row = await screen.findByTestId('template-row-quote');
        expect(row.className).toContain('pointer-coarse:min-h-16');
        expect(within(row).getByTitle('Office quote').className).toContain('max-sm:line-clamp-2');
    });
});
