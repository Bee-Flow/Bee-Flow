import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ChatHome from './ChatHome';
import { continueRows } from './ContinueSection';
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
        expect(seen[0]).toBe('Good afternoon, Lid.#Ask about a document|Summarise a meeting|Fill in a template|Create an image');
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

    it('continues the newest chats, never a project chat', () => {
        const rows = continueRows([
            { id: 'a', updated_at: '2026-11-20T10:00:00Z' },
            { id: 'b', updated_at: '2026-11-27T10:00:00Z' },
            { id: 'p', updated_at: '2026-11-27T11:00:00Z', project_id: 'x' },
            { id: 'c', created_at: '2026-11-25T10:00:00Z' },
        ], 2);
        expect(rows.map(r => r.id)).toEqual(['b', 'c']);
    });
});
