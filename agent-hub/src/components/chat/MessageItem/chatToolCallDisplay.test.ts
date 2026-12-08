// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeChatTool, detailOf, detailPayload, errorOf, resultFor, visibleToolHistory } from './chatToolCallDisplay';
import { stub } from '@/test/mocks';
import type { TranslateFn, TranslateParams } from '@/hooks/useTranslation';

const entry = (name: string, extra = {}) => ({ name, args: {}, status: 'done', startTime: 1000, endTime: 1840, ...extra });

describe('visibleToolHistory', () => {
    it('drops sequentialthinking and junk, keeps order', () => {
        const msg = { toolHistory: [entry('agent_search'), entry('sequentialthinking'), null, 'x', entry('file_read')] };
        expect(visibleToolHistory(msg).map(e => e.name)).toEqual(['agent_search', 'file_read']);
    });
    it('leaves the tools that draw a card (A2UI widgets, a visual) to that card', () => {
        const widgets = ['show_ui', 'show_forecast', 'show_table', 'show_chart', 'show_stats', 'show_record', 'show_list', 'show_comparison', 'show_timeline', 'show_gallery', 'show_calculator', 'show_visual'];
        const msg = { toolHistory: [entry('agent_search'), ...widgets.map((w) => entry(w))] };
        expect(visibleToolHistory(msg).map(e => e.name)).toEqual(['agent_search']);
    });
    it('leaves the template-fill tools to the form under the answer', () => {
        const msg = { toolHistory: [entry('template_fill_start'), entry('agent_search'), entry('template_fill_set_values'), entry('template_fill_status')] };
        expect(visibleToolHistory(msg).map(e => e.name)).toEqual(['agent_search']);
        expect(visibleToolHistory({})).toEqual([]);
    });
    it('shows a template-fill step while it runs, in plain words, and lets the form take over once it is done', () => {
        const running = entry('template_fill_set_values', { status: 'running', endTime: undefined, args: { documentId: 'd1', values: { a: 1, b: 2, c: 3 } } });
        const msg = { toolHistory: [entry('template_fill_start'), running] };
        expect(visibleToolHistory(msg).map(e => e.name)).toEqual(['template_fill_set_values']);
        const row = describeChatTool(running, { streaming: true });
        expect(row).toMatchObject({ title: 'Filling in the form', detail: '3 fields', status: 'running' });
        expect(describeChatTool(entry('document_templates_list', { status: 'running', args: { query: 'quote' } }), { streaming: true }).title).toBe('Looking up templates');
    });
});

describe('a tool that works on a library document', () => {
    const DOC_ID = '5335d072-8f23-4c1a-9e0b-7a3d1f2c4b66';
    it('says what happened in plain words, without the document id beside it', () => {
        const row = describeChatTool(entry('document_read', { args: { documentId: DOC_ID } }));
        expect(row).toMatchObject({ title: 'Read the document', detail: '' });
    });
    it('a spreadsheet tool says what it did, never what it searched for', () => {
        const title = (name: string, args: Record<string, unknown>) => describeChatTool(entry(name, { args: { documentId: DOC_ID, ...args } }));
        expect(title('sheet_find', { value: 'Sem' })).toMatchObject({ title: 'Searched the spreadsheet', detail: '' });
        expect(title('sheet_replace', { find: 'Sem', replace: 'Gerard' })).toMatchObject({ title: 'Checked what to replace in the spreadsheet', detail: '' });
        expect(title('sheet_replace', { find: 'Sem', replace: 'Gerard', confirm: true })).toMatchObject({ title: 'Replaced values in the spreadsheet', detail: '' });
        expect(title('sheet_query', { where: { column: 'A', value: 'Sem' } })).toMatchObject({ title: 'Read rows of the spreadsheet', detail: '' });
        expect(title('sheet_evaluate', { formulas: ['=SUM(B:B)'] }).title).toBe('Calculated in the spreadsheet');
        expect(title('sheet_fill_formula', { range: 'C2:C9', formula: '=B2*2' }).title).toBe('Filled a formula in the spreadsheet');
        expect(title('sheet_create_pivot', { sourceRange: 'A1:B9' }).title).toBe('Made a summary table in the spreadsheet');
    });
    it('keeps a readable argument and drops an id next to it', () => {
        expect(detailOf({ id: DOC_ID, title: 'Offer for Jansen' })).toBe('Offer for Jansen');
        expect(detailOf({ id: DOC_ID })).toBe('');
        expect(detailOf({ query: 'notice period' })).toBe('notice period');
    });
});

