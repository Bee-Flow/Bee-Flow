import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { renderWithClient as render } from '@/test/render';
import SearchResultsPage from '../search/SearchResultsPage';
import { preloadableLazy } from '@/utils/lazyWithReload';
import { SearchHostContext } from './SearchContent';
import type { SearchModel } from './SearchViews';
import SearchOverlay from './SearchOverlay';

afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

it('only selects mounted overlay results when search finishes before the shared view loads', async () => {
    // Hold both preload and React.lazy until the API has returned its answer.
    let loadHost!: () => void;
    const chunk = new Promise<void>(resolve => { loadHost = resolve; });
    const host = preloadableLazy<SearchModel>(async () => {
        await chunk;
        return import('./SearchHost');
    });
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    stubRecordingFetch(() => jsonResponse({
        tooShort: false, errors: [], searched: ['projects'], scope: { chats: null, projects: null },
        results: { projects: [{ id: 'p1', name: 'Zebra' }, { id: 'p2', name: 'Zebra two' }] },
    }));
    window.history.replaceState(null, '', '/app/search?q=zebra');
    render(<SearchHostContext.Provider value={host}>
        <SearchResultsPage onNavigate={onNavigate} />
        <SearchOverlay isOpen onClose={onClose} onSelectResult={vi.fn()} onNavigate={onNavigate} places={[]} />
    </SearchHostContext.Provider>);
    const input = screen.getByTestId('search-input');
    await user.paste('zebra');
    await screen.findByTestId('search-see-all');
    const list = within(screen.getByRole('listbox'));
    expect(list.queryByRole('option')).toBeNull();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onClose).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(input).not.toHaveAttribute('aria-activedescendant');

    loadHost();
    const first = await list.findByTestId('search-result-p1');
    const behind = await within(screen.getByTestId('search-page')).findByTestId('search-result-p1');
    expect(first.id).not.toBe(behind.id);
    expect(document.getElementById(input.getAttribute('aria-activedescendant') ?? '')).toBe(first);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('projects/p2');
});

it('ignores Enter while retyping and while the next response is pending', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onClose = vi.fn();
    const result = (id: string) => jsonResponse({ results: { projects: [{ id, name: id }] } });
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const calls = stubRecordingFetch(({ url }) => url.endsWith('q=zebra') ? result('first') : pending);
    render(<SearchOverlay isOpen onClose={onClose} onSelectResult={vi.fn()} onNavigate={onNavigate} places={[]} />);
    const input = screen.getByTestId('search-input');
    await user.paste('zebra');
    const first = await screen.findByTestId('search-result-first');
    expect(input).toHaveAttribute('aria-activedescendant', first.id);

    await user.keyboard('s{Enter}');
    expect(calls).toHaveLength(1);
    expect(first).toHaveAttribute('aria-selected', 'false');
    expect(onClose).not.toHaveBeenCalled();
    expect(input).not.toHaveAttribute('aria-activedescendant');
    await waitFor(() => expect(calls).toHaveLength(2));
    await user.keyboard('{Enter}');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(input).not.toHaveAttribute('aria-activedescendant');

    finish(result('second'));
    const second = await screen.findByTestId('search-result-second');
    expect(input).toHaveAttribute('aria-activedescendant', second.id);
    await user.keyboard('{Enter}');
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('projects/second');
});
