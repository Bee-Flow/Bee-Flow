import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { partial } from '@/test/mocks';
import ChatActivity from './ChatActivity';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { ComponentProps, ReactNode } from 'react';

/**
 * The chat's step line: the same tool_start/tool_end shape useChatEngine's handlers write into `msg.toolHistory`.
 * One line while the turn runs (what is happening now), one sentence after it (what was done), the steps behind it.
 */
const done = (name: string, args = {}, extra = {}) => ({ name, args, status: 'done', startTime: 1000, endTime: 1750, ...extra });
const running = (name: string, args = {}) => ({ name, args, status: 'running', startTime: 1000 });
const NOT_CONNECTED = { error: 'Gmail is not connected for this user.' };

type User = ComponentProps<typeof SessionProvider>['user'];
/** Who builds in Studio sees the raw input and result; a member does not. */
const asBuilder = (children: ReactNode) => <SessionProvider user={partial<NonNullable<User>>({ isAdmin: true })}>{children}</SessionProvider>;
const asMember = (children: ReactNode) => <SessionProvider user={partial<NonNullable<User>>({ permissions: [] })}>{children}</SessionProvider>;

const open = () => userEvent.click(screen.getByTestId('chat-activity-fold'));
const rowsShown = () => screen.queryAllByTestId('chat-activity-row');

