import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';

describe('ui/IconButton', () => {
    it('is named by its label and shows the same words as a tooltip on focus', async () => {
        const user = userEvent.setup();
        const onClick = vi.fn();
        render(<IconButton icon={X} label="Close" onClick={onClick} />);

        await user.tab();
        expect(screen.getByRole('tooltip')).toHaveTextContent('Close');
        await user.keyboard('{Enter}');
        expect(onClick).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('type', 'button');
    });

    it('says when a toggle is on', () => {
        render(<IconButton icon={X} label="Microphone" pressed />);
        expect(screen.getByRole('button', { name: 'Microphone' })).toHaveAttribute('aria-pressed', 'true');
    });
});
