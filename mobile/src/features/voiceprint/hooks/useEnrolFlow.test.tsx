import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import React from 'react';

import { ApiError } from '@/core/api/client';

import { useEnrolFlow } from './useEnrolFlow';
import { enrolVoiceprint } from '../api/endpoints';

jest.mock('../api/endpoints', () => ({ enrolVoiceprint: jest.fn(), deleteVoiceprint: jest.fn() }));

let mockAutoStop: (clip: { uri: string; seconds: number } | null) => void = () => {};
const mockRecorder = {
    phase: 'idle' as 'idle' | 'recording',
    elapsed: 0,
    error: null,
    permission: { granted: true, canAskAgain: true, unknown: false },
    requestPermission: jest.fn(),
    start: jest.fn(async () => true),
    stop: jest.fn(),
    cancel: jest.fn(),
};
jest.mock('./useClipRecorder', () => ({
    useClipRecorder: (_max: number, onAutoStop: typeof mockAutoStop) => {
        mockAutoStop = onAutoStop;
        return mockRecorder;
    },
}));

const LIMITS = { minSeconds: 12, targetSeconds: 25, maxSeconds: 28 };

async function setup() {
    const onEnrolled = jest.fn();
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const rendered = await renderHook(() => useEnrolFlow(LIMITS, onEnrolled), { wrapper });
    return { onEnrolled, ...rendered };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockRecorder.phase = 'idle';
    mockRecorder.elapsed = 0;
});

describe('useEnrolFlow', () => {
    it('drops a clip below the minimum without uploading it', async () => {
        const { onEnrolled } = await setup();
        await act(async () => mockAutoStop({ uri: 'file:///a.m4a', seconds: 5 }));
        expect(enrolVoiceprint).not.toHaveBeenCalled();
        expect(onEnrolled).not.toHaveBeenCalled();
    });

    it('uploads a long enough clip and reports it done', async () => {
        (enrolVoiceprint as jest.Mock).mockResolvedValue(undefined);
        const { onEnrolled } = await setup();
        await act(async () => mockAutoStop({ uri: 'file:///a.m4a', seconds: 26 }));
        expect(enrolVoiceprint).toHaveBeenCalledWith(expect.objectContaining({ uri: 'file:///a.m4a', seconds: 26 }));
        expect(onEnrolled).toHaveBeenCalled();
    });

    it('says what the server refused with, by its code', async () => {
        const err = new ApiError('x');
        err.body = { code: 'too_short' };
        (enrolVoiceprint as jest.Mock).mockRejectedValue(err);
        const { result } = await setup();
        await act(async () => mockAutoStop({ uri: 'file:///a.m4a', seconds: 26 }));
        expect(result.current.error).toBeTruthy();
    });

    it('lets Stop through only after the minimum', async () => {
        mockRecorder.elapsed = 11;
        expect((await setup()).result.current.canStop).toBe(false);
        mockRecorder.elapsed = 12;
        expect((await setup()).result.current.canStop).toBe(true);
    });

    it('starts the microphone on toggle once permission is granted', async () => {
        const { result } = await setup();
        await act(async () => result.current.toggle());
        expect(mockRecorder.start).toHaveBeenCalled();
    });
});
