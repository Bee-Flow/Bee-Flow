import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import useAutomationApi from './useAutomationApi';
import { authFetch } from '../utils/helpers';

vi.mock('../utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));

it('keeps named delivery frames separate from run progress on the same authenticated stream', async () => {
    const chunks = [
        'event: runs.del',
        'ivery\ndata: {"live":false}\n\n: keepalive\n\ndata: {"type":"step.started","runId":"a"}\n\n',
        'event: runs.delivery\ndata: {"live":true}\n\ndata: {"type":"run.finished","runId":"a"}\n\n',
    ];
    const response = new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
            controller.close();
        },
    }));
    vi.mocked(authFetch).mockResolvedValueOnce(response);
    const { result } = renderHook(() => useAutomationApi());
    const onEvent = vi.fn();
    await result.current.streamRuns({ automationId: 's1', onEvent });
    expect(authFetch).toHaveBeenCalledWith('/api/automation/_runs/stream?automationId=s1', expect.any(Object));
    expect(onEvent.mock.calls).toEqual([
        ['runs.delivery', { live: false }],
        ['step.started', { type: 'step.started', runId: 'a' }],
        ['runs.delivery', { live: true }],
        ['run.finished', { type: 'run.finished', runId: 'a' }],
    ]);
});
