import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tooltip } from './Tooltip';

describe('ui/Tooltip', () => {
    it('appears on keyboard focus, describes its trigger and goes away on Escape', async () => {
        const user = userEvent.setup();
        render(<Tooltip content="Shared with 4 people"><button type="button">Share</button></Tooltip>);

        await user.tab();
        const tip = screen.getByRole('tooltip');
        expect(tip).toHaveTextContent('Shared with 4 people');
        expect(screen.getByRole('button', { name: 'Share' })).toHaveAttribute('aria-describedby', tip.id);

        await user.keyboard('{Escape}');
        expect(screen.queryByRole('tooltip')).toBeNull();
    });

    it('does not describe a trigger whose name already says the same', async () => {
        const user = userEvent.setup();
        render(<Tooltip content="Close" describes={false}><button type="button" aria-label="Close">x</button></Tooltip>);
        await user.tab();
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Close' })).not.toHaveAttribute('aria-describedby');
    });
});
