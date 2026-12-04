import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TypeChips } from './OverviewToolbar';

/** The type chips scroll in one row: a chip that gets the focus comes fully into sight, clear of the fade at the end. */
describe('TypeChips', () => {
    it('a focused chip is scrolled into sight, with room for the fade after it', () => {
        const seen = vi.fn();
        const was = HTMLElement.prototype.scrollIntoView;
        HTMLElement.prototype.scrollIntoView = seen;
        try {
            render(<TypeChips f={{ family: null, setFamily: vi.fn() }} />);
            screen.getByRole('button', { name: /Notebooks/ }).focus();
            expect(seen).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
            expect(screen.getByTestId('overview-type-chips').className).toContain('scroll-pe-8');
        } finally {
            HTMLElement.prototype.scrollIntoView = was;
        }
    });
});
