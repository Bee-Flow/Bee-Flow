import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Menu, useRowContextMenu } from './Menu';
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
        // The keyboard's item has the app's one focus ring, not only a grey band.
        expect(screen.getByRole('menuitem', { name: 'Rename' }).className).toContain('focus-visible:outline-[color:var(--ui-focus)]');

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

    it('a choice is checked items: the chosen one says so, the arrow keys reach them, and choosing one closes the menu', async () => {
        const user = userEvent.setup();
        const advanced = vi.fn();
        render(<Menu items={[
            { id: 'templates', label: 'Templates', onSelect: () => {} },
            { id: 'bee', label: 'Talk to Bee', group: 'View', checked: true, onSelect: () => {} },
            { id: 'advanced', label: 'Advanced', group: 'View', checked: false, onSelect: advanced },
        ]} />);
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByRole('menuitemradio', { name: 'Talk to Bee' })).toBeChecked();
        expect(screen.getByRole('menuitemradio', { name: 'Advanced' })).not.toBeChecked();
        await user.keyboard('{ArrowDown}{ArrowDown}');
        expect(screen.getByRole('menuitemradio', { name: 'Advanced' })).toHaveFocus();
        await user.keyboard('{Enter}');
        expect(advanced).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('menu')).toBeNull();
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

describe('useRowContextMenu', () => {
    function Row({ onPick }: { onPick: () => void }) {
        const { onContextMenu, menu } = useRowContextMenu([{ id: 'edit', label: 'Edit', onSelect: onPick }]);
        return <div data-testid="row" onContextMenu={onContextMenu}>Row{menu}</div>;
    }

    it('opens the row\'s items on right-click and runs the one chosen', async () => {
        const onPick = vi.fn();
        render(<Row onPick={onPick} />);
        expect(screen.queryByRole('menu')).toBeNull();
        fireEvent.contextMenu(screen.getByTestId('row'), { clientX: 10, clientY: 20 });
        await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
        expect(onPick).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('leaves the browser\'s own menu for a row without items', () => {
        function Empty() {
            const { onContextMenu, menu } = useRowContextMenu([]);
            return <div data-testid="row" onContextMenu={onContextMenu}>Row{menu}</div>;
        }
        render(<Empty />);
        expect(fireEvent.contextMenu(screen.getByTestId('row'))).toBe(true);
    });
});
