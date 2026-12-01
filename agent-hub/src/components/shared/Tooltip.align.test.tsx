import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import Tooltip from './Tooltip';

describe('Tooltip alignment', () => {
    it('ends at the right edge of a trigger that sits at the edge of the window', async () => {
        render(<Tooltip content="A long hint about this switch" side="bottom" align="end" delay={0}><button type="button">Go</button></Tooltip>);
        await userEvent.hover(screen.getByRole('button', { name: 'Go' }));
        const tip = await screen.findByRole('tooltip');
        expect(tip.style.right).toBe('0px');
        expect(tip.style.transform).toBe('');
    });

    it('is centred on the trigger by default', async () => {
        render(<Tooltip content="Hint" side="bottom" delay={0}><button type="button">Go</button></Tooltip>);
        await userEvent.hover(screen.getByRole('button', { name: 'Go' }));
        const tip = await screen.findByRole('tooltip');
        expect(tip.style.left).toBe('50%');
    });
});
