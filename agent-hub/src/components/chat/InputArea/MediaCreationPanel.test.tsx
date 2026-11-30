import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';
import MediaCreationPanel from './MediaCreationPanel';

const noop = () => {};

function renderPanel() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <MediaCreationPanel enabled open onOpenChange={noop} showMusicGen showElevenLabs={false} showVideoGen />
        </QueryClientProvider>,
    );
}

describe('the media flyout', () => {
    beforeEach(() => { cleanup(); localStorage.clear(); setCurrentUser('u1'); });
    afterEach(() => setCurrentUser(null));

    it('has no image settings: a member just asks for a picture in the chat', () => {
        renderPanel();
        expect(screen.queryByText(/Image Generation/)).not.toBeInTheDocument();
        expect(screen.getByText(/Video Generation/)).toBeInTheDocument();
    });

    it('a right-click switches nothing off', async () => {
        renderPanel();
        await userEvent.pointer({ keys: '[MouseRight]', target: screen.getByText(/Video Generation/) });
        expect(scopedStorage.getJSON('disabledMedia', null)).toBeNull();
        expect(screen.getByText(/Video Generation/).closest('button')?.className).not.toContain('opacity:0.35');
    });
});
