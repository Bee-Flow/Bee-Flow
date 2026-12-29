import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import WelcomeScreen from './WelcomeScreen';

describe('WelcomeScreen', () => {
    it('updates the agent and prompts without replacing the draft or its focus', async () => {
        const user = userEvent.setup();
        const previous = vi.fn();
        const current = vi.fn();
        const { rerender } = render(
            <WelcomeScreen agent={{ name: 'Helper', starter_prompts: '["Plan a trip"]' }} onSendMessage={previous}>
                <textarea aria-label="Draft" />
            </WelcomeScreen>,
        );
        expect(screen.getByRole('button', { name: 'Plan a trip' })).toBeVisible();
        const draft = screen.getByRole('textbox');
        await user.type(draft, 'Keep these notes');
        rerender(
            <WelcomeScreen agent={{ name: 'Writer', description: 'Draft a letter', starter_prompts: ['Review my notes'] }} onSendMessage={current}>
                <textarea aria-label="Draft" />
            </WelcomeScreen>,
        );
        expect(screen.getByRole('heading', { name: 'Writer' })).toBeVisible();
        expect(screen.getByText('Draft a letter')).toBeVisible();
        expect(draft).toHaveFocus();
        expect(draft).toHaveValue('Keep these notes');
        await user.tab();
        expect(screen.getByRole('button', { name: 'Review my notes' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(current).toHaveBeenCalledExactlyOnceWith('Review my notes');
        expect(previous).not.toHaveBeenCalled();
    });

    it('supports an embedded agent without a composer and ignores malformed stored prompts', async () => {
        const onSend = vi.fn();
        const agent = { name: 'Guide', config: { avatar: '🧭' }, starter_prompts: 'invalid' };
        const { rerender } = render(<WelcomeScreen agent={agent} onSendMessage={onSend} />);
        expect(screen.getByText('🧭')).toBeVisible();
        expect(screen.queryByRole('button')).toBeNull();
        rerender(<WelcomeScreen agent={{ ...agent, starter_prompts: '[null, "Where to start?"]' }} onSendMessage={onSend} />);
        await userEvent.setup().click(screen.getByRole('button'));
        expect(onSend).toHaveBeenCalledExactlyOnceWith('Where to start?');
    });
});