describe('detailOf', () => {
    it('picks the telling argument over the first one', () => {
        expect(detailOf({ limit: 10, query: 'vat rate 2026' })).toBe('vat rate 2026');
        expect(detailOf({ url: 'https://example.org/x' })).toBe('https://example.org/x');
    });
    it('falls back to the first string, skips private keys, cuts to one line', () => {
        expect(detailOf({ _internal: 'no', foo: '  a\n b ' })).toBe('a b');
        expect(detailOf({ q: 'x'.repeat(200) })).toHaveLength(90);
        expect(detailOf({ n: 3 })).toBe('');
        expect(detailOf(stub<Parameters<typeof detailOf>[0]>('not an object'))).toBe('');
    });
});

describe('errorOf', () => {
    it('reads a refusal off the result, whatever shape it arrived in', () => {
        expect(errorOf({ error: 'Gmail is not connected' })).toBe('Gmail is not connected');
        expect(errorOf({ ok: false, message: 'nope' })).toBe('nope');
        expect(errorOf('[Tool blocked — arguments contain sensitive information (IBAN)]')).toBe('Tool blocked — arguments contain sensitive information (IBAN)');
        expect(errorOf(null, '{"error":"rate limited","code":429}')).toBe('rate limited');
    });
    it('reads success as success', () => {
        expect(errorOf({ results: [] })).toBeNull();
        expect(errorOf('{"results":[{"title":"x"}]}')).toBeNull();
        expect(errorOf(null, null)).toBeNull();
    });
});

describe('resultFor', () => {
    it('matches the k-th result of a name to the k-th row of that name', () => {
        const msg = {
            toolHistory: [entry('agent_search'), entry('sequentialthinking'), entry('agent_search'), entry('file_read')],
            toolResults: [
                { name: 'agent_search', result: 'first' },
                { name: 'sequentialthinking', result: 'thought' },
                { name: 'agent_search', result: 'second' },
                { name: 'file_read', result: 'content' },
            ],
        };
        expect(resultFor(msg, 0)).toBe('first');
        expect(resultFor(msg, 1)).toBe('second');
        expect(resultFor(msg, 2)).toBe('content');
        expect(resultFor(msg, 3)).toBeNull();
    });
    it('is null for a reloaded message that kept only previews', () => {
        expect(resultFor({ toolHistory: [entry('agent_search', { resultPreview: 'x' })] }, 0)).toBeNull();
    });
});

