import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Skeleton } from './Skeleton';

describe('ui/Skeleton', () => {
    it('tells a screen reader it is loading and draws the rows without content', () => {
        const { container } = render(<Skeleton count={4} />);
        expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
        expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(4);
        expect(container.textContent).toBe('');
    });

    it('draws lines of text for a paragraph that is loading', () => {
        const { container } = render(<Skeleton variant="paragraph" count={5} />);
        expect(container.querySelectorAll('[aria-hidden="true"].h-3')).toHaveLength(5);
    });
});
