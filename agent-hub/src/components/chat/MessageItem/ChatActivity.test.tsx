import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, it, expect } from 'vitest';
import { partial } from '@/test/mocks';
import ChatActivity from './ChatActivity';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { ComponentProps, ReactNode } from 'react';
import { resetTechnicalDetails } from './toolDetailPref';

/**
 * The chat's activity card, modelled on automation/Builder/chat/
 * BuilderActivity.test.jsx: the same tool_start/tool_end shape
 * useChatEngine/sseEvents.js writes into `msg.toolHistory`.
 */
const done = (name: string, args = {}, extra = {}) => ({ name, args, status: 'done', startTime: 1000, endTime: 1750, ...extra });
const running = (name: string, args = {}) => ({ name, args, status: 'running', startTime: 1000 });

type User = ComponentProps<typeof SessionProvider>['user'];
/** Who builds in Studio sees the raw input and result; a member does not. */
const asBuilder = (children: ReactNode) => <SessionProvider user={partial<NonNullable<User>>({ isAdmin: true })}>{children}</SessionProvider>;
const asMember = (children: ReactNode) => <SessionProvider user={partial<NonNullable<User>>({ permissions: [] })}>{children}</SessionProvider>;

describe('ChatActivity', () => {
    beforeEach(() => { window.localStorage.clear(); resetTechnicalDetails(); });

    it('renders nothing without tool calls, and never for sequential thinking alone', () => {
        expect(render(<ChatActivity msg={{}} />).container.firstChild).toBeNull();
        expect(render(<ChatActivity msg={{ toolHistory: [done('sequentialthinking')] }} />).container.firstChild).toBeNull();
    });

    it('one row per call, named by the tool, with what it was asked', async () => {
        render(<ChatActivity msg={{ toolHistory: [done('agent_search', { query: 'vat rate 2026' }), done('file_read', { path: '/Invoices/Q3.pdf' })] }} />);
        await userEvent.click(screen.getByTestId('chat-activity-fold'));
        const rows = screen.getAllByTestId('chat-activity-row');
        expect(rows).toHaveLength(2);
        expect(screen.getByText('Searched the internet')).toBeTruthy();
        // On the row's line, and again behind its chevron as what was asked.
        expect(within(rows[0].querySelector('summary')!).getByText('vat rate 2026')).toBeTruthy();
        expect(within(rows[1].querySelector('summary')!).getByText('/Invoices/Q3.pdf')).toBeTruthy();
        expect(screen.getByText('What I did')).toBeTruthy();
        expect(screen.getByText('2 steps')).toBeTruthy();
        // What a step did, not how many milliseconds it took: a person reads the steps, not their timing.
        expect(screen.queryAllByTestId('duration-pill')).toHaveLength(0);
    });

    it('while streaming, the header says Working and the live row spins', () => {
        const { container } = render(<ChatActivity msg={{ isStreaming: true, toolHistory: [done('agent_search'), running('file_read')] }} />);
        expect(screen.getByText('Working')).toBeTruthy();
        expect(container.querySelector('[data-testid="chat-activity"]')!.hasAttribute('data-running')).toBe(true);
        const rows = container.querySelectorAll('[data-testid="chat-activity-row"]');
        expect(rows[0].getAttribute('data-status')).toBe('done');
        expect(rows[1].getAttribute('data-status')).toBe('running');
    });

    it('a stopped stream leaves the unfinished row unticked', () => {
        const { container } = render(<ChatActivity msg={{ isStreaming: false, toolHistory: [running('file_read')] }} />);
        expect(container.querySelector('[data-testid="chat-activity-row"]')!.getAttribute('data-status')).toBe('interrupted');
    });

    it('a refusal is counted in the header, and its row opens with its reason in words', async () => {
        render(<ChatActivity msg={{
            toolHistory: [done('gmail_send', { to: 'x@y.z' })],
            toolResults: [{ name: 'gmail_send', result: { error: 'Gmail is not connected for this user.' } }],
        }} />);
        expect(screen.getByText('1 failed')).toBeTruthy();
        await userEvent.click(screen.getByTestId('chat-activity-fold'));
        expect(screen.getAllByText(/Gmail is not connected/).length).toBeGreaterThan(0);
        expect(screen.getByText('1 failed')).toBeTruthy();
        expect(screen.getByTestId('chat-activity-row').hasAttribute('open')).toBe(true);
    });

    it('while the turn runs, a failed step stays folded and quiet: the assistant may still try another way', () => {
        render(asMember(<ChatActivity msg={{
            isStreaming: true,
            toolHistory: [done('office_edit', { file: { name: 'Offerte.pdf' } }), running('create_document', { docType: 'quote' })],
            toolResults: [{ name: 'office_edit', result: { error: 'Gmail is not connected for this user.' } }],
        }} />));
        expect(screen.queryByText(/failed/)).toBeNull();
        const rows = screen.getAllByTestId('chat-activity-row');
        expect(rows[0].getAttribute('data-status')).toBe('retrying');
        expect(rows[0].hasAttribute('open')).toBe(false);
        expect(rows[0].textContent).toContain('trying another way');
    });

    it('a failure the turn ended with is counted, once the turn has ended', () => {
        const msg = (isStreaming: boolean) => ({
            isStreaming,
            toolHistory: [done('gmail_send', { to: 'x@y.z' })],
            toolResults: [{ name: 'gmail_send', result: { error: 'Gmail is not connected for this user.' } }],
        });
        const { rerender } = render(asMember(<ChatActivity msg={msg(true)} />));
        expect(screen.getByTestId('chat-activity-row').hasAttribute('open')).toBe(false);
        expect(screen.queryByText('1 failed')).toBeNull();
        rerender(asMember(<ChatActivity msg={msg(false)} />));
        expect(screen.getByText('1 failed')).toBeTruthy();
    });

    it('a session skill row carries the skill step name', () => {
        render(<ChatActivity
            msg={{ toolHistory: [done('activate_session_skill', { skill_ids: ['s2'] })] }}
            sessionSkills={[{ id: 's2', name: 'Draft the reply', order: 2 }]}
        />);
        expect(screen.getByText('Step 2: Draft the reply')).toBeTruthy();
    });

    it('one finished step is its own line: no header counts it', () => {
        render(<ChatActivity msg={{ toolHistory: [done('agent_search', { query: 'vat rate 2026' })] }} />);
        expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(1);
        expect(screen.queryByText('What I did')).toBeNull();
    });

    it('a long list folds to its count after the turn, and opens on a click', async () => {
        const many = Array.from({ length: 5 }, (_, n) => done('agent_search', { query: `q${n}` }));
        render(<ChatActivity msg={{ toolHistory: many }} />);
        expect(screen.getByText('5 steps')).toBeTruthy();
        expect(screen.queryAllByTestId('chat-activity-row')).toHaveLength(0);
        await userEvent.click(screen.getByTestId('chat-activity-fold'));
        expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(5);
    });

    it('a step says in words what was asked and what came back; the payload waits behind Technical details', async () => {
        const user = userEvent.setup();
        render(asBuilder(<ChatActivity msg={{
            toolHistory: [done('file_read', { name: 'Letter.pdf', pages: '1-11', _internal: 'x' })],
            toolResults: [{ name: 'file_read', result: { name: 'Letter.pdf', totalPages: 11, text: '[Page 1]\nDear Daisy' } }],
        }} />));
        const detail = screen.getByTestId('chat-activity-detail');
        const asked = within(detail).getByTestId('chat-activity-asked');
        expect(asked).toHaveTextContent('File');
        expect(asked).toHaveTextContent('Letter.pdf');
        expect(asked).toHaveTextContent('Pages');
        expect(asked).not.toHaveTextContent('internal');
        // The words of the result, with their line break, not its JSON.
        expect(within(detail).getByTestId('chat-activity-came').textContent).toContain('[Page 1]\nDear Daisy');
        expect(detail.textContent).not.toContain('"totalPages"');
        await user.click(within(detail).getByTestId('chat-activity-technical'));
        expect(detail.textContent).toContain('"totalPages": 11');
    });

    it('whoever opened the technical details once finds them open the next time', async () => {
        const msg = { toolHistory: [done('agent_search', { query: 'vat' })], toolResults: [{ name: 'agent_search', result: '# Results' }] };
        const first = render(asBuilder(<ChatActivity msg={msg} />));
        expect(screen.queryByText('Input')).toBeNull();
        await userEvent.click(screen.getByTestId('chat-activity-technical'));
        first.unmount();
        resetTechnicalDetails();
        render(asBuilder(<ChatActivity msg={msg} />));
        expect(screen.getByText('Input')).toBeTruthy();
    });

    it('a member never sees the technical details or the raw payload, only the plain lines', () => {
        render(asMember(<ChatActivity msg={{
            toolHistory: [done('office_edit', { file: { name: 'a.docx' }, saveAs: 'b.docx', operations: [{ op: 'replace_text', find: 'x' }] })],
            toolResults: [{ name: 'office_edit', result: { version: 2, applied: [{ i: 0, op: 'replace_text' }] } }],
        }} />));
        const detail = screen.getByTestId('chat-activity-detail');
        expect(screen.queryByTestId('chat-activity-technical')).toBeNull();
        expect(detail.textContent).toContain('a.docx');
        expect(detail.textContent).not.toContain('Operations');
        expect(detail.textContent).not.toContain('replace_text');
        expect(detail.textContent).not.toContain('{');
    });

    it('a refusal in engine words reads as one plain sentence for a member, and the same call done later is not counted', async () => {
        const engine = 'Operations 1 and 4 both change <w:color> of a run of paragraph p1@64064eaa, to different values.';
        render(asMember(<ChatActivity msg={{
            toolHistory: [done('office_edit', { file: { name: 'a.docx' } }), done('office_edit', { file: { name: 'a.docx' } }), done('office_inspect', { view: 'outline' })],
            toolResults: [{ name: 'office_edit', result: { error: engine } }, { name: 'office_edit', result: { version: 2 } }, { name: 'office_inspect', result: { outline: [] } }],
        }} />));
        expect(screen.queryByText(/failed|mislukt/i)).toBeNull();
        await userEvent.click(screen.getByTestId('chat-activity-fold'));
        expect(screen.queryByText(/w:color/)).toBeNull();
        const rows = screen.getAllByTestId('chat-activity-row');
        expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['done', 'done', 'done']);
        expect(rows[0].textContent).toContain('after a second try');
    });

    it('a reload: a read that failed, then a look at the file the panel shows (no file named) that worked, is not counted', () => {
        // The stored turn of a Word table edit: read_file could not read the file back, office_inspect on the open file did.
        render(asMember(<ChatActivity msg={{
            toolHistory: [
                done('read_file', { name: 'Brief-rommelig-y8eo.docx' }, { resultPreview: '{"error":"The text of \\"Brief-rommelig-y8eo.docx\\" could not be read back."}', failed: true }),
                done('office_inspect', { view: 'outline' }, { resultPreview: '{"file":{"name":"Brief-rommelig-y8eo.docx","version":3},"outline":[{"id":"p1"' }),
                done('office_edit', { operations: [{ op: 'set_table_cell', table: 't1', row: 5, column: 2, text: '8' }] }, { resultPreview: '{"file":{"kind":"word","name":"Brief-rommelig-y8eo.docx","url":"/api/storage/file/x' }),
                done('office_inspect', { view: 'outline' }, { resultPreview: '{"file":{"name":"Brief-rommelig-y8eo.docx","version":4}' }),
            ],
        }} />));
        expect(screen.queryByText(/failed|mislukt/i)).toBeNull();
        expect(screen.queryByTestId('chat-activity-failed-reason')).toBeNull();
    });

    it('a failure that stayed: folded, its header says why in plain words beside the count', () => {
        render(asMember(<ChatActivity msg={{
            toolHistory: [done('agent_search', { query: 'a' }), done('gmail_send', { to: 'x@y.z' })],
            toolResults: [{ name: 'agent_search', result: '# a' }, { name: 'gmail_send', result: { error: 'Gmail is not connected for this user.' } }],
        }} />));
        expect(screen.getByText('1 failed')).toBeTruthy();
        const reason = screen.getByTestId('chat-activity-failed-reason');
        expect(reason.textContent?.length).toBeGreaterThan(0);
        expect(reason.textContent).not.toContain('{');
    });

    it('a refusal nothing made good stays a failure with a plain line, never the engine text', async () => {
        const engine = 'Operation 1 (add_conditional_format): Say which sheet to change.';
        render(asMember(<ChatActivity msg={{
            toolHistory: [done('office_edit', { file: { name: 'a.xlsx' } }), done('office_inspect', { view: 'cells' })],
            toolResults: [{ name: 'office_edit', result: { error: engine } }, { name: 'office_inspect', result: { cells: [] } }],
        }} />));
        expect(screen.getByText('1 failed')).toBeTruthy();
        await userEvent.click(screen.getByTestId('chat-activity-fold'));
        expect(screen.getAllByText('This step did not work').length).toBeGreaterThan(0);
        expect(screen.queryByText(/add_conditional_format/)).toBeNull();
    });

    it('the count is the same live and after a reload: a stored step keeps the verdict its cut-off preview lost', () => {
        const long = `{"error":"Say which file: this conversation has \\"${'a'.repeat(120)}\\" and`;
        const live = { toolHistory: [done('office_edit'), done('agent_search', { query: 'x' })], toolResults: [{ name: 'office_edit', result: { error: `Say which file: ${'a'.repeat(300)}` } }, { name: 'agent_search', result: '# r' }] };
        const stored = { toolHistory: [done('office_edit', {}, { resultPreview: long, failed: true }), done('agent_search', { query: 'x' }, { resultPreview: '# r' })] };
        const header = (msg: object) => { const { unmount } = render(asMember(<ChatActivity msg={msg} />)); const text = screen.getByText(/failed/).textContent; unmount(); return text; };
        expect(header(stored)).toBe(header(live));
    });

    describe('once the answer has finished, the list is folded', () => {
        // The reported turn: read the document, change it, make a PDF as the last call, then the final text.
        const answered = (isStreaming: boolean) => ({
            isStreaming,
            content: 'Here is the PDF.',
            toolHistory: [
                done('office_inspect', { file: { name: 'Offerte.docx' } }),
                done('office_edit', { file: { name: 'Offerte.docx' } }),
                done('document_download', { documentId: 'd1', format: 'pdf', fileName: 'Offerte.pdf' }),
            ],
            toolResults: [
                { name: 'office_inspect', result: { outline: [] } },
                { name: 'office_edit', result: { version: 2 } },
                { name: 'document_download', result: { success: true, delivered: true } },
            ],
        });
        const fold = () => screen.getByTestId('chat-activity-fold');

        it('a short list (three steps) folds to its header too', () => {
            render(<ChatActivity msg={answered(false)} />);
            expect(screen.getByText('What I did')).toBeTruthy();
            expect(screen.getByText('3 steps')).toBeTruthy();
            expect(fold().getAttribute('aria-expanded')).toBe('false');
            expect(screen.queryAllByTestId('chat-activity-row')).toHaveLength(0);
        });

        it('open while it runs, the person may fold it then, and it folds once when the turn ends', async () => {
            const user = userEvent.setup();
            const { rerender } = render(<ChatActivity msg={answered(true)} />);
            expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(3);
            await user.click(fold());
            expect(screen.queryAllByTestId('chat-activity-row')).toHaveLength(0);
            await user.click(fold());
            expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(3);
            rerender(<ChatActivity msg={answered(false)} />);
            expect(fold().getAttribute('aria-expanded')).toBe('false');
            expect(screen.queryAllByTestId('chat-activity-row')).toHaveLength(0);
            // Opened after the turn, it stays open while the message changes around it (the file card arriving).
            await user.click(fold());
            const later = { ...answered(false), content: 'Here is the PDF. It has two pages.' };
            rerender(<ChatActivity msg={later} />);
            expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(3);
        });

        it('a list with a step that failed folds as well; its header says how many failed', () => {
            render(<ChatActivity msg={{
                toolHistory: [done('agent_search', { query: 'a' }), done('gmail_send', { to: 'x@y.z' }), done('agent_search', { query: 'b' }), done('agent_search', { query: 'c' })],
                toolResults: [{ name: 'agent_search', result: '# a' }, { name: 'gmail_send', result: { error: 'Gmail is not connected for this user.' } }, { name: 'agent_search', result: '# b' }, { name: 'agent_search', result: '# c' }],
            }} />);
            expect(screen.getByText('1 failed')).toBeTruthy();
            expect(fold().getAttribute('aria-expanded')).toBe('false');
            expect(screen.queryAllByTestId('chat-activity-row')).toHaveLength(0);
        });
    });
});
