// The panel of assignments on the Cowork home (./CoworkLibrary.tsx) and the address.
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import CoworkLibrary from './CoworkLibrary';

const ADDRESS = window.location.href;
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', ADDRESS); });

const nothing = () => {};
function renderHome(at: string) {
    window.history.replaceState(null, '', at);
    stubRecordingFetch(({ url }) => jsonResponse(url.endsWith('/api/cowork') ? { schedules: [], maxItems: 10 } : {}));
    renderWithClient(<CoworkLibrary admin={false} bee={null} shown asked={0} onOpenTask={nothing} onOpenPanel={nothing} onAskBee={nothing} onSetUp={nothing} view={{ choose: nothing, watchIntro: nothing }} />);
    return userEvent.setup();
}
const panel = () => screen.queryByTestId('cowork-assignments-panel');

it('Back closes the panel, and stays on Cowork; its own way out takes the entry back as well', async () => {
    const user = renderHome('/app/cowork');
    await user.click(await screen.findByTestId('cowork-assignments-button'));
    expect(window.location.search).toBe('?panel=assignments');
    expect(panel()).toBeVisible();
    act(() => { window.history.back(); });
    await waitFor(() => expect(panel()).toBeNull());
    expect(window.location.pathname + window.location.search).toBe('/app/cowork');
    act(() => { window.history.forward(); });
    await waitFor(() => expect(panel()).toBeVisible());
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(panel()).toBeNull();
});

it('a link to the panel opens it', async () => {
    renderHome('/app/cowork?panel=assignments');
    await waitFor(() => expect(panel()).toBeVisible());
});
