import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import FileVersionRow from './FileVersionRow';

const renderRow = (onOpen = vi.fn(), menu = vi.fn()) => {
    render(
        <ul>
            <FileVersionRow id="f1" name="Plan.docx" kind="word" origin={null} versions={[]} onOpen={onOpen} calm
                trailing={<span data-row-menu><button type="button" onClick={menu}>More actions for Plan.docx</button></span>} />
        </ul>,
    );
    return { onOpen, menu };
};

describe('a file row and the mouse habits of a file app', () => {
    it('a double-click opens the row once: its second click must not open what moved under the pointer', async () => {
        const { onOpen } = renderRow();
        await userEvent.setup().dblClick(screen.getByRole('button', { name: 'Plan.docx' }));
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('a right-click opens the row\'s own menu', async () => {
        const { menu, onOpen } = renderRow();
        await userEvent.setup().pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Plan.docx' }) });
        expect(menu).toHaveBeenCalledTimes(1);
        expect(onOpen).not.toHaveBeenCalled();
    });
});
