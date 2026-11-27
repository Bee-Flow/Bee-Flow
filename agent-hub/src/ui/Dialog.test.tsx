import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Dialog } from './Dialog';

function Harness({ onDelete }: { onDelete: () => void }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)}>Delete meeting</button>
            <Dialog
                open={open}
                onClose={() => setOpen(false)}
                title="Delete this meeting?"
                description="The recording and the notes are removed for everyone."
                primary={{ label: 'Delete', tone: 'danger', onClick: onDelete }}
            />
        </>
    );
}

describe('ui/Dialog', () => {
    it('asks one question with Cancel and one action on the right', async () => {
        const onDelete = vi.fn();
        const user = userEvent.setup();
        render(<Harness onDelete={onDelete} />);
        await user.click(screen.getByRole('button', { name: 'Delete meeting' }));

        const dialog = screen.getByRole('alertdialog', { name: 'Delete this meeting?' });
        expect(dialog).toHaveTextContent('The recording and the notes are removed for everyone.');
        const buttons = screen.getAllByRole('button').filter((b) => dialog.contains(b));
        expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Delete']);
        await user.click(screen.getByRole('button', { name: 'Delete' }));
        expect(onDelete).toHaveBeenCalledTimes(1);
    });

    it('closes on Escape and gives the focus back to the button that opened it', async () => {
        const user = userEvent.setup();
        render(<Harness onDelete={() => {}} />);
        await user.click(screen.getByRole('button', { name: 'Delete meeting' }));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(screen.getByRole('button', { name: 'Delete meeting' })).toHaveFocus();
    });
});
