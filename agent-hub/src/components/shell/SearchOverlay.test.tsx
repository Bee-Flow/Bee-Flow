import { screen, cleanup, waitFor, within } from '@testing-library/react';
import { setCurrentUser } from '../../utils/scopedStorage';
import { renderWithClient as render } from '../../test/render';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The one search behind Ctrl+K. What is pinned:
 *   - results come grouped, each row opens where it lives (an own chat through
 *     the hub's chat opener, everything else by page name or the hub's own
 *     openers),
 *   - the excerpt is the server's; a chat found by its title says so,
 *   - a failed request is "Search is not available", never "Nothing found",
 *     and a kind the server could not search is named,
 *   - an empty answer says what was searched,
 *   - under encryption it says how many recent chats were read and can read on.
 */

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

vi.mock('../../hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));
vi.mock('../../utils/helpers', () => ({ API_BASE: '', authFetch: fetchMock }));

import SearchOverlay from './SearchOverlay';

const ok = (body: unknown) => ({ ok: true, json: async () => body });
const answer = (body: Record<string, unknown>) => { fetchMock.mockResolvedValue(ok({ tooShort: false, errors: [], searched: Object.keys((body.results as object) || {}), scope: { chats: null, projects: null }, ...body })); };

const AGENTS = [{ id: 'ag1', name: 'Contract reviewer' }];
const renderOverlay = (props = {}) => render(
    <SearchOverlay isOpen onClose={vi.fn()} onSelectResult={vi.fn()} agents={AGENTS} onSelectAgent={vi.fn()} onOpenThread={vi.fn()} onNavigate={vi.fn()} {...props} />
);

const type = async (value: string) => {
    const user = userEvent.setup();
    await user.clear(screen.getByTestId('search-input'));
    await user.paste(value);
};

describe('SearchOverlay', () => {
    beforeEach(() => { cleanup(); fetchMock.mockReset(); window.localStorage.clear(); });

    it('has the focus in the field as soon as it opens, so the first letter typed is kept', async () => {
        renderOverlay();
        expect(document.activeElement).toBe(screen.getByTestId('search-input'));
        await userEvent.keyboard('offerte');
        expect((screen.getByTestId('search-input') as HTMLInputElement).value).toBe('offerte');
    });

    it('asks nothing until the query is two characters long', async () => {
        renderOverlay();
        await type('a');
        expect(screen.getByTestId('search-min-chars')).toBeTruthy();
        await new Promise((r) => setTimeout(r, 350));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('groups chats, documents, projects and agents, with the server\'s excerpt', async () => {
        answer({
            results: {
                chats: [
                    { id: 'c1', name: 'Quarterly figures', snippet: '…the zebra crossed…', matchRole: 'assistant', chatKind: 'agent', agentId: 'ag1', agentName: 'Contract reviewer' },
                    { id: 'd1', name: 'Zebra plan', snippet: null, matchRole: 'title', chatKind: 'direct' },
                ],
                projectChats: [{ id: 'c1', name: 'Quarterly figures', chatKind: 'shared', threadType: 'agent', projectId: 'p1', projectName: 'Move' }],
                documents: [{ id: 'doc1', name: 'Zebra report', docType: 'page' }],
                projects: [{ id: 'p1', name: 'Zebra move' }],
                agents: [{ id: 'ag1', name: 'Zebra helper' }],
            },
        });
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-result-c1')).toBeTruthy());
        expect(fetchMock.mock.calls[0][0]).toBe('/api/search?q=zebra');
        expect(screen.getAllByTestId('search-result-c1')).toHaveLength(1);
        expect(screen.getByTestId('search-result-c1').textContent).toContain('the zebra crossed');
        expect(screen.getByTestId('search-result-d1').textContent).toContain('Found in the title');
        expect(screen.queryByText('Matched in conversation title')).toBeNull();
        const groups = within(screen.getByRole('listbox')).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
        expect(groups).toEqual(['Projects', 'Chats', 'Documents', 'Agents']);
    });

    it('opens each row where it lives', async () => {
        const user = userEvent.setup();
        answer({
            results: {
                chats: [{ id: 'd1', name: 'Zebra plan', chatKind: 'direct' }],
                projectChats: [{ id: 'sh1', name: 'Zebra shared', chatKind: 'shared', threadType: 'agent', agentId: 'ag9', projectId: 'p1' }],
                documents: [{ id: 'nb1', name: 'Zebra notes', docType: 'notebook' }],
                projectItems: [{ id: 't1', name: 'Zebra van', itemType: 'task', projectId: 'p1', projectName: 'Move' }],
                agents: [{ id: 'ag1', name: 'Zebra helper' }],
                meetingNotes: [{ id: 'm1', name: 'Zebra standup' }],
            },
        });
        const props = { onSelectResult: vi.fn(), onSelectAgent: vi.fn(), onOpenThread: vi.fn(), onNavigate: vi.fn(), onClose: vi.fn() };
        renderOverlay(props);
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-result-d1')).toBeTruthy());
        await user.click(screen.getByTestId('search-result-d1'));
        expect(props.onSelectResult).toHaveBeenCalledWith({ kind: 'direct', id: 'd1', agent_id: '' });
        await user.click(screen.getByTestId('search-result-sh1'));
        expect(props.onOpenThread).toHaveBeenCalledWith({ id: 'sh1', type: 'agent', agentId: 'ag9' });
        await user.click(screen.getByTestId('search-result-nb1'));
        expect(props.onNavigate).toHaveBeenCalledWith('notebooks/nb1');
        await user.click(screen.getByTestId('search-result-t1'));
        expect(props.onNavigate).toHaveBeenCalledWith('projects/p1/tasks/t1');
        await user.click(screen.getByTestId('search-result-m1'));
        expect(props.onNavigate).toHaveBeenCalledWith('meetings/m1');
        await user.click(screen.getByTestId('search-result-ag1'));
        expect(props.onSelectAgent).toHaveBeenCalledWith(AGENTS[0]);
        expect(props.onClose).toHaveBeenCalledTimes(6);
    });

    it('says search is unavailable when the request fails, never "Nothing found"', async () => {
        fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-failed')).toBeTruthy());
        expect(screen.queryByTestId('search-empty')).toBeNull();
        expect(screen.queryByText(/Nothing found/)).toBeNull();
    });

    it('names the kinds it could not search', async () => {
        answer({ errors: ['documents', 'projectChats'], results: { projects: [{ id: 'p1', name: 'Zebra move' }] } });
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-partial')).toBeTruthy());
        expect(screen.getByTestId('search-partial').textContent).toContain('Chats, Documents');
        expect(screen.getByTestId('search-result-p1')).toBeTruthy();
    });

    it('an empty answer says what was searched', async () => {
        answer({ results: { chats: [], documents: [], projects: [] }, searched: ['chats', 'documents', 'projects'] });
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-empty')).toBeTruthy());
        expect(screen.getByTestId('search-empty').textContent).toContain('Nothing found for "zebra"');
        expect(screen.getByTestId('search-empty-where').textContent).toBe('Searched: Projects, Chats, Documents.');
    });

    it('does not name what the person has no way to open when it says what was searched', async () => {
        answer({ results: { chats: [], documents: [], automations: [], skills: [], webpages: [] }, searched: ['chats', 'documents', 'automations', 'skills', 'webpages'] });
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-empty')).toBeTruthy());
        expect(screen.getByTestId('search-empty-where').textContent).toBe('Searched: Chats, Documents.');
    });

    it('names the Studio sections and Webpages for someone who has those places', async () => {
        answer({ results: { chats: [], automations: [], webpages: [] }, searched: ['chats', 'automations', 'webpages'] });
        const places = ['studio', 'webpages'].map((id) => ({ id, label: id, Icon: () => null, page: id, words: [] }));
        renderOverlay({ places });
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-empty')).toBeTruthy());
        expect(screen.getByTestId('search-empty-where').textContent).toBe('Searched: Chats, Webpages, Automations.');
    });

    it('under encryption says how many recent chats were read, and reads older ones on request', async () => {
        const user = userEvent.setup();
        fetchMock
            .mockResolvedValueOnce(ok({ tooShort: false, errors: [], searched: ['chats'], results: { chats: [] }, scope: { chats: { encrypted: true, scanned: 200, truncated: true, nextOffset: 200 }, projects: null } }))
            .mockResolvedValueOnce(ok({ tooShort: false, errors: [], searched: ['chats'], results: { chats: [{ id: 'old1', name: 'Old zebra', chatKind: 'direct', snippet: 'a zebra last year' }] }, scope: { chats: { encrypted: true, scanned: 37, truncated: false, nextOffset: 200 }, projects: null } }));
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-chat-window')).toBeTruthy());
        expect(screen.getByTestId('search-chat-window').textContent).toContain('your 200 most recent chats');
        await user.click(screen.getByTestId('search-older'));
        await waitFor(() => expect(screen.getByTestId('search-result-old1')).toBeTruthy());
        expect(fetchMock.mock.calls[1][0]).toBe('/api/search?q=zebra&older=200');
        expect(screen.queryByTestId('search-chat-window')).toBeNull();
    });

    it('narrows to one scope with its chip', async () => {
        const user = userEvent.setup();
        answer({
            results: { documents: [{ id: 'doc1', name: 'Zebra report' }], projects: [{ id: 'p1', name: 'Zebra move' }] },
            scopes: { all: 2, chats: 0, meetings: 0, documents: 1, projects: 1, tasks: 0 },
        });
        renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByRole('button', { name: 'Projects 1' })).toBeTruthy());
        await user.click(screen.getByRole('button', { name: 'Projects 1' }));
        expect(screen.queryByTestId('search-result-doc1')).toBeNull();
        expect(screen.getByTestId('search-result-p1')).toBeTruthy();
    });
    it('finds a place of the menu by its name: Settings stands above the results, and Enter goes there', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        answer({ results: { chats: [{ id: 'c1', name: 'New chat', chatKind: 'direct', snippet: 'reviewing settings' }] }, scopes: { all: 1, chats: 1, meetings: 0, documents: 0, projects: 0, tasks: 0 } });
        renderOverlay({ onNavigate });
        await type('settings');
        const places = screen.getByTestId('search-jump');
        expect(within(places).getByTestId('search-jump-settings')).toHaveAttribute('data-selected', 'true');
        await waitFor(() => expect(screen.getByTestId('search-result-c1')).toBeTruthy());
        await user.keyboard('{Enter}');
        expect(onNavigate).toHaveBeenCalledWith('settings');
    });

    it('a place found is an answer: no "Nothing found" under it', async () => {
        answer({ results: { chats: [] }, searched: ['chats'] });
        renderOverlay();
        await type('wachtwoord');
        expect(screen.getByTestId('search-jump-settings-account')).toHaveTextContent('Settings');
        await waitFor(() => expect(fetchMock).toHaveBeenCalled());
        expect(screen.queryByTestId('search-empty')).toBeNull();
    });

    it('starts with what was opened from the search before, and shows a long section cut short under All', async () => {
        const user = userEvent.setup();
        // What was opened is kept per signed-in person.
        setCurrentUser('search-overlay-user');
        const docs = Array.from({ length: 6 }, (_, n) => ({ id: `doc${n}`, name: `Zebra ${n}` }));
        answer({ results: { documents: docs }, scopes: { all: 6, chats: 0, meetings: 0, documents: 6, projects: 0, tasks: 0 } });
        const first = renderOverlay();
        await type('zebra');
        await waitFor(() => expect(screen.getByTestId('search-result-doc0')).toBeTruthy());
        // Four of the six, and "Show all 6" opens the section's own scope with all of them.
        expect(screen.queryByTestId('search-result-doc4')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show all 6' }));
        expect(screen.getByTestId('search-result-doc5')).toBeTruthy();
        await user.click(screen.getByTestId('search-result-doc5'));
        first.unmount();
        renderOverlay();
        expect(within(screen.getByTestId('search-recent-items')).getByText('Zebra 5')).toBeTruthy();
        setCurrentUser(null);
    });
});
