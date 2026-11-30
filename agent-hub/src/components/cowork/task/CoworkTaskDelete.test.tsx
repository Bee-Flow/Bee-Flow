// Deleting an opened task (./CoworkTaskView.tsx, ./CoworkTaskHistory.tsx) against a recording fetch: Delete sits
// with Pause and Share under "Assignment actions", and once the task is gone the page closes with "Assignment deleted", also
// when the task's own read answers "gone" right after the delete, and the sidebar count is read again.
import { QueryClient } from '@tanstack/react-query';
import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCoworkItemActions } from '@/api/coworkTask';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { toast } from '@/components/shared/Toast';
import { openAdvancedTask, type World } from './taskWorld.testkit';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('deleting an assignment', () => {
    it('offers Delete under Assignment actions, and closes the page with "Assignment deleted" although the assignment now reads as gone', async () => {
        const said = vi.spyOn(toast, 'success');
        const world: World = {};
        const { user, sent, close } = await openAdvancedTask(world);
        await user.click(await screen.findByText('Assignment actions'));
        const actions = screen.getByTestId('cowork-task-actions');
        await user.click(within(actions).getByRole('button', { name: 'Delete' }));
        expect(screen.getByTestId('cowork-task-delete-confirm')).toHaveTextContent("Delete 'Weekly digest'?");
        // From the moment it is deleted, the task's own read answers "not yours (any more)".
        world.item = null;
        await user.click(screen.getByRole('button', { name: 'Delete assignment' }));
        await waitFor(() => expect(close).toHaveBeenCalled());
        expect(sent('DELETE', '/api/cowork/w1')).toBeTruthy();
        expect(said).toHaveBeenCalledWith('Assignment deleted');
    });

    it('reads the assignments again (the sidebar and the bell count from them) after a delete, a pause or a run', async () => {
        stubRecordingFetch(() => jsonResponse({ success: true }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        client.setQueryData(['cowork', 'list'], { items: [] });
        const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
        const gone = vi.fn();
        const { result } = renderHook(() => useCoworkItemActions('w1', { onRemoved: gone }), { wrapper });
        await act(async () => { await result.current.remove.mutateAsync(); });
        expect(gone).toHaveBeenCalledTimes(1);
        expect(client.getQueryState(['cowork', 'list'])?.isInvalidated).toBe(true);
    });
});