describe('describeChatTool', () => {
    it('names the tool, shows the query, measures the duration', () => {
        const row = describeChatTool(entry('agent_search', { args: { query: 'bee flow' } }));
        expect(row).toEqual({ title: 'Searched the internet', detail: 'bee flow', status: 'done', error: null, outcome: null, durationMs: 840 });
    });
    it('a common step is a plain sentence, said as going on while it runs; another tool keeps its own name', () => {
        const running = entry('create_word_document', { status: 'running', endTime: undefined, args: { title: 'Offerte' } });
        expect(describeChatTool(running, { streaming: true }).title).toBe('Making a Word document');
        expect(describeChatTool(running, { streaming: false }).title).toBe('Made a Word document');
        expect(describeChatTool(entry('browse_web', { args: { url: 'https://example.test' } })).title).toBe('Opened a website');
        const nl = (key: string, fallback?: unknown) => (key === 'chat_steps.did.excel' ? 'Een Excel-bestand gemaakt' : String(fallback));
        expect(describeChatTool(entry('create_spreadsheet', {}), { t: nl as never }).title).toBe('Een Excel-bestand gemaakt');
        expect(describeChatTool(entry('crm_lookup', {})).title).toBe('Crm Lookup');
    });
    it('a live row spins only while the stream is live; afterwards it is interrupted, never ticked', () => {
        const live = entry('file_read', { status: 'running', endTime: undefined });
        expect(describeChatTool(live, { streaming: true }).status).toBe('running');
        expect(describeChatTool(live, { streaming: false }).status).toBe('interrupted');
        expect(describeChatTool(live).durationMs).toBeNull();
    });
    it('a refusal is failed, with the reason, from the full result or the preview', () => {
        expect(describeChatTool(entry('gmail_send'), { result: { error: 'not connected' } })).toMatchObject({ status: 'failed', error: 'not connected' });
        expect(describeChatTool(entry('gmail_send', { resultPreview: '[Tool blocked — PII guard unavailable (fail-closed)]' })).status).toBe('failed');
    });
    it('a session skill is named by its step, through t()', () => {
        const t = (key: string, en: string, p: TranslateParams) => `⟦${key}⟧${p.order}:${p.name}`;
        const row = describeChatTool(entry('activate_session_skill', { args: { skill_ids: ['s2'] } }), {
            t, sessionSkills: [{ id: 's2', name: 'Draft the reply', order: 2 }],
        });
        expect(row.title).toBe('⟦chat.msg.tool_skill_step⟧2:Draft the reply');
    });
    it('shows image filenames in live and reloaded steps without surfacing asset references', () => {
        const crop = entry('crop_image', { args: { image: 'asset:img_abcd' } });
        expect(describeChatTool(crop)).toMatchObject({ title: 'Cropped an image', detail: '' });
        expect(describeChatTool(crop, { result: { filename: 'cosmic-horse-cropped.webp' } }).detail).toBe('cosmic-horse-cropped.webp');
        expect(describeChatTool({ ...crop, filename: 'cosmic-horse-cropped.webp' }).detail).toBe('cosmic-horse-cropped.webp');
        const view = entry('view_image', { args: { name: 'asset:img_abcd' }, filename: 'cosmic-horse.png' });
        expect(describeChatTool(view).title).toBe('Looked at cosmic-horse.png again');
    });
    it('reading an earlier file says which file and which pages', () => {
        const read = (args: Record<string, unknown>, name = 'read_file') => describeChatTool(entry(name, { args }));
        expect(read({ name: 'Contract.pdf', pages: '3-5' })).toMatchObject({ title: 'Read pages 3–5 of Contract.pdf', detail: '', status: 'done' });
        expect(read({ name: 'Contract.pdf', pages: '15' }).title).toBe('Read page 15 of Contract.pdf');
        expect(read({ name: 'Contract.pdf', query: 'maintenance budget' })).toMatchObject({ title: 'Searched Contract.pdf', detail: 'maintenance budget' });
        expect(read({ name: 'Contract.pdf' }).title).toBe('Read Contract.pdf');
        expect(read({ name: 'plan.pdf', query: 'x' }, 'read_attachment').title).toBe('Searched plan.pdf');
        expect(read({ name: 'photo.png' }, 'view_image').title).toBe('Looked at photo.png again');
        const t = (key: string, en: string, p: TranslateParams) => `⟦${key}⟧${p.pages}:${p.name}`;
        expect(describeChatTool(entry('read_file', { args: { name: 'a.pdf', pages: '2-4' } }), { t }).title).toBe('⟦chat_files.step_read_pages⟧2–4:a.pdf');
    });
});

