// A change its owner asks for (./coworkProposals.ts): a job of the server, followed until it is over, and a failure is the
// server's own sentence and code. The network is the seam.
import { act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useQueryClient } from '@tanstack/react-query';
import { renderHookWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import { CoworkChangeError, useCoworkProposalActions } from './coworkProposals';

const JOB = { id: 'job-1', kind: 'change', status: 'running', phase: 'thinking', round: 0, steps: [], step: null, tryId: null, startedAt: '', finishedAt: null, errorCode: null, error: null, summary: null, stale: false };
const PROPOSALS = { proposals: [{ id: 'pr-1', kind: 'repair', status: 'open' }] };
let calls: RecordedCall[] = [];
afterEach(() => { vi.unstubAllGlobals(); });

function serve(ended: object) {
    calls = stubRecordingFetch(({ url, method }) => {
        if (method === 'POST' && url.endsWith('/proposals')) return jsonResponse({ proposals: [], job: JOB }, 202);
        if (url.endsWith('/plan')) return jsonResponse({ automationId: 'a', draft: null, approved: null, widens: [], upToDate: true, job: { ...JOB, ...ended } });
        return jsonResponse(PROPOSALS);
    });
    return renderHookWithClient(() => useCoworkProposalActions('w1'));
}

it('a change is followed until it is ready to review', async () => {
    const { result } = serve({ status: 'done', phase: null });
    let answer: unknown;
    await act(async () => { answer = await result.current.requestChange.mutateAsync({ instruction: 'Six lines.' }); });
    expect(answer).toEqual(PROPOSALS);
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ instruction: 'Six lines.', background: true });
});

it('one that could not be made says why, with its code', async () => {
    const { result } = serve({ status: 'failed', phase: null, errorCode: 'cowork_change_same', error: 'With this change the steps stay as they are.' });
    await act(async () => { await result.current.requestChange.mutateAsync({ instruction: 'x' }).catch(() => undefined); });
    await waitFor(() => expect(result.current.requestChange.error).toBeInstanceOf(CoworkChangeError));
    expect(result.current.requestChange.error).toMatchObject({ message: 'With this change the steps stay as they are.', code: 'cowork_change_same' });
});

it('a version brought back says what became of the instructions, and the item is read again for them', async () => {
    calls = stubRecordingFetch(() => jsonResponse({ automationId: 'a', draft: null, approved: null, widens: [], upToDate: true, instructions: 'restored' }));
    const { result } = renderHookWithClient(() => ({ client: useQueryClient(), actions: useCoworkProposalActions('w1') }));
    const { client } = result.current;
    client.setQueryData(['cowork', 'item', 'w1'], { id: 'w1', prompt: 'The text of now.' });
    await act(async () => { await result.current.actions.restore.mutateAsync(1); });
    await waitFor(() => expect(result.current.actions.restore.data?.instructions).toBe('restored'));
    expect(client.getQueryState(['cowork', 'item', 'w1'])?.isInvalidated).toBe(true);
});
