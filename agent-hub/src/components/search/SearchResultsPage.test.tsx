import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient as render } from '@/test/render';

/**
 * "See all results" (/app/search): the search as a Library page. Pinned: it
 * reads the words, project and scope from its address and asks for more per
 * kind; the six scopes show their counts; the "Where" and "Changed" filters
 * narrow the list; a row opens where it lives.
 */

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));
vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));
vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: fetchMock }));

import SearchResultsPage, { filterViews } from './SearchResultsPage';
import { readSearchPageAddress, searchPageAddress } from './searchPageAddress';

const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
const ANSWER = {
    tooShort: false, errors: [], searched: ['meetingNotes', 'documents'],
    scopes: { all: 2, chats: 0, meetings: 1, documents: 1, projects: 0, tasks: 0 },
    scope: { chats: null, projects: null, project: null },
    results: {
        meetingNotes: [{ id: 'm1', name: 'Weekly', snippet: 'the move', projectId: 'p1', projectName: 'Office move', updatedAt: recent }],
        documents: [{ id: 'd1', name: 'Old lease', snippet: 'a move in 2019', updatedAt: '2019-01-01T00:00:00Z' }],
    },
};

describe('SearchResultsPage', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({ ok: true, json: async () => ANSWER });
        window.history.replaceState(null, '', '/app/search?q=move&scope=meetings');
    });
    afterEach(() => window.history.replaceState(null, '', '/'));

    it('reads its address, asks for room, and narrows by scope, place and date', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        render(<SearchResultsPage onNavigate={onNavigate} />);
        await waitFor(() => expect(screen.getByTestId('search-result-m1')).toBeTruthy());
        expect(fetchMock.mock.calls[0][0]).toBe('/api/search?q=move&limit=50');
        expect(screen.queryByTestId('search-result-d1')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'All 2' }));
        expect(screen.getByTestId('search-result-d1')).toBeTruthy();
        expect(window.location.search).toBe('?q=move');
        await user.selectOptions(screen.getByTestId('search-page-date'), 'month');
        expect(screen.queryByTestId('search-result-d1')).toBeNull();
        await user.selectOptions(screen.getByTestId('search-page-home'), 'none');
        expect(screen.queryByTestId('search-result-m1')).toBeNull();
        await user.selectOptions(screen.getByTestId('search-page-home'), 'p1');
        await user.click(screen.getByTestId('search-result-m1'));
        expect(onNavigate).toHaveBeenCalledWith('meetings/m1');
    });
});

describe('the result page address', () => {
    it('round-trips the words, the project and the scope', () => {
        expect(searchPageAddress('kick off', 'p1', 'tasks')).toBe('/app/search?q=kick+off&project=p1&scope=tasks');
        expect(readSearchPageAddress('?q=kick+off&project=p1&scope=tasks')).toEqual({ query: 'kick off', project: 'p1', scope: 'tasks' });
        expect(readSearchPageAddress('?scope=nonsense')).toEqual({ query: '', project: null, scope: 'all' });
    });

    it('keeps rows of a project, outside any project, or changed recently', () => {
        const def = { key: 'documents', sources: [], kinds: [], scope: null, labelKey: '', label: '', Icon: () => null } as never;
        const views = [{ def, rows: [
            { group: 'documents', kind: 'documents', idx: 0, hit: { id: 'a', projectId: 'p1', updatedAt: '2026-11-20T00:00:00Z' } },
            { group: 'documents', kind: 'documents', idx: 1, hit: { id: 'b', updatedAt: '2020-01-01T00:00:00Z' } },
        ] }];
        const now = Date.parse('2026-11-27T00:00:00Z');
        expect(filterViews(views, 'p1', 'any', now)[0].rows.map((r) => r.hit.id)).toEqual(['a']);
        expect(filterViews(views, 'none', 'any', now)[0].rows.map((r) => r.hit.id)).toEqual(['b']);
        expect(filterViews(views, 'any', 'week', now)[0].rows.map((r) => [r.hit.id, r.idx])).toEqual([['a', 0]]);
    });
});
