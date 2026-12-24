import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ChatHome from './ChatHome';
import { dayPartOf, firstNameOf } from './greeting';

const at = (h: number) => () => new Date(2026, 10, 27, h, 15);

describe('ChatHome', () => {
    it('shows the same greeting and the same four chips on five visits in a row', () => {
        const seen: string[] = [];
        for (let i = 0; i < 5; i++) {
            render(<ChatHome userName="Lid Testkantoor" onChip={vi.fn()} now={at(15)}><div data-testid="composer" /></ChatHome>);
            const chips = screen.getAllByRole('button').map(b => b.textContent).join('|');
            seen.push(`${screen.getByRole('heading', { level: 1 }).textContent}#${chips}`);
            cleanup();
        }
        expect(new Set(seen).size).toBe(1);
        expect(seen[0]).toBe('Good afternoon, Lid. How can I help?#Ask about a document|Summarise a meeting|Fill in a template|Create an image');
    });

    it('has no "Fill in a template" chip where there is no template to fill in', () => {
        render(<ChatHome onChip={vi.fn()} canFillTemplate={false}><div /></ChatHome>);
        expect(screen.queryByTestId('starter-chip-template')).toBeNull();
        expect(screen.getByTestId('starter-chip-document')).toBeInTheDocument();
    });

    it('a chip asks the page to open its picker; a chip that cannot work here is off', async () => {
        const user = userEvent.setup();
        const onChip = vi.fn();
        render(<ChatHome onChip={onChip} disabledChips={['document']} now={at(9)}><div /></ChatHome>);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Good morning.');
        await user.click(screen.getByTestId('starter-chip-image'));
        expect(onChip).toHaveBeenCalledWith('image');
        expect(screen.getByTestId('starter-chip-document')).toBeDisabled();
    });

    it('preserves keyboard focus and the visit greeting when the available actions change', async () => {
        const user = userEvent.setup();
        const before = vi.fn();
        const after = vi.fn();
        const { rerender } = render(
            <ChatHome onChip={before} now={at(9)} disabledChips={['document']} disabledReason="Files unavailable">
                <textarea aria-label="Draft" />
            </ChatHome>,
        );
        expect(screen.getByTestId('starter-chip-document')).toHaveAttribute('title', 'Files unavailable');
        await user.tab();
        expect(screen.getByRole('textbox')).toHaveFocus();
        await user.tab();
        const meeting = screen.getByTestId('starter-chip-meeting');
        expect(meeting).toHaveFocus();
        rerender(
            <ChatHome onChip={after} now={at(18)} userName="Riley Example" canCreateImage={false}>
                <textarea aria-label="Draft" />
            </ChatHome>,
        );
        expect(meeting).toHaveFocus();
        expect(screen.getByRole('heading')).toHaveTextContent('Good morning, Riley.');
        expect(screen.queryByTestId('starter-chip-image')).toBeNull();
        await user.keyboard('{Enter}');
        expect(after).toHaveBeenCalledExactlyOnceWith('meeting');
        expect(before).not.toHaveBeenCalled();
    });

    it('hides "Waiting for you" while it is empty, and shows it when something waits', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        const { rerender } = render(<ChatHome onChip={vi.fn()}><div /></ChatHome>);
        expect(screen.queryByTestId('chat-home-waiting')).not.toBeInTheDocument();
        rerender(<ChatHome onChip={vi.fn()} waiting={[{ id: 'w1', title: 'Send the weekly summary?', onOpen }]}><div /></ChatHome>);
        await user.click(screen.getByRole('button', { name: 'Send the weekly summary?' }));
        expect(onOpen).toHaveBeenCalled();
    });
});

describe('greeting and Continue helpers', () => {
    it('splits the day in three and greets by first name', () => {
        expect([at(4)(), at(5)(), at(12)(), at(18)()].map(dayPartOf)).toEqual(['evening', 'morning', 'afternoon', 'evening']);
        expect(firstNameOf('  Lid Testkantoor ')).toBe('Lid');
        expect(firstNameOf('')).toBeNull();
    });
});
