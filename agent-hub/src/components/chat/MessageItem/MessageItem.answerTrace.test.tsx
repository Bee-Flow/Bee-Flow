import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ComponentProps } from 'react';
import { partial } from '@/test/mocks';
import MessageItem from './index';

/**
 * The steps of an answer are told once: live above it while it is written, and once it is finished only inside
 * "How I got this answer" under it (stepsPlacement.ts). An answer that failed or was cut off keeps them above.
 */
type Msg = ComponentProps<typeof MessageItem>['msg'];
const done = (name: string, args = {}, extra = {}) => ({ name, args, status: 'done', startTime: 1000, endTime: 1750, ...extra });
const steps = [done('agent_search', { query: 'weather Utrecht' }), done('read_url', { url: 'https://example.org/a' })];
const answer = (over = {}) => partial<Msg>({ id: 'a1', role: 'assistant', content: 'It will rain.', modelId: 'vendor/model-1', toolHistory: steps, ...over });

const above = () => screen.queryByTestId('chat-activity');

describe('where an answer shows its steps', () => {
    it('while it is written: live above it, and no panel yet', () => {
        render(<MessageItem idx={0} msg={answer({ isStreaming: true })} />);
        expect(above()).toBeInTheDocument();
        expect(screen.queryByTestId('answer-trace')).toBeNull();
    });

    it('once finished: only inside "How I got this answer", which says how many actions there were', async () => {
        const user = userEvent.setup();
        render(<MessageItem idx={0} msg={answer()} />);
        expect(above()).toBeNull();
        const panel = screen.getByTestId('answer-trace');
        expect(within(panel).getByTestId('answer-trace-actions')).toHaveTextContent('2 actions');
        await user.click(within(panel).getByTestId('answer-trace-fold'));
        expect(within(panel).getAllByTestId('chat-activity-row')).toHaveLength(2);
        // Told once: no second list of the same steps anywhere else on the message.
        expect(screen.getAllByTestId('chat-activity-row')).toHaveLength(2);
    });

    it('in an agent chat the same', () => {
        render(<MessageItem idx={0} msg={answer()} chatSource="agent" />);
        expect(above()).toBeNull();
        expect(screen.getByTestId('answer-trace-actions')).toHaveTextContent('2 actions');
    });

    it('a stopped answer keeps them above, beside where it stopped, and the panel does not count them again', () => {
        render(<MessageItem idx={0} msg={answer({ stopped: true })} />);
        expect(above()).toBeInTheDocument();
        expect(screen.queryByTestId('answer-trace-actions')).toBeNull();
    });

    it('a turn whose answer stopped after its work keeps them above the calm line that points at them', () => {
        render(<MessageItem idx={0} msg={answer({ content: 'The steps above were done; then the answer stopped.', interrupted: true })} />);
        expect(above()).toBeInTheDocument();
        expect(screen.queryByTestId('answer-trace-actions')).toBeNull();
    });

    it('a failed turn keeps them above, beside the error', () => {
        render(<MessageItem idx={0} msg={answer({ isError: true, content: 'Something went wrong' })} />);
        expect(above()).toBeInTheDocument();
        expect(screen.queryByTestId('answer-trace-actions')).toBeNull();
    });

    it('a finished answer without text keeps them above: there is no panel to hold them', () => {
        render(<MessageItem idx={0} msg={answer({ content: '' })} />);
        expect(above()).toBeInTheDocument();
    });
});

describe('where an answer shows its live browser preview', () => {
    const browserPreview = { sessionId: 's1', url: 'https://example.org/hours', frame: 'AAAA', ended: true };
    const preview = () => screen.queryByRole('img', { name: 'Live browser preview' });

    it('while it is written: in the answer, with the address of the page it shows', () => {
        render(<MessageItem idx={0} msg={answer({ isStreaming: true, browserPreview: { ...browserPreview, ended: false } })} />);
        expect(preview()).toBeInTheDocument();
        expect(screen.getByText('https://example.org/hours')).toBeInTheDocument();
    });

    it('the address bar never shows the task sentence', () => {
        render(<MessageItem idx={0} msg={answer({ isStreaming: true, browserPreview: { sessionId: 's1', task: 'Find the opening hours', frame: 'AAAA' } })} />);
        expect(preview()).toBeInTheDocument();
        expect(screen.queryByText('Find the opening hours')).toBeNull();
        expect(screen.getByText('Browsing…')).toBeInTheDocument();
    });

    it('once finished, with the steps in "How I got this answer": no longer in the answer', () => {
        render(<MessageItem idx={0} msg={answer({ browserPreview })} />);
        expect(screen.getByTestId('answer-trace')).toBeInTheDocument();
        expect(preview()).toBeNull();
    });

    it('a failed or stopped answer keeps it, beside the steps', () => {
        const { unmount } = render(<MessageItem idx={0} msg={answer({ isError: true, content: 'Something went wrong', browserPreview })} />);
        expect(preview()).toBeInTheDocument();
        unmount();
        render(<MessageItem idx={0} msg={answer({ stopped: true, browserPreview })} />);
        expect(preview()).toBeInTheDocument();
    });
});