describe('detailPayload', () => {
    it('drops model-facing _ args and prefers the full result over the preview', () => {
        const e = entry('x', { args: { q: 'a', _hint: 'b' }, resultPreview: 'prev' });
        expect(detailPayload(e, { ok: true })).toEqual({ args: { q: 'a' }, result: { ok: true } });
        expect(detailPayload(e, null)).toEqual({ args: { q: 'a' }, result: 'prev' });
        expect(detailPayload({ name: 'x' }, null)).toEqual({ args: null, result: null });
    });

    it('shows the result as the model got it: without the _ side channel', () => {
        const kb = {
            _action: 'kb_sources',
            _sources: [{ content: 'full', preview: 'full' }],
            query: 'loonrun',
            results: [{ chunk_id: '291', title: 'Handboek.docx', section: 'Loonrun', content: 'full' }],
        };
        expect(detailPayload(entry('kb_search'), kb).result).toEqual({
            query: 'loonrun',
            results: [{ chunk_id: '291', title: 'Handboek.docx', section: 'Loonrun', content: 'full' }],
        });
    });

    it('keeps a result that is only _ fields whole, and passes non-objects through', () => {
        const onlySide = { _action: 'workspace_update', _doc: 'x' };
        expect(detailPayload(entry('x'), onlySide).result).toEqual(onlySide);
        expect(detailPayload(entry('x'), 'text').result).toBe('text');
        expect(detailPayload(entry('x'), [1, 2]).result).toEqual([1, 2]);
    });
});

describe('a step that failed or found nothing reads as a sentence', () => {
    const done = (name: string) => ({ name, status: 'done', args: { query: 'x' } });

    it('a search with no hits is a step that found nothing, not a failure', () => {
        const row = describeChatTool(done('agent_search'), { result: { error: 'Search returned 0 results for "x".', noResults: true, hint: 'Do NOT fabricate sources.' } });
        expect(row.status).toBe('empty');
        expect(row.error).toBeNull();
        expect(row.outcome).toBe('Nothing found');
    });

    it('an old stored result with the mixed text still reads as nothing found', () => {
        const row = describeChatTool({ ...done('agent_search'), resultPreview: '{"error":"Search returned 0 results for \\"x\\". Try: (1) a shorter' }, { result: null });
        expect(row.status).toBe('empty');
    });

    it('cuts advice to the model off a failure', () => {
        const row = describeChatTool(done('document_write'), { result: { error: 'A page has no stylesheet — pass bodyHtml.' } });
        expect(row.status).toBe('failed');
        expect(row.error).toBe('A page has no stylesheet');
    });

    it('falls back to a plain line when the whole error is advice', () => {
        const row = describeChatTool(done('document_write'), { result: { error: 'Do NOT fabricate sources.' } });
        expect(row.error).toBe('This step did not work');
    });

    it('a file that was not there is said in plain words with its name, never the tool\'s English sentence', () => {
        const missing = describeChatTool(done('read_file'), { result: { error: 'There is no file called "Offerte-2026-0412-Voltaris.pdf" in this conversation.' } });
        expect(missing.status).toBe('failed');
        expect(missing.error).toBe('Could not find Offerte-2026-0412-Voltaris.pdf');
        const said = describeChatTool(done('view_file_pages'), { result: null, t: ((key: string, fallback: string, vars?: Record<string, string>) => (key === 'chat_file_steps.not_found' ? `Kon ${vars?.name} niet vinden` : fallback)) as never });
        expect(said.error).toBeNull();
        const stored = describeChatTool({ ...done('view_file_pages'), resultPreview: '{"error":"There is no file called \\"Brief.docx\\" in this conversation that can be opened here. Files: a.pdf' }, { result: null, t: ((key: string, fallback: string, vars?: Record<string, string>) => (key === 'chat_file_steps.not_found' ? `Kon ${vars?.name} niet vinden` : fallback)) as never });
        expect(stored.error).toBe('Kon Brief.docx niet vinden');
        expect(describeChatTool(done('extract_file_images'), { result: { error: 'File not found.' } }).error).toBe('Could not find the file');
        expect(describeChatTool(done('read_url'), { result: { error: 'Page not found.' } }).error).toBe('This step did not work');
    });

    it('starts every title with a capital, but never changes a file name', async () => {
        const { startCapital } = await import('./chatToolCallDisplay');
        expect(startCapital('pagina 2 van a.pdf bekeken')).toBe('Pagina 2 van a.pdf bekeken');
        expect(startCapital('brief.docx naast de chat geopend')).toBe('brief.docx naast de chat geopend');
        expect(startCapital('Read a.pdf')).toBe('Read a.pdf');
    });

    it('keeps the model hint out of the technical view', () => {
        const { result } = detailPayload(done('agent_search'), { error: 'e', hint: 'Do NOT fabricate sources.' });
        expect(JSON.stringify(result)).not.toContain('fabricate');
    });
});

