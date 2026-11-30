import { render, screen, within } from '@testing-library/react';
import { BookOpen } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import SectionToolbar from './SectionToolbar';

vi.mock('@/hooks/useTranslation', () => ({ default: () => ({ t: (_k: string, f: string) => f, locale: 'en' }) }));

describe('SectionToolbar', () => {
    it('is one row: the search, the tab\'s filters and count, then the secondary actions and the primary one', () => {
        render(<SectionToolbar kind="document" title="Documents" count={3} search="" onSearch={() => {}} searchLabel="Search documents"
            filters={<button type="button">Text</button>} primary={<button type="button">New</button>} extras={<button type="button">Add existing</button>} />);
        const bar = screen.getByRole('group', { name: 'Documents' });
        expect(bar).toHaveAttribute('data-testid', 'studio-section-header');
        expect(within(bar).getByRole('searchbox', { name: 'Search documents' })).toBeInTheDocument();
        expect(within(bar).getByTestId('content-count')).toHaveTextContent('3');
        // The tab above names the section: its heading here is for a screen reader only.
        expect(within(bar).getByRole('heading', { name: 'Documents' })).toHaveClass('sr-only');
        expect(within(bar).getAllByRole('button').map((b) => b.textContent)).toEqual(['Text', 'Add existing', 'New']);
    });
    it('no chip while the count is unknown', () => {
        render(<SectionToolbar icon={BookOpen} title="Knowledge" count={null} />);
        expect(screen.queryByTestId('content-count')).toBeNull();
    });
});
