/**
 * The person's own Teams settings: shown only to someone who can use them,
 * saved as a whole document without the read-only connection facts.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { ConfirmProvider } from '@/shared/patterns';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';
import { ToastProvider } from '@/shared/ui';

import { TeamsNotesScreen } from './TeamsNotesScreen';

jest.setTimeout(30_000);

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').focusedRouter(() => ({ push: mockPush, back: jest.fn() })));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const SETTINGS = {
    source: 'recording',
    autoImport: false,
    autoRecordConfig: false,
    language: 'nl',
    lookbackHours: 24,
    orgImport: { active: false },
};
const GOOD = { ...SETTINGS, connection: { microsoftConnected: true, teamsScopesGranted: true, hasMeetingWriteScope: true } };

const render = () => renderWithProviders(<ToastProvider><ConfirmProvider><TeamsNotesScreen /></ConfirmProvider></ToastProvider>);

beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockResolvedValue(GOOD);
});

describe('TeamsNotesScreen', () => {
    it('saves the whole settings document, without the connection', async () => {
        (api.put as jest.Mock).mockResolvedValue({ ok: true });
        await render();
        await fireEvent(await screen.findByTestId('teams-auto-import'), 'valueChange', true);
        await fireEvent.press(await screen.findByText('Save'));
        await waitFor(() =>
            expect(api.put).toHaveBeenCalledWith(
                '/api/teams-notes-settings/user/me',
                { source: 'recording', autoImport: true, autoRecordConfig: false, language: 'nl', lookbackHours: 24 },
                { retry: false },
            ),
        );
    });

    it('offers the reconnect instead of the switches when the Teams permissions are missing', async () => {
        (api.get as jest.Mock).mockResolvedValue({ ...GOOD, connection: { microsoftConnected: true, teamsScopesGranted: false } });
        await render();
        await fireEvent.press(await screen.findByText('Reconnect Microsoft 365'));
        expect(mockPush).toHaveBeenCalledWith('/integrations');
        expect(screen.queryByTestId('teams-auto-import')).toBeNull();
    });

    it('says to connect Microsoft when there is no connection and no organisation import', async () => {
        (api.get as jest.Mock).mockResolvedValue({ ...GOOD, connection: { microsoftConnected: false } });
        await render();
        expect(await screen.findByText(/Connect Microsoft 365 in Integrations/)).toBeTruthy();
        expect(screen.queryByTestId('teams-auto-import')).toBeNull();
    });
});
