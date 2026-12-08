import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Suspense, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatSidePanels from './ChatSidePanels';
import type { SideFileTarget } from './useSideFileState';
import { sidePanelHosted } from '../components/chat/sideFile/sideFileEvents';
import { endSignedIn, sideFileState as state, startSignedIn } from '../components/chat/webResults/webResults.fixture';
import { partial } from '@/test/mocks';

/** What opens beside a chat besides its own files: the web sources of an answer, in an agent's chat too. */
const searches = [{ query: 'bikes', mode: 'web' as const, searchedAt: '2026-12-07T10:00:00.000Z', sources: [{ url: 'https://a.nl/1', title: 'Result 1', host: 'a.nl' }] }];
const sources: SideFileTarget = { name: 'Sources', version: null, webSources: { key: 'k', title: 'Sources', searches, answer: '' } };

function panels(mode: 'agent' | 'direct', file: SideFileTarget | null, isMobile = false) {
    const props = partial<ComponentProps<typeof ChatSidePanels>>({ mode, isMobile, notebookWrapperClass: 'x', sideFile: state(file), messages: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={client}><div><Suspense fallback={null}><ChatSidePanels {...props} /></Suspense></div></QueryClientProvider>);
}

describe('the place beside the chat', () => {
    beforeEach(() => { startSignedIn(); });
    afterEach(endSignedIn);

    it('says it is there while a chat with side panels is on screen, and no longer after', () => {
        expect(sidePanelHosted()).toBe(false);
        const { unmount } = panels('direct', null);
        expect(sidePanelHosted()).toBe(true);
        unmount();
        expect(sidePanelHosted()).toBe(false);
    });

    it('shows the web sources of an answer in an agent\'s chat too, in a column of their own width', async () => {
        panels('agent', sources);
        // The panel is loaded on demand: the first time takes a moment.
        expect(await screen.findByRole('heading', { name: 'Sources' }, { timeout: 10_000 })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Result 1' })).toBeInTheDocument();
        expect(screen.getByTestId('side-panel-column')).toBeInTheDocument();
    });

    it('on a phone shows them over the whole screen', async () => {
        panels('direct', sources, true);
        await screen.findByRole('heading', { name: 'Sources' });
        expect(screen.getByTestId('side-file-panel').className).toContain('fixed inset-0');
        expect(screen.queryByTestId('side-panel-column')).toBeNull();
    });

    it('closes the sources when another chat comes on screen or the chat is left, and keeps them when a new chat gets its id', () => {
        const close = vi.fn();
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const at = (id: string | null) => {
            const props = partial<ComponentProps<typeof ChatSidePanels>>({ mode: 'agent', isMobile: false, notebookWrapperClass: 'x', sideFile: { ...state(sources), close }, messages: [], currentConversation: { id } });
            return <QueryClientProvider client={client}><div><Suspense fallback={null}><ChatSidePanels {...props} /></Suspense></div></QueryClientProvider>;
        };
        const { rerender, unmount } = render(at(null));
        rerender(at('c1'));
        expect(close).not.toHaveBeenCalled();
        rerender(at('c2'));
        expect(close).toHaveBeenCalledTimes(1);
        unmount();
        expect(close).toHaveBeenCalledTimes(2);
    });

    it('keeps a file of the chat to the direct chat, as before', async () => {
        panels('agent', { name: 'Deck.pptx', version: null });
        await Promise.resolve();
        expect(screen.queryByTestId('side-file-panel')).toBeNull();
        expect(screen.queryByTestId('side-panel-column')).toBeNull();
    });
});
