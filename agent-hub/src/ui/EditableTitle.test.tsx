import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PageHeader } from './PageHeader';

describe('a page header whose title can be renamed', () => {
    it('renames where the title stands: click, type, Enter', async () => {
        const onRename = vi.fn();
        render(<PageHeader title="Untitled page" crumbs={[{ label: 'Documents' }]} onRename={onRename} />);
        await userEvent.click(screen.getByRole('button', { name: 'Untitled page' }));
        const field = screen.getByRole('textbox', { name: 'Name' });
        await userEvent.clear(field);
        await userEvent.type(field, '  Plan   B {Enter}');
        expect(onRename).toHaveBeenCalledExactlyOnceWith('Plan B');
        expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    });

    it('Escape and an empty name keep the old name', async () => {
        const onRename = vi.fn();
        render(<PageHeader title="Plan A" onRename={onRename} />);
        await userEvent.click(screen.getByRole('button', { name: 'Plan A' }));
        await userEvent.type(screen.getByRole('textbox'), ' changed{Escape}');
        await userEvent.click(screen.getByRole('button', { name: 'Plan A' }));
        await userEvent.clear(screen.getByRole('textbox'));
        await userEvent.tab();
        expect(onRename).not.toHaveBeenCalled();
    });

    it('is plain text for a reader', () => {
        render(<PageHeader title="Plan A" />);
        expect(screen.getByRole('heading', { name: 'Plan A' })).toBeInTheDocument();
        expect(screen.queryByTestId('editable-title')).not.toBeInTheDocument();
    });
});
