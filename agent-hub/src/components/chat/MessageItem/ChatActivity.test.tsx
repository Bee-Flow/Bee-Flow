import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, it, expect } from 'vitest';
import ChatActivity from './ChatActivity';
import { resetTechnicalDetails } from './toolDetailPref';

/**
 * The chat's activity card, modelled on automation/Builder/chat/
 * BuilderActivity.test.jsx: the same tool_start/tool_end shape
 * useChatEngine/sseEvents.js writes into `msg.toolHistory`.
 */
const done = (name: string, args = {}, extra = {}) => ({ name, args, status: 'done', startTime: 1000, endTime: 1750, ...extra });
const running = (name: string, args = {}) => ({ name, args, status: 'running', startTime: 1000 });

describe('ChatActivity', () => {
    beforeEach(() => { window.localStorage.clear(); resetTechnicalDetails(); });

    it('renders nothing without tool calls, and never for sequential thinking alone', () => {
        expect(render(<ChatActivity msg={{}} />).container.firstChild).toBeNull();
        expect(render(<ChatActivity msg={{ toolHistory: [done('sequentialthinking')] }} />).container.firstChild).toBeNull();
    });

    it('one row per call, named by the tool, with what it was asked', () => {
        render(<ChatActivity msg={{ toolHistory: [done('agent_search', { query: 'vat rate 2026' }), done('file_read', { path: '/Invoices/Q3.pdf' })] }} />);
        const rows = screen.getAllByTestId('chat-activity-row');
        expect(rows).toHaveLength(2);
        expect(screen.getByText('Searched the internet')).toBeTruthy();
        // On the row's line, and again behind its chevron as what was asked.
        expect(within(rows[0].querySelector('summary')!).getByText('vat rate 2026')).toBeTruthy();
        expect(within(rows[1].querySelector('summary')!).getByText('/Invoices/Q3.pdf')).toBeTruthy();
        expect(screen.getByText('Steps taken')).toBeTruthy();
        expect(screen.getByText('2 steps')).toBeTruthy();
        // The chat measures, so the duration is shown — per row and summed.
        expect(screen.getAllByTestId('duration-pill').length).toBeGreaterThanOrEqual(2);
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

    it('a refusal opens with its reason in words and is counted in the header', () => {
        render(<ChatActivity msg={{
            toolHistory: [done('gmail_send', { to: 'x@y.z' })],
            toolResults: [{ name: 'gmail_send', result: { error: 'Gmail is not connected for this user.' } }],
        }} />);
        expect(screen.getAllByText(/Gmail is not connected/).length).toBeGreaterThan(0);
        expect(screen.getByText('1 failed')).toBeTruthy();
        expect(screen.getByTestId('chat-activity-row').hasAttribute('open')).toBe(true);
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
        expect(screen.queryByText('Steps taken')).toBeNull();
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
        render(<ChatActivity msg={{
            toolHistory: [done('file_read', { name: 'Letter.pdf', pages: '1-11', _internal: 'x' })],
            toolResults: [{ name: 'file_read', result: { name: 'Letter.pdf', totalPages: 11, text: '[Page 1]\nDear Daisy' } }],
        }} />);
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
        const first = render(<ChatActivity msg={msg} />);
        expect(screen.queryByText('Input')).toBeNull();
        await userEvent.click(screen.getByTestId('chat-activity-technical'));
        first.unmount();
        resetTechnicalDetails();
        render(<ChatActivity msg={msg} />);
        expect(screen.getByText('Input')).toBeTruthy();
    });
});
