// The decision a run waits for (./coworkApprovals.ts): a rejection always carries a reason (the server refuses one
// without), and the question is the one Needs you named. The network is the seam.
import { act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { useDecideApproval, usePendingApproval } from './coworkApprovals';

let calls: RecordedCall[] = [];
afterEach(() => { vi.unstubAllGlobals(); });
const decided = () => calls.find((c) => c.url.endsWith('/decide'))?.body;

it('"Don\'t send" sends a reason, the owner\'s own when they gave one', async () => {
    calls = stubRecordingFetch(() => jsonResponse({}));
    const first = renderHookWithClient(() => useDecideApproval());
    await act(async () => { await first.result.current.mutateAsync({ id: 'ap-1', decision: 'reject' }); });
    expect(decided()).toEqual({ decision: 'reject', reason: 'Not sent by the owner in Cowork.' });

    calls = stubRecordingFetch(() => jsonResponse({}));
    const own = renderHookWithClient(() => useDecideApproval());
    await act(async () => { await own.result.current.mutateAsync({ id: 'ap-1', decision: 'reject', reason: ' Wrong amount. ' }); });
    expect(decided()).toEqual({ decision: 'reject', reason: 'Wrong amount.' });
});

it('"Send" sends only the decision', async () => {
    calls = stubRecordingFetch(() => jsonResponse({}));
    const { result } = renderHookWithClient(() => useDecideApproval());
    await act(async () => { await result.current.mutateAsync({ id: 'ap-1', decision: 'approve' }); });
    expect(decided()).toEqual({ decision: 'approve' });
});

it('the question is the run\'s own; one that was answered meanwhile is none', async () => {
    let status = 'pending';
    calls = stubRecordingFetch(() => jsonResponse({ approval: { id: 'ap-7', prompt: 'Send it?', status } }));
    const asked = renderHookWithClient(() => usePendingApproval('auto-1', 'ap-7'));
    await waitFor(() => expect(asked.result.current.data).toMatchObject({ id: 'ap-7', prompt: 'Send it?' }));
    expect(calls[0]?.url).toContain('/api/automation/approvals/ap-7');
    status = 'approved';
    const answered = renderHookWithClient(() => usePendingApproval('auto-1', 'ap-7'));
    await waitFor(() => expect(answered.result.current.isSuccess).toBe(true));
    expect(answered.result.current.data).toBeNull();
});
