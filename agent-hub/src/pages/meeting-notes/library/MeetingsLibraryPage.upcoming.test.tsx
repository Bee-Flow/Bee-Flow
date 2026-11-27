/**
 * The Upcoming tab says how many meetings are coming, also while Past is on
 * screen: its panel stays mounted (hidden) and reports its row count.
 */
import { screen } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';

const upcoming = vi.hoisted(() => ({ count: null as number | null }));
vi.mock('./UpcomingPanel', () => ({
    default: ({ onRowsChange }: { onRowsChange?: (n: number | null) => void }) => {
        useEffect(() => { onRowsChange?.(upcoming.count); }, [onRowsChange]);
        return <div data-testid="upcoming-panel" />;
    },
}));

import MeetingsLibraryPage from './MeetingsLibraryPage';

function renderPage() {
    renderWithClient(<MeetingsLibraryPage meetings={[]} loading={false} error={null} onRetry={() => {}} currentUserId="me" tags={[]} onOpen={vi.fn()} onNewMeeting={vi.fn()} />);
}

describe('the Upcoming tab count', () => {
    it('labels the tab with the number of coming meetings while Past is shown', () => {
        upcoming.count = 3;
        renderPage();
        expect(screen.getByRole('tab', { name: 'Upcoming 3' })).toHaveAttribute('aria-selected', 'false');
    });

    it('shows no number while it is not known, never a 0 that reads as "none"', () => {
        upcoming.count = null;
        renderPage();
        expect(screen.getByRole('tab', { name: 'Upcoming' })).toBeInTheDocument();
    });
});
