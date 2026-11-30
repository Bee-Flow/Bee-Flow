import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReturnFocus } from './useReturnFocus';

/** A disclosure menu that is not a Modal: its items unmount when it closes. */
function Disclosure() {
    const [open, setOpen] = useState(false);
    useReturnFocus(open);
    return (
        <>
            <button type="button" onClick={() => setOpen((v) => !v)}>Account</button>
            <button type="button">Elsewhere</button>
            {open && (
                <div onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
                    <button type="button" onClick={() => setOpen(false)}>Settings</button>
                </div>
            )}
        </>
    );
}

describe('ui/useReturnFocus', () => {
    it('gives the focus back to the trigger when the popup that held it closes', async () => {
        const user = userEvent.setup();
        render(<Disclosure />);
        await user.click(screen.getByRole('button', { name: 'Account' }));
        screen.getByRole('button', { name: 'Settings' }).focus();
        await user.keyboard('{Escape}');
        await expect.poll(() => document.activeElement).toBe(screen.getByRole('button', { name: 'Account' }));
    });

    it('leaves the focus where a click put it', async () => {
        const user = userEvent.setup();
        render(<Disclosure />);
        await user.click(screen.getByRole('button', { name: 'Account' }));
        await user.click(screen.getByRole('button', { name: 'Account' }));
        await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
        expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
    });
});
