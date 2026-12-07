import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import MessageItem from './index';

const base = { id: 'a1', role: 'assistant', content: 'The reproductive role of the', isStreaming: false };

describe('an answer the person stopped', () => {
    it('says it was stopped and offers to continue, on the last answer', async () => {
        const onContinue = vi.fn();
        const msg = { ...base, stopped: true };
        render(<MessageItem idx={0} msg={msg} allMessages={[msg]} onContinue={onContinue} />);
        expect(screen.getByTestId('answer-stopped')).toHaveTextContent('Stopped');
        await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
        expect(onContinue).toHaveBeenCalledTimes(1);
    });

    it('offers no Continue under an earlier stopped answer', () => {
        const stopped = { ...base, stopped: true };
        const later = { id: 'u2', role: 'user', content: 'Thanks' };
        render(<MessageItem idx={0} msg={stopped} allMessages={[stopped, later]} onContinue={() => {}} />);
        expect(screen.getByTestId('answer-stopped')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    });

    it('says an answer stopped at the length limit, and offers to continue', async () => {
        const onContinue = vi.fn();
        const msg = { ...base, lengthLimited: true };
        render(<MessageItem idx={0} msg={msg} allMessages={[msg]} onContinue={onContinue} />);
        expect(screen.getByTestId('answer-stopped')).toHaveTextContent('This answer stopped at the length limit.');
        await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
        expect(onContinue).toHaveBeenCalledTimes(1);
    });

    it('shows nothing extra under a finished answer', () => {
        render(<MessageItem idx={0} msg={base} allMessages={[base]} onContinue={() => {}} />);
        expect(screen.queryByTestId('answer-stopped')).toBeNull();
    });
});
