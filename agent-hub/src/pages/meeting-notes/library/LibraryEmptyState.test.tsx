// The empty Meetings list (./LibraryEmptyState.tsx) names only the meeting apps of the providers this person uses.
// The network is the seam: the settings read answers which sign-in and connections there are.
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { AuthedUser } from '@/AuthedApp.types';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import LibraryEmptyState from './LibraryEmptyState';

function show(settings: Record<string, unknown> | null, user: object = { id: 'u1' }) {
    stubRecordingFetch(({ url }) => {
        if (url.includes('/ai/user-settings')) return settings ? jsonResponse(settings) : jsonResponse({ error: 'down' }, 503);
        return jsonResponse({});
    });
    renderWithClient(<SessionProvider user={user as AuthedUser}><LibraryEmptyState onCapture={() => {}} /></SessionProvider>);
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('the empty Meetings list', () => {
    it('names Teams, and no other suite, for someone who works in Microsoft', async () => {
        show({ isMicrosoftUser: true, orgEnabledIntegrations: null });
        await waitFor(() => expect(screen.getByText(/Microsoft Teams/)).toBeTruthy());
        expect(document.body.textContent).not.toMatch(/Google|Nextcloud/);
    });

    it('names Google Meet, and no other suite, for someone who works in Google', async () => {
        show({ isGoogleUser: true, orgEnabledIntegrations: null });
        await waitFor(() => expect(screen.getByText(/Google Meet/)).toBeTruthy());
        expect(document.body.textContent).not.toMatch(/Microsoft|Teams|Nextcloud/);
    });

    it('names no meeting app when none is in use, or while that is not known', async () => {
        show(null);
        await waitFor(() => expect(screen.getByText('No meetings yet')).toBeTruthy());
        expect(document.body.textContent).not.toMatch(/Google|Microsoft|Teams|Nextcloud/);
    });
});