describe('looking into and changing a file the person gave the chat', () => {
    it('names the file, says it is going on while it runs, and falls back to "a file"', () => {
        expect(describeChatTool(entry('office_inspect', { args: { file: { name: 'report.docx' }, view: 'outline' } })).title).toBe('Read the outline of report.docx');
        expect(describeChatTool(entry('office_inspect', { args: { file: { name: 'report.docx' } } })).title).toBe('Looked into report.docx');
        expect(describeChatTool(entry('office_edit', { args: { file: { name: 'report.docx' }, operations: [{ op: 'replace_text' }] } })))
            .toMatchObject({ title: 'Changed the text in report.docx', detail: '' });
        expect(describeChatTool(entry('office_edit', { status: 'running', args: { file: { name: 'budget.xlsx' } } }), { streaming: true }).title).toBe('Changing budget.xlsx');
        expect(describeChatTool(entry('office_inspect', { args: { view: 'overview' } })).title).toBe('Looked at the structure of the file');
        expect(describeChatTool(entry('office_inspect', { args: { view: 'overview' } }), { result: { name: 'Offer.pdf' } }).title).toBe('Looked at the structure of Offer.pdf');
    });
    it('says when an edit only restyles the file, or puts a picture in it', () => {
        const restyle = { file: { name: 'Historie.pptx' }, operations: [{ op: 'format_text' }, { op: 'copy_geometry' }, { op: 'set_background', fill: '#000000' }] };
        expect(describeChatTool(entry('office_edit', { args: restyle })).title).toBe('Restyled Historie.pptx');
        expect(describeChatTool(entry('office_edit', { status: 'running', args: restyle }), { streaming: true }).title).toBe('Restyling Historie.pptx');
        const picture = { file: { name: 'Historie.pptx' }, operations: [{ op: 'set_background', image: 'asset:img_1' }] };
        expect(describeChatTool(entry('office_edit', { args: picture })).title).toBe('Put a picture in Historie.pptx');
        expect(describeChatTool(entry('office_edit', { args: { file: { name: 'Historie.pptx' }, operations: [{ op: 'format_text' }, { op: 'set_shape_text' }] } })).title).toBe('Changed Historie.pptx');
        const book = (ops: string[]) => ({ file: { name: 'Budget.xlsx' }, operations: ops.map((op) => ({ op })) });
        expect(describeChatTool(entry('office_edit', { args: book(['set_cells']) })).title).toBe('Filled in cells in Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { status: 'running', args: book(['append_rows', 'append_column']) }), { streaming: true }).title).toBe('Adding rows to Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { args: book(['add_sheet', 'rename_sheet']) })).title).toBe('Updated the sheets of Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { args: book(['add_conditional_format']) })).title).toBe('Highlighted values in Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { args: book(['freeze_panes', 'autofit_columns', 'format_range']) })).title).toBe('Restyled Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { args: book(['insert_picture']) })).title).toBe('Put a picture in Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { args: book(['add_chart', 'add_chart']) })).title).toBe('Added a chart to Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { status: 'running', args: book(['add_chart']) }), { streaming: true }).title).toBe('Adding a chart to Budget.xlsx');
        expect(describeChatTool(entry('office_edit', { args: book(['set_cells', 'format_range']) })).title).toBe('Changed Budget.xlsx');
    });
    it('names a change of the pages of a PDF', () => {
        const pdf = (ops: string[]) => ({ file: { name: 'Plan.pdf' }, operations: ops.map((op) => ({ op })) });
        expect(describeChatTool(entry('office_edit', { args: pdf(['replace_pages']) })).title).toBe('Changed the pages of Plan.pdf');
        expect(describeChatTool(entry('office_edit', { status: 'running', args: pdf(['delete_pages', 'move_pages']) }), { streaming: true }).title).toBe('Changing the pages of Plan.pdf');
        expect(describeChatTool(entry('office_edit', { args: pdf(['replace_pages', 'set_properties']) })).title).toBe('Changed Plan.pdf');
    });
    it('names what a Word restyle does: tidying up, the page setup, the tables; a picture is a picture', () => {
        const word = (ops: string[], extra: Record<string, unknown> = {}) => ({ file: { name: 'report.docx' }, operations: ops.map((op) => ({ op, ...extra })) });
        expect(describeChatTool(entry('office_edit', { args: word(['set_style', 'clear_direct_formatting', 'set_page_setup']) })).title).toBe('Tidied up report.docx');
        expect(describeChatTool(entry('office_edit', { status: 'running', args: word(['clear_direct_formatting']) }), { streaming: true }).title).toBe('Tidying up report.docx');
        expect(describeChatTool(entry('office_edit', { args: word(['set_page_setup']) })).title).toBe('Changed the page setup of report.docx');
        expect(describeChatTool(entry('office_edit', { args: word(['set_table_style', 'format_table']) })).title).toBe('Restyled the tables in report.docx');
        expect(describeChatTool(entry('office_edit', { args: word(['format_paragraph', 'format_table']) })).title).toBe('Restyled report.docx');
        expect(describeChatTool(entry('office_edit', { args: word(['insert_picture']) })).title).toBe('Put a picture in report.docx');
        expect(describeChatTool(entry('office_edit', { args: word(['set_style', 'replace_text']) })).title).toBe('Changed report.docx');
    });
    it('names every other kind of change in words, for every format', () => {
        const ed = (file: string, ...ops: string[]) => describeChatTool(entry('office_edit', { args: { file: { name: file }, operations: ops.map((op) => ({ op })) } })).title;
        expect(ed('a.docx', 'set_paragraph_text', 'insert_paragraph_after')).toBe('Changed the text in a.docx');
        expect(ed('a.docx', 'delete_paragraph')).toBe('Removed text from a.docx');
        expect(ed('a.docx', 'set_table_cell', 'add_table_row')).toBe('Changed a table in a.docx');
        expect(ed('a.pptx', 'set_notes')).toBe('Changed the notes in a.pptx');
        expect(ed('a.pptx', 'edit_master', 'set_layout_placeholder')).toBe('Changed the slide layouts of a.pptx');
    });
    it('says which pages it looked at, which pictures it took out, and never a tool or argument name', () => {
        const row = (name: string, args: Record<string, unknown>, extra = {}, opts = {}) => describeChatTool(entry(name, { args, ...extra }), opts);
        expect(row('view_file_pages', { file: { name: 'Offer.pdf' }, pages: '1-2' })).toMatchObject({ title: 'Looked at pages 1–2 of Offer.pdf', detail: '' });
        expect(row('view_file_pages', { file: { name: 'Offer.pdf' }, pages: 3 }).title).toBe('Looked at page 3 of Offer.pdf');
        expect(row('view_file_pages', { pages: '1-9' }, {}, { result: { name: 'Deck.pptx' } }).title).toBe('Looked at pages 1–9 of Deck.pptx');
        expect(row('view_file_pages', { file: { name: 'Offer.pdf' }, pages: '2', region: { page: 2, x: 0, y: 0, w: 1, h: 1 } }).title).toBe('Looked closer at page 2 of Offer.pdf');
        expect(row('view_file_pages', { file: { name: 'Offer.pdf' }, pages: '1-2' }, { status: 'running' }, { streaming: true }).title).toBe('Looking at pages 1–2 of Offer.pdf');
        expect(row('extract_file_images', { file: { name: 'Offer.pdf' } })).toMatchObject({ title: 'Took the pictures out of Offer.pdf', detail: '' });
        expect(row('show_file', { file: { name: 'Deck.pptx', version: 2 } })).toMatchObject({ title: 'Opened Deck.pptx beside the chat', detail: '' });
        expect(row('show_file', { file: { name: 'Deck.pptx' } }, { status: 'running' }, { streaming: true }).title).toBe('Opening Deck.pptx beside the chat');
        expect(row('show_file', {}).title).toBe('Opened the file beside the chat');
        expect(row('undo_file_change', { file: { name: 'Deck.pptx' } }).title).toBe('Undid the last change to Deck.pptx');
        expect(row('undo_file_change', { file: 'Deck.pptx' }, { status: 'running' }, { streaming: true }).title).toBe('Undoing the last change to Deck.pptx');
        for (const view of ['overview', 'outline', 'slides', 'layout', 'cells', 'styles', 'metadata']) {
            expect(row('office_inspect', { file: { name: 'a.docx' }, view }).title).toMatch(/a\.docx$/);
        }
    });
    it('a document edit says which part changed; a chat skill tool says what it did; neither shows its arguments', () => {
        expect(describeChatTool(entry('document_edit', { args: { documentId: 'd1', slot: 'css', find_text: 'a', replace_text: 'b' } }))).toMatchObject({ title: 'Changed the layout of the document', detail: '' });
        expect(describeChatTool(entry('document_edit', { args: { documentId: 'd1', slot: 'body', find_text: 'a', replace_text: 'b' } }))).toMatchObject({ title: 'Changed the text of the document', detail: '' });
        expect(describeChatTool(entry('document_write', { args: { documentId: 'd1', css: 'p{}' } })).title).toBe('Restyled the document');
        expect(describeChatTool(entry('document_write', { args: { documentId: 'd1', bodyHtml: '<p/>' } })).title).toBe('Wrote the document');
        expect(describeChatTool(entry('complete_session_skill', { args: { skill_ids: ['s1'] } }))).toMatchObject({ title: 'Finished a chat skill step', detail: '' });
        expect(describeChatTool(entry('activate_session_skill', { args: { skill_ids: ['s1'] } })).title).toBe('Switched on a chat skill');
    });
    it('a stored step keeps its failed verdict when the preview is cut, and an escaped quote does not hide the error', () => {
        const cut = `{"error":"Say which file: this conversation has \\"${'a'.repeat(150)}`;
        expect(errorOf(null, cut)).toContain('Say which file');
        expect(describeChatTool(entry('office_edit', { resultPreview: cut.slice(0, 200), failed: true }))).toMatchObject({ status: 'failed', error: 'This step did not work' });
        expect(describeChatTool(entry('office_edit', { resultPreview: '{"version":2,"applied":[', failed: true })).status).toBe('failed');
        expect(describeChatTool(entry('office_edit', { resultPreview: '{"version":2' })).status).toBe('done');
    });
    it('shows a reason only when it states what happened, never an engine\'s wording or an instruction', () => {
        const reason = (error: string) => describeChatTool(entry('agent_search'), { result: { error } }).error;
        expect(reason('Operations 1 and 4 both change <w:color> of a run, to different values.')).toBe('This step did not work');
        expect(reason('Operation 1 (add_conditional_format): Say which sheet to change.')).toBe('This step did not work');
        expect(reason('Say which file: this conversation has "a.docx" and "b.docx".')).toBe('This step did not work');
        expect(reason('Gmail is not connected for this user.')).toBe('Gmail is not connected for this user.');
    });
    it('a refusal shows as a failed step with its first sentence', () => {
        const row = describeChatTool(entry('office_edit', { args: { file: { name: 'a.docx' } } }), { result: { error: 'This file is digitally signed, and changing it removes the signature. Ask the person whether that is fine.' } });
        expect(row).toMatchObject({ status: 'failed', error: 'This file is digitally signed, and changing it removes the signature.' });
    });
});

describe('the reason of a failed step in the reader\'s language', () => {
    const entry = { name: 'gmail_send', args: {}, status: 'done' };
    const result = { error: 'Gmail is not connected for this user.' };
    it('an English reader may read the server\'s own plain sentence', () => {
        expect(describeChatTool(entry, { result }).error).toBe('Gmail is not connected for this user.');
    });
    it('a reader in another language gets our own line, never the server\'s English', () => {
        const dutch = ((key: string | undefined, fallback?: unknown) => (key === 'chat_steps.failed_line' ? 'Deze stap is niet gelukt' : String(fallback ?? key))) as TranslateFn;
        expect(describeChatTool(entry, { result, t: dutch, english: false }).error).toBe('Deze stap is niet gelukt');
    });
});
