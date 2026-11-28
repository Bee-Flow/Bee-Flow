import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Menu } from './Menu';
import { Dialog } from './Dialog';

describe('ui/Menu', () => {
    it('opens a menu of actions, chooses one and closes', async () => {
        const user = userEvent.setup();
        const rename = vi.fn();
        render(<Menu items={[{ id: 'rename', label: 'Rename', onSelect: rename }, { id: 'delete', label: 'Delete', danger: true, onSelect: () => {} }]} />);

        const trigger = screen.getByRole('button', { name: 'More' });
        expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
        await user.click(trigger);
        expect(screen.getByRole('menu', { name: 'More' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Delete' }).className).toContain('text-[var(--ui-danger)]');

        await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
        expect(rename).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('heads a run of items with their group once ("Advanced")', async () => {
        const user = userEvent.setup();
        render(<Menu items={[
            { id: 'rename', label: 'Rename', onSelect: () => {} },
            { id: 'code', label: 'Edit code', group: 'Advanced', onSelect: () => {} },
            { id: 'history', label: 'History', group: 'Advanced', onSelect: () => {} },
        ]} />);
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getAllByText('Advanced')).toHaveLength(1);
        expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'Edit code', 'History']);
    });

    it('closes on Escape and gives the focus back to its trigger', async () => {
        const user = userEvent.setup();
        render(<Menu label="Meeting actions" items={[{ id: 'share', label: 'Share', onSelect: () => {} }]} />);
        await user.click(screen.getByRole('button', { name: 'Meeting actions' }));
        expect(screen.getByRole('menuitem', { name: 'Share' })).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('menu')).toBeNull();
        expect(screen.getByRole('button', { name: 'Meeting actions' })).toHaveFocus();
    });

    it('gives the focus back to its trigger when a dialog that one of its items opened closes', async () => {
        function WithDialog() {
            const [open, setOpen] = useState(false);
            return (
                <>
                    <Menu label="Project actions" items={[{ id: 'rename', label: 'Rename', onSelect: () => setOpen(true) }]} />
                    <Dialog open={open} onClose={() => setOpen(false)} title="Rename the project" />
                </>
            );
        }
        const user = userEvent.setup();
        render(<WithDialog />);
        await user.click(screen.getByRole('button', { name: 'Project actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
        expect(screen.getByRole('dialog', { name: 'Rename the project' })).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('button', { name: 'Project actions' })).toHaveFocus();
    });
});
