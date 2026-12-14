import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import React, { type ReactNode } from 'react';

import { api, ApiError } from '@/core/api/client';
import { testQueryClient } from '@/shared/testing/renderWithProviders';

import { useCreateSchedule } from './mutations';
import { proposalFrom } from '../model/proposal';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

it('reuses the confirmation key on a retry and starts no second test if the first save landed', async () => {
    const client = testQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const onCreated = jest.fn();
    const { result } = await renderHook(() => useCreateSchedule(onCreated), { wrapper });
    const proposal = proposalFrom('A daily note', { repeatInterval: 'daily', timeOfDay: '09:00' });
    const setup = { steps: true, sendsTo: [] };
    const post = api.post as jest.Mock;
    const lost = new TypeError('Network request failed');
    const duplicate = new ApiError('Already saved', { status: 409, body: { code: 'cowork_already_created' } });
    post.mockRejectedValueOnce(lost).mockRejectedValueOnce(duplicate).mockResolvedValueOnce(null);
    await act(async () => { await expect(result.current.mutateAsync({ proposal, setup })).rejects.toBe(lost); });
    expect(onCreated).not.toHaveBeenCalled();
    await act(async () => { await result.current.mutateAsync({ proposal, setup }); });
    expect(onCreated).toHaveBeenCalledWith('unknown');
    await act(async () => { await result.current.mutateAsync({ proposal: { ...proposal }, setup }); });
    expect(post).toHaveBeenCalledTimes(3);
    const keys = post.mock.calls.map(([, , options]) => options.headers['Idempotency-Key']);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
});
