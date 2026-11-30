import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Card } from './Card';

describe('ui/Card', () => {
    it('is one button when it can be picked, and says when it is picked', async () => {
        const onSelect = vi.fn();
        render(<Card title="Quote" description="A quote with your prices" onSelect={onSelect} selected />);
        const card = screen.getByRole('button', { name: /Quote/ });
        expect(card).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(card);
        expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('has a border or a tint, never a shadow', () => {
        const { container } = render(<><Card title="Outline" /><Card title="Tinted" tone="tinted" /></>);
        for (const card of Array.from(container.children)) expect(card.className).not.toMatch(/shadow/);
        expect(screen.queryByRole('button')).toBeNull();
    });
});
