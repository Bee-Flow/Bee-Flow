import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Drawer } from './Drawer';

function Harness() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Sources</button>
            <Drawer open={open} onClose={() => setOpen(false)} title="Sources of this answer">
                <p>Offerte Jansen.pdf</p>
            </Drawer>
        </>
    );
}

describe('ui/Drawer', () => {
    it('opens a named panel on the right, 400 px wide', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Sources' }));
        const drawer = screen.getByRole('dialog', { name: 'Sources of this answer' });
        expect(drawer).toHaveTextContent('Offerte Jansen.pdf');
        // One width utility only: w-full next to w-[400px] was a coin toss decided by stylesheet order,
        // and w-full won, so the drawer covered the whole screen. Full width, capped at 400 px.
        const widths = drawer.className.split(/\s+/).filter((c) => /^w-/.test(c));
        expect(widths).toEqual(['w-full']);
        expect(drawer.className).toContain('max-w-[400px]');
    });

    it('closes with its close button and with Escape, the focus back on the opener', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Sources' }));
        await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('button', { name: 'Sources' })).toHaveFocus();

        await user.click(screen.getByRole('button', { name: 'Sources' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('on a phone, with a back label, closes with a back arrow that has the focus first', async () => {
        const phone = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
            matches: query.includes('max-width'), media: query, onchange: null,
            addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
        }) as MediaQueryList);
        try {
            const user = userEvent.setup();
            const onClose = vi.fn();
            render(<Drawer open onClose={onClose} title="Files" backLabel="Back to the chat"><p>x</p></Drawer>);
            const back = screen.getByRole('button', { name: 'Back to the chat' });
            expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
            expect(document.activeElement).toBe(back);
            await user.click(back);
            expect(onClose).toHaveBeenCalled();
        } finally {
            phone.mockRestore();
        }
    });
});
