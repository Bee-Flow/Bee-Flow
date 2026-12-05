import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { VoiceprintGroup } from './VoiceprintGroup';

jest.setTimeout(30_000);
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('../hooks/useClipRecorder', () => ({
    useClipRecorder: () => ({
        phase: 'idle',
        elapsed: 0,
        error: null,
        permission: { granted: true, canAskAgain: true, unknown: false },
        requestPermission: jest.fn(),
        start: jest.fn(),
        stop: jest.fn(),
        cancel: jest.fn(),
    }),
}));

const get = api.get as jest.Mock;
const del = api.delete as jest.Mock;

const payload = (over: Record<string, unknown> = {}) => ({
    available: true,
    enrolled: false,
    voiceprint: null,
    coverage: { enrolled: 1, members: 4 },
    limits: { minSeconds: 12, targetSeconds: 25, maxSeconds: 28 },
    ...over,
});

beforeEach(() => jest.resetAllMocks());

describe('VoiceprintGroup', () => {
    it('renders nothing when the feature is not available', async () => {
        get.mockResolvedValue(payload({ available: false }));
        await renderScreen(<VoiceprintGroup />);
        await waitFor(() => expect(get).toHaveBeenCalled());
        expect(screen.queryByText('Voice profile')).toBeNull();
    });

    it('renders nothing when the server refuses', async () => {
        get.mockRejectedValue(new Error('403'));
        await renderScreen(<VoiceprintGroup />);
        await waitFor(() => expect(get).toHaveBeenCalled());
        expect(screen.queryByText('Voice profile')).toBeNull();
    });

    it('offers to record when there is no profile, and no delete', async () => {
        get.mockResolvedValue(payload());
        await renderScreen(<VoiceprintGroup />);
        expect(await screen.findByText('No voice profile yet')).toBeTruthy();
        expect(screen.getByText('Record voice profile')).toBeTruthy();
        expect(screen.queryByText('Delete')).toBeNull();
        expect(screen.getByText(/1 of 4 colleagues/)).toBeTruthy();
    });

    it('keeps the consent box unticked and the microphone off until it is ticked', async () => {
        get.mockResolvedValue(payload());
        await renderScreen(<VoiceprintGroup />);
        fireEvent.press(await screen.findByText('Record voice profile'));
        const start = await screen.findByLabelText('Start recording');
        expect(start.props.accessibilityState?.disabled).toBe(true);
        fireEvent.press(screen.getByLabelText(/I agree that a voice profile/));
        await waitFor(() => expect(screen.getByLabelText('Start recording').props.accessibilityState?.disabled).toBeFalsy());
    });

    it('shows an existing profile and deletes it after confirming', async () => {
        get.mockResolvedValue(payload({ enrolled: true, voiceprint: { status: 'ready', createdAt: '2026-03-05T10:00:00Z' } }));
        del.mockResolvedValue(undefined);
        await renderScreen(<VoiceprintGroup />);
        expect(await screen.findByText('Your voice profile is active')).toBeTruthy();
        fireEvent.press(screen.getByLabelText('Delete'));
        fireEvent.press(await screen.findByText(/Delete your voice profile\?/).then(() => screen.getAllByLabelText('Delete').at(-1)!));
        await waitFor(() => expect(del).toHaveBeenCalledWith('/api/voiceprints/me'));
    });

    it('still shows a profile to remove when only the feature went away for others', async () => {
        get.mockResolvedValue(payload({ enrolled: true, voiceprint: { status: 'ready' }, coverage: { enrolled: 0, members: 0 } }));
        await renderScreen(<VoiceprintGroup />);
        expect(await screen.findByText('Your voice profile is active')).toBeTruthy();
    });
});
