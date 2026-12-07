import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { ComponentProps } from 'react';
import { partial } from '@/test/mocks';
import HowIGotThisAnswer from './HowIGotThisAnswer';

/**
 * "How I got this answer" under a finished answer: a light box with the depth, the model and what was kept from the
 * AI on its line, and behind it the actions the AI took, told by the same rows as the live step list.
 */
type Msg = ComponentProps<typeof HowIGotThisAnswer>['msg'];
const done = (name: string, args = {}, extra = {}) => ({ name, args, status: 'done', startTime: 1000, endTime: 1750, ...extra });
const answer = (over = {}) => partial<Msg>({ id: 'a1', role: 'assistant', content: 'The answer.', modelId: 'vendor/model-1', autoSelectedTier: 'fast', ...over });

const searched = {
    toolHistory: [
        done('agent_search', { query: 'weather Utrecht' }, { sources: [{ title: 'A', url: 'https://example.org/a' }, { title: 'B', url: 'https://example.org/b' }] }),
        done('read_url', { url: 'https://example.org/a' }),
    ],
};

const fold = () => screen.getByTestId('answer-trace-fold');

describe('How I got this answer', () => {
    it('is a titled box with the depth Auto picked, the model and the privacy chip on its line', () => {
        render(<HowIGotThisAnswer msg={answer({ tokenisationInfo: { count: 2, action: 'protected' } })} idx={0} allMessages={[]} />);
        const box = screen.getByTestId('answer-trace');
        expect(within(box).getByText('How I got this answer')).toBeInTheDocument();
        expect(within(box).getByText(/Auto → /)).toBeInTheDocument();
        expect(within(box).getByTestId('answer-model')).toHaveTextContent('model-1');
        expect(within(box).getByTestId('answer-privacy-chip')).toHaveTextContent('2 hidden from the AI');
    });

    it('with nothing behind it, is no disclosure: no button and no caret onto nothing', () => {
        render(<HowIGotThisAnswer msg={answer()} idx={0} allMessages={[]} />);
        expect(screen.getByTestId('answer-trace')).toBeInTheDocument();
        expect(screen.queryByTestId('answer-trace-fold')).toBeNull();
    });

    it('says how many actions the AI took, counted like the step list, without a tool count or seconds', () => {
        render(<HowIGotThisAnswer msg={answer(searched)} idx={0} allMessages={[]} withSteps />);
        expect(fold()).toHaveTextContent('2 actions');
        expect(screen.queryByText(/tool/)).toBeNull();
        expect(screen.queryByText(/\d+(\.\d+)?s\b/)).toBeNull();
    });

    it('is a disclosure a keyboard and a screen reader can use, that opens to the actions in order', async () => {
        const user = userEvent.setup();
        render(<HowIGotThisAnswer msg={answer(searched)} idx={0} allMessages={[]} withSteps />);
        expect(fold().tagName).toBe('BUTTON');
        expect(fold()).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByTestId('answer-trace-body')).not.toBeVisible();
        expect(screen.queryAllByTestId('chat-activity-row')).toHaveLength(0);
        fold().focus();
        await user.keyboard('{Enter}');
        expect(fold()).toHaveAttribute('aria-expanded', 'true');
        const actions = screen.getByTestId('answer-actions');
        expect(actions).toBeVisible();
        expect(fold().getAttribute('aria-controls')).toBe(screen.getByTestId('answer-trace-body').id);
        const rows = within(actions).getAllByTestId('chat-activity-row');
        expect(rows).toHaveLength(2);
        // The search says what it looked for and how much came back, as its live row does.
        expect(rows[0]).toHaveTextContent('weather Utrecht');
        expect(rows[0]).toHaveTextContent('2 results');
    });

    it('lets each action open its own detail, as the live row does', async () => {
        const user = userEvent.setup();
        render(<HowIGotThisAnswer msg={answer({ toolHistory: [done('file_read', { name: 'Letter.pdf' })], toolResults: [{ name: 'file_read', result: { name: 'Letter.pdf', text: 'Dear Daisy' } }] })} idx={0} allMessages={[]} withSteps />);
        await user.click(fold());
        const row = screen.getByTestId('chat-activity-row');
        expect(row.tagName).toBe('DETAILS');
        expect(within(row).getByTestId('chat-activity-detail')).toBeInTheDocument();
    });

    it('a change that was not made stands on the line, not only behind the fold', () => {
        render(<HowIGotThisAnswer
            msg={answer({ toolHistory: [done('office_edit', { file: { name: 'a.xlsx' } })], toolResults: [{ name: 'office_edit', result: { error: 'no sheet' } }] })}
            idx={0} allMessages={[]} withSteps
        />);
        expect(screen.getByTestId('answer-trace-problems')).toHaveTextContent('1 change not made');
    });

    it('closed, says which change was not made in words beside the count; open, leaves that to the row', async () => {
        const user = userEvent.setup();
        render(<HowIGotThisAnswer
            msg={answer({ toolHistory: [done('office_edit', { file: { name: 'Budget.xlsx' } })], toolResults: [{ name: 'office_edit', result: { error: 'no sheet' } }] })}
            idx={0} allMessages={[]} withSteps
        />);
        const reason = screen.getByTestId('answer-trace-failed-reason');
        expect(reason).toHaveTextContent('Could not change Budget.xlsx');
        expect(reason).toHaveAttribute('title', 'Could not change Budget.xlsx');
        await user.click(fold());
        expect(screen.queryByTestId('answer-trace-failed-reason')).toBeNull();
    });

    it('a search that never worked is said calmly on the line: the answer did not come from the web', () => {
        render(<HowIGotThisAnswer
            msg={answer({ toolHistory: [done('agent_search', { query: 'a' }, { failed: true }), done('read_url', { url: 'https://example.org/a' }, { sources: [{ title: 'A', url: 'https://example.org/a' }] })] })}
            idx={0} allMessages={[]} withSteps
        />);
        expect(screen.getByTestId('answer-trace-no-search')).toHaveTextContent('Could not search the internet');
        expect(screen.queryByTestId('answer-trace-problems')).toBeNull();
    });

    it('a search that worked says nothing about the internet', () => {
        render(<HowIGotThisAnswer msg={answer(searched)} idx={0} allMessages={[]} withSteps />);
        expect(screen.queryByTestId('answer-trace-no-search')).toBeNull();
    });

    it('without the steps handed to it, counts and lists none (they are shown above the answer then)', () => {
        render(<HowIGotThisAnswer msg={answer(searched)} idx={0} allMessages={[]} />);
        expect(screen.queryByText(/action/)).toBeNull();
        expect(screen.queryByTestId('answer-actions')).toBeNull();
    });
});
