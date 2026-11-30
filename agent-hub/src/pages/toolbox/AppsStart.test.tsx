import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import AppsStart from './AppsStart';

/** The Start page of Apps: the sections this person has, each a way in. */
const renderStart = (props: Partial<Parameters<typeof AppsStart>[0]> = {}) => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AppsStart sections={['forms', 'meetings']} onNavigate={() => {}} {...props} />
    </QueryClientProvider>,
);

describe('AppsStart', () => {
    it('is headed Start and lists only the sections this person has, with a line each', () => {
        renderStart();
        expect(screen.getByRole('heading', { name: 'Start' })).toBeTruthy();
        expect(screen.getByTestId('apps-start-forms')).toHaveTextContent('Forms to fill in');
        expect(screen.getByTestId('apps-start-meetings')).toBeTruthy();
        expect(screen.queryByTestId('apps-start-apps')).toBeNull();
        // Nothing opened yet: no empty "Recently used".
        expect(screen.queryByTestId('apps-start-recent')).toBeNull();
    });

    it('opens a section', async () => {
        const onNavigate = vi.fn();
        renderStart({ onNavigate });
        await userEvent.click(screen.getByTestId('apps-start-meetings'));
        expect(onNavigate).toHaveBeenCalledWith('meetings');
    });
});
