import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import useSideFileState, { type SideFileState } from '@/AgentHub/useSideFileState';
import { useSideFileInChat } from '@/AgentHub/sideFileTurn';
import SideFilePanel from '../sideFile/SideFilePanel';
import { PanelLayoutContext } from '../sideFile/panelLayout';
import { webSourcesOfMessage } from './messageSources';
import { answerWith as answer, endSignedIn, own, sideFileState, sourceOf, startSignedIn } from './webResults.fixture';

const source = sourceOf();
const search = (query: string, from: number, n: number) => ({
    query, mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z', sources: Array.from({ length: n }, (_, i) => source(from + i)),
});
const targetOf = (message: unknown) => {
    const found = webSourcesOfMessage(message);
    return { key: found.key, title: 'Sources', searches: found.cards, answer: found.answer };
};

const noop = () => undefined;
const stateFor = (message: unknown, over: Partial<SideFileState> = {}): SideFileState =>
    sideFileState({ name: 'Sources', version: null, webSources: targetOf(message) }, over);

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client()}>{children}</QueryClientProvider>;
const rows = () => within(screen.getByRole('list', { name: 'Sources' })).getAllByRole('listitem');

describe('the web sources beside the chat', () => {
    beforeEach(() => { startSignedIn(); });
    afterEach(endSignedIn);

    it('open in the file panel\'s place: a heading that takes the focus, the full list, and a close that gives it back', async () => {
        const user = userEvent.setup();
        const close = vi.fn();
        const first = answer([search('bikes', 0, 4)]);
        let asked = 0;
        render(<SideFilePanel state={stateFor(first, { close, claimFocus: () => (asked++ === 0) })} messages={[first]} conversationId="c1" />, { wrapper: Wrapper });
        const panel = screen.getByTestId('side-file-panel');
        expect(panel).toHaveAccessibleName('Sources');
        expect(within(panel).getByRole('heading', { name: 'Sources' })).toHaveFocus();
        expect(rows()).toHaveLength(4);
        expect(screen.queryByText(/No preview for this file/)).toBeNull();
        await user.click(within(panel).getByRole('button', { name: 'Close' }));
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('follow the answer in the chat: a search that arrives later shows up, and what the finished answer cites is marked', () => {
        const writing = answer([search('bikes', 0, 2)], { isStreaming: true, content: '' });
        const state = stateFor(writing);
        const { rerender } = render(<SideFilePanel state={state} messages={[writing]} conversationId="c1" />, { wrapper: Wrapper });
        expect(rows()).toHaveLength(2);
        const finished = answer([search('bikes', 0, 2), search('bike prices', 2, 3)], { content: 'See https://site3.nl/page-3.' });
        rerender(<SideFilePanel state={state} messages={[finished]} conversationId="c1" />);
        expect(rows()).toHaveLength(5);
        expect(within(rows()[0]!).getByRole('link', { name: 'Result 3' })).toBeInTheDocument();
        expect(within(rows()[0]!).getByText('Cited')).toBeInTheDocument();
        expect(screen.getByRole('radiogroup', { name: 'Searches' })).toBeInTheDocument();
    });

    it('keep the filters below the header: outside it, pinned to the top of the scrolling list on a solid surface', () => {
        const sites = sourceOf(2);
        const many = answer([{ query: 'bikes', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z', sources: Array.from({ length: 6 }, (_, i) => sites(i)) }]);
        render(<SideFilePanel state={stateFor(many)} messages={[many]} conversationId="c1" />, { wrapper: Wrapper });
        const panel = screen.getByTestId('side-file-panel');
        const filters = within(panel).getByRole('group', { name: 'Filter sources' });
        expect(within(filters).getByRole('button', { name: 'All sites' })).toBeInTheDocument();
        expect(panel.querySelector('header')?.contains(filters)).toBe(false);
        const scroller = filters.closest('.overflow-y-auto');
        expect(scroller).not.toBeNull();
        expect(scroller?.contains(rows()[0]!)).toBe(true);
        // The scrolling area pads by 1rem: the pinned row covers that padding and sits on the surface colour, above the rows.
        expect(filters.className).toMatch(/\bsticky\b/);
        expect(filters.className).toMatch(/-top-3/);
        expect(filters.className).toMatch(/bg-\[var\(--ui-bg-surface\)\]/);
        expect(filters.className).toMatch(/\bz-10\b/);
    });

    it('close when their answer is gone: another chat is on screen', () => {
        const close = vi.fn();
        const first = answer([search('bikes', 0, 2)]);
        const state = stateFor(first, { close });
        const { rerender } = render(<SideFilePanel state={state} messages={[first]} conversationId="c1" />, { wrapper: Wrapper });
        expect(close).not.toHaveBeenCalled();
        rerender(<SideFilePanel state={state} messages={[{ id: 'b1', role: 'assistant', content: 'Another chat.' }]} conversationId="c2" />);
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('on a phone fill the screen; over the chat on a narrow screen they offer the way back to it', async () => {
        const user = userEvent.setup();
        const dismiss = vi.fn();
        const first = answer([search('bikes', 0, 2)]);
        const { unmount } = render(<SideFilePanel state={stateFor(first)} messages={[first]} conversationId="c1" fullScreen />, { wrapper: Wrapper });
        expect(screen.getByTestId('side-file-panel').className).toContain('fixed inset-0');
        expect(screen.queryByRole('button', { name: 'Back to the chat' })).toBeNull();
        unmount();
        render(
            <PanelLayoutContext.Provider value={{ layer: true }}>
                <SideFilePanel state={stateFor(first, { dismiss })} messages={[first]} conversationId="c1" />
            </PanelLayoutContext.Provider>, { wrapper: Wrapper },
        );
        await user.click(screen.getByRole('button', { name: 'Back to the chat' }));
        expect(dismiss).toHaveBeenCalledTimes(1);
    });

    it('a photo opened from them shows as a picture with the way back to the sources', async () => {
        const user = userEvent.setup();
        const open = vi.fn();
        const first = answer([search('bikes', 0, 2)]);
        const target = targetOf(first);
        const state = stateFor(first, { open, file: { name: 'Gazelle', version: null, picture: own('g'), webSources: target } });
        render(<SideFilePanel state={state} messages={[first]} conversationId="c1" />, { wrapper: Wrapper });
        expect(screen.getByRole('img', { name: 'Gazelle' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'All sources' }));
        expect(open).toHaveBeenCalledWith({ name: 'Sources', webSources: target });
    });
});

describe('the side panel\'s state with web sources', () => {
    it('holds them as what is shown, and does not keep them as the chat\'s panel for the next visit', () => {
        window.sessionStorage.clear();
        const first = answer([search('bikes', 0, 2)]);
        const { result } = renderSideFile([first]);
        act(() => result.current.open({ name: 'Sources', webSources: targetOf(first) }));
        expect(result.current.file).toMatchObject({ name: 'Sources', webSources: { title: 'Sources' } });
        expect(window.sessionStorage.getItem('beeflow:chat-panels') ?? '').not.toContain('Sources');
        expect(JSON.parse(window.sessionStorage.getItem('beeflow:chat-panels') ?? '{}')).toEqual({ c1: { none: true } });
    });
});

function renderSideFile(messages: unknown[]) {
    const results: { current: SideFileState } = { current: null as unknown as SideFileState };
    function Probe() {
        const sideFile = useSideFileState(noop);
        useSideFileInChat({ directChatMode: true, chat: { id: 'c1' }, messages, sideFile, others: [] });
        results.current = sideFile;
        return null;
    }
    render(<Probe />, { wrapper: Wrapper });
    return { result: results };
}
