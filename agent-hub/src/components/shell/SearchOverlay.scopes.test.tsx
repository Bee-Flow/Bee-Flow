import { screen, cleanup, waitFor } from '@testing-library/react';
import { renderWithClient as render } from '../../test/render';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Search everything (proposal 5.8), the overlay. What is pinned:
 *   - the six scopes are always there with their counts, zeros included,
 *   - a meeting found in its transcript shows where it lives and the excerpt
 *     with the words highlighted,
 *   - "Ask Bee" starts a chat with the words (also from the keyboard), "See
 *     all results" opens the result page,
 *   - inside a project the search starts on that project and widens in one click.
 */

import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import type { RecordedCall } from '@/test/recordingFetch';
import { FolderOpen } from 'lucide-react';
import SearchOverlay from './SearchOverlay';

const SCOPES = { all: 3, chats: 0, meetings: 1, documents: 1, projects: 1, tasks: 0 };
const ANSWER = {
    tooShort: false, errors: [], searched: ['meetingNotes', 'documents', 'projects'], scopes: SCOPES,
    scope: { chats: null, projects: null, project: null },
    results: {
        projects: [{ id: 'p1', name: 'Office move' }],
        meetingNotes: [{ id: 'm1', name: 'Weekly', snippet: '…the move to the new building…', matchIn: 'transcript', projectId: 'p1', projectName: 'Office move' }],
        documents: [{ id: 'd1', name: 'Lease', snippet: 'after the move' }],
    },
};

const renderOverlay = (props = {}) => {
    const all = { onClose: vi.fn(), onSelectResult: vi.fn(), onNavigate: vi.fn(), ...props };
    render(<SearchOverlay isOpen {...all} />);
    return all;
};

const type = async (value: string) => {
    const user = userEvent.setup();
    await user.click(screen.getByTestId('search-input'));
    await user.paste(value);
};

describe('SearchOverlay: search everything', () => {
    let calls: RecordedCall[] = [];
    const lastAsked = () => calls.at(-1)?.url.slice(calls.at(-1)!.url.indexOf('/api/search'));
    beforeEach(() => {
        cleanup();
        calls = stubRecordingFetch(({ url }) => jsonResponse({ ...ANSWER, scope: { ...ANSWER.scope, project: url.includes('project=p1') ? { id: 'p1', name: 'Office move' } : null } }));
        window.localStorage.clear();
    });
    afterEach(() => { window.history.replaceState(null, '', '/'); vi.unstubAllGlobals(); });

    it('keeps keyboard and pointer selection aligned across menu shortcuts and results', async () => {
        const user = userEvent.setup();
        const props = renderOverlay({ places: [{ id: 'projects', label: 'Move', Icon: FolderOpen, page: 'projects', words: [] }] });
        const input = screen.getByTestId('search-input');
        expect(screen.getByRole('button', { name: 'Move' })).not.toHaveAttribute('aria-selected');
        expect(input).not.toHaveAttribute('aria-activedescendant');
        await type('move');
        const shortcut = screen.getByRole('option', { name: 'Move' });
        expect(shortcut).toHaveAttribute('data-selected', 'true');
        expect(shortcut).toHaveAttribute('aria-selected', 'true');
        expect(input).toHaveAttribute('aria-activedescendant', shortcut.id);
        const project = await screen.findByTestId('search-result-p1');
        const meeting = screen.getByTestId('search-result-m1');
        await user.keyboard('{ArrowDown}');
        expect(shortcut).toHaveAttribute('aria-selected', 'false');
        expect(project.getAttribute('aria-selected')).toBe('true');
        expect(input.getAttribute('aria-activedescendant')).toBe(project.id);
        await user.hover(meeting);
        expect(input.getAttribute('aria-activedescendant')).toBe(meeting.id);
        expect(project.getAttribute('aria-selected')).toBe('false');
        await user.keyboard('{Enter}');
        expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith('meetings/m1');
    });

    it('shows all six scopes with their counts, zeros included', async () => {
        renderOverlay();
        await type('move');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Meetings 1' })).toBeTruthy());
        for (const name of ['All 3', 'Chats 0', 'Meetings 1', 'Documents 1', 'Projects 1', 'Tasks 0']) {
            expect(screen.getByRole('button', { name })).toBeTruthy();
        }
    });

    it('lists a meeting once, with its project and the highlighted words of the transcript', async () => {
        renderOverlay();
        await type('move');
        await waitFor(() => expect(screen.getByTestId('search-result-m1')).toBeTruthy());
        const row = screen.getByTestId('search-result-m1');
        expect(row.querySelector('[data-testid="search-result-meta"]')?.textContent).toBe('In the transcript · Office move');
        expect(row.querySelector('mark')?.textContent).toBe('move');
        expect(screen.getAllByTestId('search-result-m1')).toHaveLength(1);
    });

    it('offers no "Ask Bee": the results and "See all results" only', async () => {
        renderOverlay();
        await type('move');
        await waitFor(() => expect(screen.getByTestId('search-result-p1')).toBeTruthy());
        expect(screen.queryByTestId('search-ask-bee')).toBeNull();
        expect(screen.getByTestId('search-see-all')).toBeTruthy();
    });

    it('opens the result page for every result', async () => {
        const user = userEvent.setup();
        const props = renderOverlay();
        await type('move');
        await waitFor(() => expect(screen.getByTestId('search-see-all')).toBeTruthy());
        await user.click(screen.getByTestId('search-see-all'));
        expect(props.onNavigate).toHaveBeenCalledWith('/app/search?q=move');
    });

    it('inside a project starts on that project and widens to everywhere in one click', async () => {
        const user = userEvent.setup();
        window.history.replaceState(null, '', '/app/projects/p1/tasks');
        renderOverlay();
        await type('move');
        await waitFor(() => expect(calls.length).toBeGreaterThan(0));
        expect(lastAsked()).toBe('/api/search?q=move&project=p1');
        await waitFor(() => expect(screen.getByRole('radio', { name: 'In Office move' })).toBeTruthy());
        await user.click(screen.getByRole('radio', { name: 'Everywhere' }));
        await waitFor(() => expect(lastAsked()).toBe('/api/search?q=move'));
    });
});
