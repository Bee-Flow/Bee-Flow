import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedControl } from './SegmentedControl';

const VIEWS = [{ id: 'list', label: 'List' }, { id: 'board', label: 'Board' }] as const;

function Harness({ onChange = () => {} }: { onChange?: (id: string) => void }) {
    const [view, setView] = useState<'list' | 'board'>('list');
    return <SegmentedControl options={VIEWS} value={view} label="View" onChange={(id) => { setView(id); onChange(id); }} />;
}

describe('ui/SegmentedControl', () => {
    it('is a radio group with the chosen option checked', () => {
        render(<Harness />);
        expect(screen.getByRole('radiogroup', { name: 'View' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'List' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'false');
    });

    it('chooses by click and by arrow key', async () => {
        const onChange = vi.fn();
        const user = userEvent.setup();
        render(<Harness onChange={onChange} />);
        await user.click(screen.getByRole('radio', { name: 'Board' }));
        expect(onChange).toHaveBeenLastCalledWith('board');
        await user.keyboard('{ArrowLeft}');
        expect(onChange).toHaveBeenLastCalledWith('list');
        expect(screen.getByRole('radio', { name: 'List' })).toHaveFocus();
    });
});

describe('ui/SegmentedControl with nothing chosen', () => {
    it('can still be reached from the keyboard, on its first option', async () => {
        const user = userEvent.setup();
        render(<SegmentedControl options={VIEWS} value={'' as 'list'} label="View" onChange={() => {}} />);
        await user.tab();
        expect(screen.getByRole('radio', { name: 'List' })).toHaveFocus();
        expect(screen.getAllByRole('radio').every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    });
});