describe('ChatActivity', () => {
    it('renders nothing without tool calls, and never for sequential thinking alone', () => {
        expect(render(<ChatActivity msg={{}} />).container.firstChild).toBeNull();
        expect(render(<ChatActivity msg={{ toolHistory: [done('sequentialthinking')] }} />).container.firstChild).toBeNull();
    });

    describe('while the turn runs', () => {
        it('is one line that says what is happening now and which step it is; the list is folded behind it', () => {
            const { container } = render(<ChatActivity msg={{ isStreaming: true, toolHistory: [done('agent_search', { query: 'a' }), running('office_edit', { file: { name: 'Budget.xlsx' }, operations: [{ op: 'set_cells' }] })] }} />);
            expect(container.querySelector('[data-testid="chat-activity"]')!.hasAttribute('data-running')).toBe(true);
            const current = screen.getByTestId('chat-activity-current');
            expect(current.textContent).toContain('Budget.xlsx');
            expect(screen.getByText('step 2')).toBeTruthy();
            expect(rowsShown()).toHaveLength(0);
        });

        it('shows a call the model is still writing as the step going on', () => {
            render(<ChatActivity msg={{ isStreaming: true, toolHistory: [{ name: 'create_word_document', status: 'preparing' }] }} />);
            expect(screen.getByTestId('chat-activity-current').textContent).toContain('Making a Word document');
            expect(screen.getByText('step 1')).toBeTruthy();
        });

        it('between steps says that it is working, and how many steps were taken', () => {
            render(<ChatActivity msg={{ isStreaming: true, toolHistory: [done('agent_search'), done('agent_search')] }} />);
            expect(screen.getByTestId('chat-activity-current').textContent).toContain('Working');
            expect(screen.getByText('2 steps')).toBeTruthy();
        });

        it('opens to the steps on a click and stays open when the turn ends', async () => {
            const history = [done('agent_search', { query: 'a' }), done('read_url', { url: 'https://example.org' })];
            const { rerender } = render(<ChatActivity msg={{ isStreaming: true, toolHistory: [...history, running('file_read')] }} />);
            await open();
            expect(rowsShown().map(r => r.getAttribute('data-status'))).toEqual(['done', 'done', 'running']);
            rerender(<ChatActivity msg={{ isStreaming: false, toolHistory: [...history, done('file_read')] }} />);
            expect(rowsShown()).toHaveLength(3);
        });

        it('a failed step is not a failure yet: the assistant may still try another way', async () => {
            render(asMember(<ChatActivity msg={{
                isStreaming: true,
                toolHistory: [done('office_edit', { file: { name: 'Offerte.pdf' } }), running('create_document', { docType: 'quote' })],
                toolResults: [{ name: 'office_edit', result: NOT_CONNECTED }],
            }} />));
            expect(screen.queryByTestId('chat-activity-problems')).toBeNull();
            await open();
            const rows = rowsShown();
            expect(rows[0].getAttribute('data-status')).toBe('retrying');
            expect(rows[0].textContent).toContain('trying another way');
        });
    });

    describe('after the turn', () => {
        it('says what was searched, read and changed instead of counting steps', () => {
            const sources = [{ title: 'One', url: 'https://one.example/a' }, { title: 'Two', url: 'https://two.example/b' }];
            render(<ChatActivity msg={{ toolHistory: [
                done('agent_search', { query: 'a' }, { sources }),
                done('office_inspect', { file: { name: 'Budget.xlsx' }, view: 'cells' }),
                done('office_inspect', { file: { name: 'Budget.xlsx' }, view: 'cells' }),
                done('office_edit', { file: { name: 'Budget.xlsx' }, operations: [{ op: 'set_cells' }] }),
            ] }} />);
            expect(screen.getByTestId('chat-activity-summary').textContent).toBe('Searched the web · 2 sources · read Budget.xlsx · changed Budget.xlsx');
            expect(rowsShown()).toHaveLength(0);
            expect(screen.queryByText(/steps/)).toBeNull();
        });

        it('one finished step is its own line: no sentence repeats it', () => {
            render(<ChatActivity msg={{ toolHistory: [done('agent_search', { query: 'vat rate 2026' })] }} />);
            expect(rowsShown()).toHaveLength(1);
            expect(screen.queryByTestId('chat-activity-summary')).toBeNull();
        });

        it('opens to one row per step, with what it was asked', async () => {
            render(<ChatActivity msg={{ toolHistory: [done('agent_search', { query: 'vat rate 2026' }), done('file_read', { path: '/Invoices/Q3.pdf' })] }} />);
            await open();
            const rows = rowsShown();
            expect(rows).toHaveLength(2);
            expect(within(rows[0].querySelector('summary')!).getByText('vat rate 2026')).toBeTruthy();
            expect(within(rows[1].querySelector('summary')!).getByText('/Invoices/Q3.pdf')).toBeTruthy();
            // What a step did, not how many milliseconds it took.
            expect(screen.queryAllByTestId('duration-pill')).toHaveLength(0);
        });

        it('folds the steps on one file into one row that opens to them', async () => {
            const read = () => done('office_inspect', { file: { name: 'Budget.xlsx' }, view: 'cells' });
            render(<ChatActivity msg={{ toolHistory: [read(), read(), read(), done('agent_search', { query: 'a' })] }} />);
            await open();
            const group = screen.getByTestId('chat-activity-run');
            expect(group.textContent).toContain('Read Budget.xlsx · 3 times');
            expect(rowsShown()).toHaveLength(1);
            await userEvent.click(within(group).getByRole('button'));
            expect(rowsShown()).toHaveLength(4);
        });

        it('a stopped stream leaves the unfinished row unticked, and a call that was never run leaves no row', async () => {
            render(<ChatActivity msg={{ isStreaming: false, toolHistory: [running('file_read'), done('agent_search'), { name: 'create_word_document', status: 'preparing' }] }} />);
            await open();
            expect(rowsShown().map(r => r.getAttribute('data-status'))).toEqual(['interrupted', 'done']);
        });

        it('a session skill row carries the skill step name', () => {
            render(<ChatActivity
                msg={{ toolHistory: [done('activate_session_skill', { skill_ids: ['s2'] })] }}
                sessionSkills={[{ id: 's2', name: 'Draft the reply', order: 2 }]}
            />);
            expect(screen.getByText('Step 2: Draft the reply')).toBeTruthy();
        });
    });

    describe('a step that failed', () => {
        it('a failed look-up the answer did not need is a quiet detour: no warning, not in the sentence', async () => {
            render(asMember(<ChatActivity msg={{
                toolHistory: [done('agent_search', { query: 'a' }, { failed: true }), done('read_url', { url: 'https://example.org/a' }, { sources: [{ title: 'A', url: 'https://example.org/a' }] })],
            }} />));
            expect(screen.queryByTestId('chat-activity-problems')).toBeNull();
            expect(screen.queryByText(/failed/)).toBeNull();
            expect(screen.getByTestId('chat-activity-summary').textContent).toBe('Read example.org');
            // No search worked, so the answer did not come from a search: said calmly.
            expect(screen.getByTestId('chat-activity-no-search').textContent).toBe('Could not search the internet');
            await open();
            const rows = rowsShown();
            expect(rows[0].getAttribute('data-status')).toBe('detour');
            expect(rows[0].textContent).toContain('Tried another way');
            expect(rows[0].hasAttribute('open')).toBe(false);
        });

        it('a change that was not made is the warning, with which file in plain words', () => {
            const engine = 'Operation 1 (add_conditional_format): Say which sheet to change.';
            render(asMember(<ChatActivity msg={{
                toolHistory: [done('office_edit', { file: { name: 'a.xlsx' } }), done('office_inspect', { file: { name: 'b.xlsx' }, view: 'cells' })],
                toolResults: [{ name: 'office_edit', result: { error: engine } }, { name: 'office_inspect', result: { cells: [] } }],
            }} />));
            expect(screen.getByTestId('chat-activity-problems').textContent).toBe('1 change not made');
            expect(screen.getByTestId('chat-activity-failed-reason').textContent).toBe('Could not change a.xlsx');
            expect(screen.queryByText(/add_conditional_format/)).toBeNull();
        });

        it('its row stays closed and says why on its own line', async () => {
            render(<ChatActivity msg={{
                toolHistory: [done('agent_search', { query: 'a' }), done('gmail_send', { to: 'x@y.z' })],
                toolResults: [{ name: 'agent_search', result: '# a' }, { name: 'gmail_send', result: NOT_CONNECTED }],
            }} />);
            expect(screen.getByTestId('chat-activity-problems').textContent).toBe('1 step did not work');
            expect(screen.getByTestId('chat-activity-failed-reason').textContent).toContain('Gmail is not connected');
            await open();
            const failed = rowsShown()[1];
            expect(failed.getAttribute('data-status')).toBe('failed');
            expect(failed.hasAttribute('open')).toBe(false);
            expect(within(failed).getByTestId('chat-activity-row-reason').textContent).toContain('Gmail is not connected');
        });

        it('a failure of a step that sends is a change not made', () => {
            render(<ChatActivity msg={{
                toolHistory: [done('agent_search', { query: 'a' }), done('gmail_compose', { to: 'x@y.z' }, { effect: 'sends' })],
                toolResults: [{ name: 'agent_search', result: '# a' }, { name: 'gmail_compose', result: NOT_CONNECTED }],
            }} />);
            expect(screen.getByTestId('chat-activity-problems').textContent).toBe('1 change not made');
        });

        it('a refusal the same call then made good is not counted, and never shows the engine text', async () => {
            const engine = 'Operations 1 and 4 both change <w:color> of a run of paragraph p1@64064eaa, to different values.';
            render(asMember(<ChatActivity msg={{
                toolHistory: [done('office_edit', { file: { name: 'a.docx' } }), done('office_edit', { file: { name: 'a.docx' } }), done('office_inspect', { view: 'outline' })],
                toolResults: [{ name: 'office_edit', result: { error: engine } }, { name: 'office_edit', result: { version: 2 } }, { name: 'office_inspect', result: { outline: [] } }],
            }} />));
            expect(screen.queryByTestId('chat-activity-problems')).toBeNull();
            await open();
            await userEvent.click(within(screen.getByTestId('chat-activity-run')).getByRole('button'));
            expect(screen.queryByText(/w:color/)).toBeNull();
            const rows = rowsShown();
            expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['done', 'done', 'done']);
            expect(rows[0].textContent).toContain('after a second try');
        });

        it('a reload: a read that failed, then a look at the file the panel shows that worked, is not counted', () => {
            render(asMember(<ChatActivity msg={{
                toolHistory: [
                    done('read_file', { name: 'Brief-rommelig-y8eo.docx' }, { resultPreview: '{"error":"The text of \\"Brief-rommelig-y8eo.docx\\" could not be read back."}', failed: true }),
                    done('office_inspect', { view: 'outline' }, { resultPreview: '{"file":{"name":"Brief-rommelig-y8eo.docx","version":3},"outline":[{"id":"p1"' }),
                    done('office_edit', { operations: [{ op: 'set_table_cell', table: 't1', row: 5, column: 2, text: '8' }] }, { resultPreview: '{"file":{"kind":"word","name":"Brief-rommelig-y8eo.docx","url":"/api/storage/file/x' }),
                    done('office_inspect', { view: 'outline' }, { resultPreview: '{"file":{"name":"Brief-rommelig-y8eo.docx","version":4}' }),
                ],
            }} />));
            expect(screen.queryByTestId('chat-activity-problems')).toBeNull();
            expect(screen.queryByTestId('chat-activity-failed-reason')).toBeNull();
            expect(screen.getByTestId('chat-activity-summary').textContent).toBe('Read Brief-rommelig-y8eo.docx · changed Brief-rommelig-y8eo.docx');
        });

        it('reads the same live and after a reload: a stored step keeps the verdict its cut-off preview lost', () => {
            const long = `{"error":"Say which file: this conversation has \\"${'a'.repeat(120)}\\" and`;
            const live = { toolHistory: [done('office_edit'), done('agent_search', { query: 'x' })], toolResults: [{ name: 'office_edit', result: { error: `Say which file: ${'a'.repeat(300)}` } }, { name: 'agent_search', result: '# r' }] };
            const stored = { toolHistory: [done('office_edit', {}, { resultPreview: long, failed: true }), done('agent_search', { query: 'x' }, { resultPreview: '# r' })] };
            const header = (msg: object) => { const { unmount } = render(asMember(<ChatActivity msg={msg} />)); const text = screen.getByTestId('chat-activity-fold').textContent; unmount(); return text; };
            expect(header(stored)).toContain('1 change not made');
            expect(header(stored)).toBe(header(live));
        });
    });

    describe('an opened step', () => {
        it('says in words what was asked and what came back; the payload waits behind a click', async () => {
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
            expect(within(detail).getByTestId('chat-activity-came').textContent).toContain('[Page 1]\nDear Daisy');
            expect(detail.textContent).not.toContain('"totalPages"');
            expect(within(detail).getByTestId('chat-activity-technical').textContent).toBe('Show technical details');
            await user.click(within(detail).getByTestId('chat-activity-technical'));
            expect(detail.textContent).toContain('"totalPages": 11');
        });

        it('the technical details are a choice per step and start closed every time', async () => {
            const msg = {
                toolHistory: [done('agent_search', { query: 'vat' }), done('gmail_send', { to: 'x@y.z' })],
                toolResults: [{ name: 'agent_search', result: '# Results' }, { name: 'gmail_send', result: NOT_CONNECTED }],
            };
            const first = render(asBuilder(<ChatActivity msg={msg} />));
            await open();
            // A failed step shows no payload by itself.
            expect(screen.queryByText('Input')).toBeNull();
            const toggles = screen.getAllByTestId('chat-activity-technical');
            await userEvent.click(toggles[0]);
            expect(screen.getAllByText('Input')).toHaveLength(1);
            first.unmount();
            render(asBuilder(<ChatActivity msg={msg} />));
            await open();
            expect(screen.queryByText('Input')).toBeNull();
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

        it('a search shows the pages it found as links, not the markdown the model read', () => {
            const sources = [{ title: 'Rates 2026', url: 'https://www.example.org/rates' }, { title: '', url: 'https://news.example.com/a' }];
            render(asMember(<ChatActivity msg={{
                toolHistory: [done('agent_search', { query: 'rates' }, { sources })],
                toolResults: [{ name: 'agent_search', result: '# Search Results for: "rates"\n**Mode:** web (cloud) | **Results:** 2' }],
            }} />));
            expect(screen.getByTestId('chat-activity-row').querySelector('summary')!.textContent).toContain('2 results');
            const list = screen.getByTestId('chat-activity-sources');
            const links = within(list).getAllByRole('link');
            expect(links.map(a => a.getAttribute('href'))).toEqual(sources.map(s => s.url));
            expect(links[0].textContent).toBe('Rates 2026');
            expect(links[1].textContent).toBe('news.example.com');
            expect(links[0].getAttribute('rel')).toContain('noopener');
            expect(screen.queryByText(/\*\*Mode/)).toBeNull();
        });

        it('after a reload still names what the step listed, from the names kept with it, not from a cut fragment', () => {
            render(asMember(<ChatActivity msg={{
                toolHistory: [done('nextcloud_list_files', { path: '/Invoices' }, {
                    resultPreview: '{"files":[{"name":"Q1.pdf","size":120394,"modified":"2026-01-0',
                    summary: { items: ['Q1.pdf', 'Q2.pdf'], total: 7 }, effect: 'reads',
                })],
            }} />));
            const came = screen.getByTestId('chat-activity-came');
            expect(came.textContent).toContain('Q1.pdf');
            expect(came.textContent).toContain('Q2.pdf');
            expect(came.textContent).toContain('and 5 more');
            expect(came.textContent).not.toContain('{');
        });

        it('does not draw a source whose address is not a web address', () => {
            render(asMember(<ChatActivity msg={{
                toolHistory: [done('agent_search', { query: 'x' }, { sources: [{ title: 'Bad', url: 'javascript:alert(1)' }] })],
            }} />));
            expect(screen.queryByRole('link')).toBeNull();
        });
    });
});
