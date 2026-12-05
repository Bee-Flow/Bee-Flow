/**
 * Cowork preferences: each switch saves at once with the phone's time zone, the mail switch is off with a note while
 * this Bee Flow cannot send e-mail, and suggestions are disabled with a note while the organisation turned them off.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { CoworkPreferencesSheet } from './CoworkPreferencesSheet';

jest.setTimeout(60_000);
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

function serve(mail: Record<string, unknown>, habits: Record<string, unknown>) {
    (api.get as jest.Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/cowork/daily-mail' ? mail : path === '/api/cowork/habits' ? habits : null));
}

beforeEach(() => jest.clearAllMocks());

describe('CoworkPreferencesSheet', () => {
    it('switches the morning e-mail on in the phone’s time zone, and suggestions on', async () => {
        serve({ enabled: false, timeZone: 'UTC', available: true }, { on: false, allowed: true });
        (api.put as jest.Mock).mockImplementation((path: string, body: Record<string, unknown>) => Promise.resolve(path.endsWith('habits') ? { on: body.on } : { ...body, available: true }));
        await renderScreen(<CoworkPreferencesSheet visible onClose={jest.fn()} />);
        await fireEvent.press(await screen.findByTestId('cowork-pref-mail'));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/cowork/daily-mail', { enabled: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }));
        await fireEvent.press(screen.getByTestId('cowork-pref-habits'));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/cowork/habits', { on: true }));
    });

    it('says why a switch cannot be used, and does not save it', async () => {
        serve({ enabled: false, timeZone: 'UTC', available: false }, { on: true, allowed: false });
        await renderScreen(<CoworkPreferencesSheet visible onClose={jest.fn()} />);
        expect(await screen.findByText('This Bee Flow cannot send e-mail yet. Ask your administrator.')).toBeTruthy();
        expect(screen.getByText('Your organisation has turned this off.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-pref-mail'));
        await fireEvent.press(screen.getByTestId('cowork-pref-habits'));
        expect(api.put).not.toHaveBeenCalled();
    });
});
