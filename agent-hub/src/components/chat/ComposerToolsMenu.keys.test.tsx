import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import ComposerToolsMenu from './ComposerToolsMenu';
import { nextRow } from './composerMenuKeys';
import { visibleBand } from './composerMenuState';
import { partial } from '@/test/mocks';

/**
 * The "+" menu and the keyboard (user test: it ignored the arrow keys), as the app's other menus: opened from the
 * keyboard the first row has the focus, the arrows move round, Home and End jump, Escape closes and the "+" has the
 * focus again. And where it can be seen: a menu opened above the composer on the chat's home stays inside the
 * scrolling column under the top bar (it was cut off at the top).
 */
const ITEMS = partial<ComponentProps<typeof ComposerToolsMenu>['items']>([
    { id: 'web', label: 'Search the web', group: 'mode', kind: 'toggle', on: false, onSelect: vi.fn() },
    { id: 'memory', label: 'Memory', group: 'mode', kind: 'toggle', on: true, onSelect: vi.fn() },
    { id: 'attach', label: 'Upload files', group: 'add', kind: 'action', onSelect: vi.fn() },
]);

const menuRows = () => Array.from(screen.getByTestId('composer-tools-panel').querySelectorAll<HTMLElement>('[role^="menuitem"]'));

describe('the "+" menu with the keyboard', () => {
    it('Enter opens it on the first row; the arrows move round, Home and End jump; Escape closes back to the "+"', async () => {
        const user = userEvent.setup();
        render(<ComposerToolsMenu items={ITEMS} />);
        const plus = screen.getByTestId('composer-tools-button');
        plus.focus();
        await user.keyboard('{Enter}');
        const rows = menuRows();
        expect(rows[0]).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(rows[1]).toHaveFocus();
        await user.keyboard('{End}');
        expect(rows[rows.length - 1]).toHaveFocus();
        await user.keyboard('{ArrowDown}');
        expect(rows[0]).toHaveFocus();
        await user.keyboard('{ArrowUp}');
        expect(rows[rows.length - 1]).toHaveFocus();
        await user.keyboard('{Home}');
        expect(rows[0]).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByTestId('composer-tools-panel')).toBeNull();
        expect(plus).toHaveFocus();
    });

    it('ArrowDown on the "+" opens it too; a mouse click leaves the focus on the "+"', async () => {
        const user = userEvent.setup();
        render(<ComposerToolsMenu items={ITEMS} />);
        const plus = screen.getByTestId('composer-tools-button');
        plus.focus();
        await user.keyboard('{ArrowDown}');
        expect(menuRows()[0]).toHaveFocus();
        await user.keyboard('{Escape}');
        await user.click(plus);
        expect(screen.getByTestId('composer-tools-panel')).toBeInTheDocument();
        expect(plus).toHaveFocus();
    });

    it('nextRow goes round and jumps', () => {
        expect(nextRow('ArrowDown', 2, 3)).toBe(0);
        expect(nextRow('ArrowUp', 0, 3)).toBe(2);
        expect(nextRow('ArrowDown', -1, 3)).toBe(0);
        expect(nextRow('End', 0, 3)).toBe(2);
        expect(nextRow('x', 0, 3)).toBeNull();
    });
});

describe('where the menu can be seen', () => {
    it('is the window cut by the scrolling boxes around the button', () => {
        const column = document.createElement('div');
        column.style.overflowY = 'auto';
        const button = document.createElement('button');
        column.appendChild(button);
        document.body.appendChild(column);
        const rect = vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ top: 48, bottom: 600, height: 552, left: 0, right: 900, width: 900, x: 0, y: 48, toJSON: () => ({}) } as DOMRect);
        try {
            expect(visibleBand(button, 600)).toEqual({ top: 48, bottom: 600 });
        } finally {
            rect.mockRestore();
            column.remove();
        }
    });
});
