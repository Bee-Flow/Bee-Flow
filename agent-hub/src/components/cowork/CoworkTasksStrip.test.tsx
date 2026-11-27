// The orb view of the Cowork home (./CoworkHome.tsx, guided): under the orb, "Your tasks" lists the tasks that wait
// for the member (needs them, or failed), each opening the task; with nothing waiting, the orb stands alone.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import CoworkHome from './CoworkHome';
import type { CoworkItem } from '@/api/cowork.types';

const soon = new Date(Date.now() + 3 * 3_600_000).toISOString();
const ITEMS: CoworkItem[] = [
    { id: 'w1', title: 'Team meeting overview', prompt: 'Summarise', isActive: true, repeatInterval: 'weekly', nextRunAt: soon, lastStatus: 'success', runCount: 3 },
    { id: 'w2', title: 'Order radar', prompt: 'Watch orders', isActive: true, repeatInterval: 'daily', nextRunAt: soon, lastStatus: 'error', runCount: 9 },
];

function serve(needs: unknown[]) {
    return stubRecordingFetch(({ url }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path === '/api/cowork') return jsonResponse({ schedules: ITEMS, maxSchedules: 10 });
        if (path === '/api/cowork/needs-you') return jsonResponse({ needs });
        if (path === '/api/cowork/policy/mine') return jsonResponse({ ceiling: 'on_its_own', readOnly: false, unattendedApps: null });
        return jsonResponse({});
    });
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('Your assignments under the orb', () => {
    it('lists the assignments that wait for the member, and opens one', async () => {
        serve([{ kind: 'review', itemId: 'w1', title: 'Team meeting overview', runId: 'r1', since: null, reason: null, plan: null }]);
        const onOpenTask = vi.fn();
        renderWithClient(<CoworkHome guided onOpenTask={onOpenTask} onOpenPanel={vi.fn()} />);
        const strip = await screen.findByTestId('cowork-tasks-strip');
        expect(within(strip).getByText('Your assignments')).toBeInTheDocument();
        const rows = await within(strip).findAllByTestId('cowork-task-row');
        expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining('Team meeting overview'), expect.stringContaining('Order radar')]);
        await userEvent.setup().click(rows[0]);
        expect(onOpenTask).toHaveBeenCalledWith('w1');
    });
});
